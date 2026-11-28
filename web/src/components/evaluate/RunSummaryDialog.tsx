import { ChevronRight, CircleAlert, CircleCheck } from "lucide-react";
import type { CaseResult } from "@/components/models/ModelWorkspaceContext";
import { AnimatedBar } from "@/components/motion/AnimatedBar";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { percent } from "@/lib/format";
import { answerBar, confidenceTone, runStats, type ConfidenceTone } from "@/lib/runSummary";
import { cn } from "@/lib/utils";

interface RunSummaryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The cases of the run that just finished, in run order. */
  results: CaseResult[];
  onView: (name: string) => void;
}

const FILL: Record<ConfidenceTone, string> = {
  high: "bg-primary",
  medium: "bg-secondary-tone",
  low: "bg-warning",
};

function Stat({ label, value, tone }: { label: string; value: string; tone?: "danger" }) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex flex-col gap-0.5 rounded-lg bg-surface-container px-3 py-2.5 ring-1 ring-border"
    >
      <span className="label-caps text-text-3">{label}</span>
      <span
        className={cn(
          "font-mono text-headline-sm font-semibold",
          tone === "danger" ? "text-error-text" : "text-foreground",
        )}
      >
        {value}
      </span>
    </div>
  );
}

function AnswerRows({ result }: { result: CaseResult }) {
  const answers = Object.entries(result.result ?? {});
  if (!answers.length) return <p className="text-caption text-muted-foreground">No questions were asked.</p>;
  return (
    <span className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)_minmax(4rem,9rem)_3rem] items-center gap-x-3 gap-y-2">
      {answers.map(([question, prediction]) => {
        const bar = answerBar(prediction);
        return (
          <span key={question} className="contents">
            <span className="truncate font-mono text-code-sm text-text-3" title={question}>
              {question}
            </span>
            <span className="truncate text-body text-foreground" title={bar.answer}>
              {bar.answer}
              {bar.detail && <span className="ml-1.5 font-mono text-code-sm text-text-3">{bar.detail}</span>}
            </span>
            <AnimatedBar
              value={bar.value}
              label={`${question}: ${bar.answer} ${percent(bar.value)}`}
              fillClassName={FILL[confidenceTone(bar.value)]}
            />
            <span className="text-right font-mono text-code-sm text-muted-foreground">{percent(bar.value, 0)}</span>
          </span>
        );
      })}
    </span>
  );
}

/** Presentational: what a Run all did; each case opens its own run. */
export function RunSummaryDialog({ open, onOpenChange, results, onView }: RunSummaryDialogProps) {
  const stats = runStats(results);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="text-headline-sm">Run finished</DialogTitle>
          <DialogDescription>
            {`${stats.total} ${stats.total === 1 ? "case" : "cases"} · ${stats.errors} with errors`}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Cases" value={String(stats.total)} />
          <Stat label="Answered" value={String(stats.answered)} />
          <Stat label="Errors" value={String(stats.errors)} tone={stats.errors ? "danger" : undefined} />
          <Stat label="Avg confidence" value={percent(stats.meanConfidence, 0)} />
        </div>

        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {results.map((result) => (
            <li key={result.name}>
              <button
                type="button"
                aria-label={`View run of ${result.name}`}
                onClick={() => onView(result.name)}
                className="flex w-full flex-col gap-3 rounded-lg bg-surface-container/40 px-4 py-3 text-left ring-1 ring-border transition-colors outline-none hover:bg-surface-container focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <span className="flex min-w-0 items-center gap-2">
                  {result.error ? (
                    <CircleAlert aria-hidden="true" className="size-4 shrink-0 text-error-text" />
                  ) : (
                    <CircleCheck aria-hidden="true" className="size-4 shrink-0 text-text-3" />
                  )}
                  <span className="min-w-0 flex-1 truncate font-mono text-code-base font-semibold text-foreground">
                    {result.name}
                  </span>
                  <Badge variant={result.error ? "danger" : "success"}>{result.error ? "Error" : "Answered"}</Badge>
                  <ChevronRight aria-hidden="true" className="size-4 text-text-3" />
                </span>
                {result.error ? (
                  <span className="text-caption text-error-text">{result.error}</span>
                ) : (
                  <AnswerRows result={result} />
                )}
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
