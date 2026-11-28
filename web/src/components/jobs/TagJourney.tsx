import { ArrowRight, CircleCheck, CircleDot, MessageSquareText, PenLine, type LucideIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { Link } from "react-router-dom";
import type { JobStatus } from "@/api/types";
import { MonoLabel } from "@/components/brand/Eyebrow";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { tagOverall, tagPhases, type TagIssueKind, type TagPhaseId, type TagState } from "@/lib/jobProgress";
import { fadeUp, presence } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { PhaseTimeline } from "./PhaseTimeline";

const PHASE_ICONS: Record<TagPhaseId, LucideIcon> = {
  generate: PenLine,
  label: MessageSquareText,
  done: CircleDot,
};

const ISSUE_VARIANTS: Record<TagIssueKind, "danger" | "warning"> = {
  failed: "danger",
  gave_up: "danger",
  discarded: "warning",
  warning: "warning",
};

interface TagJourneyProps {
  state: TagState;
  status: JobStatus;
  /** Whether the job generates examples (from its params), before any event says so. */
  generates?: boolean;
  /** Where the dataset lives in the console, once the job is done. */
  datasetHref?: string | null;
}

/**
 * Presentational: a labelling job told as a journey: the phase it is in, one overall bar,
 * the result and, below, any failures or warnings.
 */
export function TagJourney({ state, status, generates, datasetHref }: TagJourneyProps) {
  const phases = tagPhases(state, status, generates);
  const succeeded = status === "succeeded" || !!state.done;
  const stopped = !succeeded && (status === "failed" || status === "cancelled");
  const pct = Math.round((succeeded ? 1 : tagOverall(state)) * 100);
  const active = phases.find((phase) => phase.state === "active");
  const failures = state.issues.filter((issue) => issue.kind === "failed").length;

  const headline = succeeded
    ? "Your dataset is ready"
    : stopped
      ? "Labelling stopped"
      : status === "queued"
        ? "Waiting to start"
        : (active?.label ?? "Labelling");

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <section aria-labelledby="tag-headline" className="flex flex-col gap-4 rounded-xl bg-surface-low p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
          <div className="flex min-w-0 flex-col gap-1">
            <h3 id="tag-headline" className="text-headline-md font-semibold text-foreground">
              {headline}
            </h3>
            <p className="text-body text-muted-foreground">
              {active?.detail ?? (succeeded ? "All examples processed" : active?.description ?? "Getting ready")}
            </p>
          </div>
          <span
            aria-hidden="true"
            className={cn("font-mono text-stat-lg font-semibold", stopped ? "text-error-text" : "text-primary")}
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
        <PhaseTimeline label="Labelling phases" phases={phases} icons={PHASE_ICONS} />
        {state.labelling && state.already > 0 && (
          <p className="text-caption text-text-3">
            {state.already} examples were already labelled in <code>{state.dataset}</code> and are skipped.
          </p>
        )}
      </section>

      {state.done && (
        <section className="flex flex-col gap-4 rounded-xl bg-brand-tint p-5 sm:flex-row sm:items-center">
          <CircleCheck aria-hidden="true" className="size-10 shrink-0 text-success" />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p className="text-headline-sm font-semibold text-foreground">Labelling finished</p>
            <p className="text-body text-muted-foreground">
              {state.done.ok} examples labelled
              {state.done.failed > 0 && <>, {state.done.failed} failed</>} and saved to{" "}
              <code className="text-primary">{state.done.dataset}</code>.
            </p>
          </div>
          {datasetHref && (
            <Button asChild size="lg">
              <Link to={datasetHref}>
                Open dataset
                <ArrowRight />
              </Link>
            </Button>
          )}
        </section>
      )}

      {state.issues.length > 0 && (
        <section className="flex flex-col gap-3">
          <MonoLabel>
            Failures and warnings · {failures} failed, {state.issues.length - failures} other
          </MonoLabel>
          <ul className="flex max-h-[280px] flex-col gap-2 overflow-y-auto pr-1">
            {/* Append-only, so index keys are stable; only new issues animate in. */}
            <AnimatePresence initial={false}>
              {state.issues.map((issue, index) => (
                <m.li
                  key={index}
                  variants={fadeUp}
                  {...presence}
                  className="flex flex-col items-start gap-2 rounded-md bg-surface-low px-3 py-2 text-body sm:flex-row sm:items-center"
                >
                  <Badge variant={ISSUE_VARIANTS[issue.kind]}>{issue.kind.replace("_", " ")}</Badge>
                  <span className="min-w-0 break-words text-muted-foreground">{issue.message}</span>
                </m.li>
              ))}
            </AnimatePresence>
          </ul>
        </section>
      )}
    </div>
  );
}
