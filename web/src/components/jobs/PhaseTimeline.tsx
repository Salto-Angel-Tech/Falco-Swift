import { Check, X, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type PhaseState = "done" | "active" | "pending" | "failed";

export interface TimelinePhase {
  id: string;
  label: string;
  description: string;
  state: PhaseState;
  /** Short progress note ("Round 2 of 3"), when there is one. */
  detail?: string;
}

const STATE_TEXT: Record<PhaseState, string> = {
  done: "done",
  active: "in progress",
  pending: "not started",
  failed: "failed",
};

interface PhaseTimelineProps {
  /** Accessible name of the list ("Training phases"). */
  label: string;
  phases: TimelinePhase[];
  icons: Record<string, LucideIcon>;
}

/**
 * Presentational: the phases of a job as a vertical timeline on phones and a horizontal one
 * from `md`, each done, active (pulsing), pending or failed.
 */
export function PhaseTimeline({ label, phases, icons }: PhaseTimelineProps) {
  return (
    <ol aria-label={label} className="flex flex-col gap-0 md:flex-row md:gap-2">
      {phases.map((phase, i) => {
        const Icon = icons[phase.id];
        const { state } = phase;
        return (
          <li
            key={phase.id}
            aria-current={state === "active" || state === "failed" ? "step" : undefined}
            className="relative flex min-w-0 gap-3 pb-5 last:pb-0 md:flex-1 md:flex-col md:items-center md:pb-0 md:text-center"
          >
            {i < phases.length - 1 && (
              <span
                aria-hidden="true"
                className={cn(
                  "absolute top-10 bottom-0 left-5 w-0.5 -translate-x-1/2 rounded-full transition-colors duration-500 md:top-5 md:right-[calc(-50%+1.25rem)] md:left-[calc(50%+1.25rem)] md:h-0.5 md:w-auto md:translate-x-0 md:-translate-y-1/2",
                  state === "done" ? "bg-primary" : "bg-surface-highest",
                )}
              />
            )}
            <span aria-hidden="true" className="relative flex size-10 shrink-0 items-center justify-center">
              {state === "active" && (
                <span className="absolute inset-0 animate-ping rounded-full bg-primary/30 motion-reduce:animate-none" />
              )}
              <span
                className={cn(
                  "relative flex size-10 items-center justify-center rounded-full transition-colors duration-300",
                  state === "done" && "bg-primary text-primary-foreground",
                  state === "active" && "bg-brand-tint text-primary ring-1 ring-foreground/20",
                  state === "pending" && "bg-surface-high text-text-3",
                  state === "failed" && "bg-error-surface text-error-text ring-2 ring-destructive",
                )}
              >
                {state === "done" ? (
                  <Check className="size-5" />
                ) : state === "failed" ? (
                  <X className="size-5" />
                ) : (
                  <Icon className="size-5" />
                )}
              </span>
            </span>
            <div className="flex min-w-0 flex-col pt-1 md:pt-0">
              <span
                className={cn(
                  "text-body font-semibold",
                  state === "pending" ? "text-text-3" : "text-foreground",
                  state === "failed" && "text-error-text",
                )}
              >
                {phase.label}
              </span>
              <span className="sr-only">({STATE_TEXT[state]})</span>
              {phase.detail ? (
                <span className="font-mono text-caption text-primary">{phase.detail}</span>
              ) : (
                <span className="text-caption text-text-3 md:hidden">{phase.description}</span>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
