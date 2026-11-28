import {
  ArrowRight,
  BarChart3,
  ChevronDown,
  CircleCheck,
  Database,
  Dumbbell,
  PartyPopper,
  ScanSearch,
  SlidersHorizontal,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { JobStatus } from "@/api/types";
import { StatGrid } from "@/components/common/StatGrid";
import { Collapse } from "@/components/motion/primitives";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { percent } from "@/lib/format";
import {
  estimateRemainingMs,
  lossTrend,
  overallProgress,
  trainingPhases,
  type LossTrend,
  type TrainingPhaseId,
  type TrainState,
} from "@/lib/jobProgress";
import { cn } from "@/lib/utils";
import { PhaseTimeline } from "./PhaseTimeline";
import { TrainProgressView } from "./TrainProgressView";

const PHASE_ICONS: Record<TrainingPhaseId, LucideIcon> = {
  prepare: Database,
  train: Dumbbell,
  validate: ScanSearch,
  calibrate: SlidersHorizontal,
  ready: PartyPopper,
};

const TREND_TEXT: Record<LossTrend, string> = {
  improving: "Improving",
  flat: "Holding steady",
  worse: "Not improving yet",
};

function formatRemaining(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return "less than a minute left";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `about ${minutes} min left`;
  const hours = Math.floor(minutes / 60);
  return `about ${hours} h ${minutes % 60} min left`;
}

/** Remaining time from the rate seen since this page first saw progress (live runs only). */
function useRemaining(ratio: number, live: boolean): number | null {
  const start = useRef<{ at: number; ratio: number } | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  useEffect(() => {
    if (!live || ratio <= 0) {
      setRemaining(null);
      return;
    }
    const now = { at: Date.now(), ratio };
    if (!start.current) start.current = now;
    setRemaining(estimateRemainingMs(start.current, now));
  }, [ratio, live]);
  return remaining;
}

interface TrainingJourneyProps {
  state: TrainState;
  epochsPlanned?: number;
  status: JobStatus;
  /** Where the trained model lives in the console, once it is ready. */
  modelHref?: string | null;
}

/**
 * Presentational: a training run told as a journey: the phase it is in, how far along it
 * is overall, a few friendly numbers and, once done, a way to the model. Charts are one
 * click away.
 */
export function TrainingJourney({ state, epochsPlanned, status, modelHref }: TrainingJourneyProps) {
  const [chartsOpen, setChartsOpen] = useState(false);
  const phases = trainingPhases(state, epochsPlanned, status);
  const succeeded = status === "succeeded" || !!state.finalPath;
  const stopped = status === "failed" || status === "cancelled";
  const progress = overallProgress(state, epochsPlanned, status);
  const ratio = succeeded ? 1 : progress.ratio;
  const live = status === "running" && !succeeded;
  const remaining = useRemaining(ratio, live);
  const active = phases.find((p) => p.state === "active");
  const trend = lossTrend(state);
  const lastAccuracy = [...state.epochs].reverse().find((e) => e.accuracy !== null)?.accuracy ?? null;
  const pct = Math.round(ratio * 100);

  const headline = succeeded
    ? "Your model is ready"
    : stopped
      ? "Training stopped"
      : status === "queued"
        ? "Waiting to start"
        : (active?.label ?? "Training");

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <section aria-labelledby="journey-headline" className="flex flex-col gap-4 rounded-xl bg-surface-low p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
          <div className="flex min-w-0 flex-col gap-1">
            <h3 id="journey-headline" className="text-headline-md font-semibold text-foreground">
              {headline}
            </h3>
            <p className="text-body text-muted-foreground">
              {progress.round > 0 ? (
                <span>
                  Round {progress.round} of {progress.totalRounds}
                </span>
              ) : (
                <span>{stopped ? "No training round completed" : "Getting ready"}</span>
              )}
              {remaining !== null && <span> · {formatRemaining(remaining)}</span>}
            </p>
          </div>
          <span
            aria-hidden="true"
            className={cn(
              "font-mono text-stat-lg font-semibold",
              stopped ? "text-error-text" : "text-primary",
            )}
          >
            {pct}%
          </span>
        </div>
        <Progress
          value={pct}
          aria-label="Overall progress"
          aria-valuetext={`${pct}%`}
          className={cn("h-3", stopped && "[&>[data-slot=progress-indicator]]:bg-destructive")}
        />
        <PhaseTimeline label="Training phases" phases={phases} icons={PHASE_ICONS} />
      </section>

      <AnimatePresence initial={false}>
        {state.warnings.map((warning, i) => (
          <Collapse key={i}>
            <Alert variant="warning">
              <TriangleAlert />
              <AlertDescription>{warning}</AlertDescription>
            </Alert>
          </Collapse>
        ))}
      </AnimatePresence>

      <StatGrid
        stats={[
          { label: "accuracy (last check)", value: lastAccuracy === null ? "–" : percent(lastAccuracy) },
          {
            label: "errors",
            value: (
              <span
                className={cn(
                  "text-headline-sm",
                  trend === "improving" && "text-success",
                  trend === "worse" && "text-warning-text",
                )}
              >
                {trend ? TREND_TEXT[trend] : "–"}
              </span>
            ),
          },
          { label: "training examples", value: state.device?.train ?? "–" },
          { label: "held out to check", value: state.device?.validation ?? "–" },
        ]}
      />
      {state.dropped > 0 && (
        <p className="text-caption text-text-3">
          {state.dropped} unusable {state.dropped === 1 ? "row was" : "rows were"} skipped.
        </p>
      )}

      {succeeded && (
        <section className="flex flex-col gap-4 rounded-xl bg-brand-tint p-5 sm:flex-row sm:items-center">
          <CircleCheck aria-hidden="true" className="size-10 shrink-0 text-success" />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p className="text-headline-sm font-semibold text-foreground">Training finished</p>
            <p className="text-body text-muted-foreground">
              {lastAccuracy !== null && <>It answered {percent(lastAccuracy)} of the check examples correctly. </>}
              {state.calibration && <>Its confidence scores are calibrated. </>}
              {state.finalPath && (
                <>
                  Saved in <code className="break-all text-primary">{state.finalPath}</code>.
                </>
              )}
            </p>
          </div>
          {modelHref && (
            <Button asChild size="lg">
              <Link to={modelHref}>
                Open model
                <ArrowRight />
              </Link>
            </Button>
          )}
        </section>
      )}

      <div className="flex flex-col gap-4">
        <button
          type="button"
          aria-expanded={chartsOpen}
          onClick={() => setChartsOpen((open) => !open)}
          className="flex min-h-11 w-fit cursor-pointer items-center gap-2 rounded-md text-body font-medium text-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <BarChart3 aria-hidden="true" className="size-4" />
          {chartsOpen ? "Hide charts" : "Show charts"}
          <ChevronDown
            aria-hidden="true"
            className={cn("size-4 transition-transform duration-200", chartsOpen && "rotate-180")}
          />
        </button>
        <AnimatePresence initial={false}>
          {chartsOpen && (
            <Collapse>
              <TrainProgressView state={state} />
            </Collapse>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
