import { Check } from "lucide-react";
import type { WizardMode } from "@/hooks/useWizard";
import { cn } from "@/lib/utils";

export interface WizardStep {
  id: string;
  label: string;
  description: string;
}

interface WizardStepperProps {
  steps: WizardStep[];
  current: number;
  /** Accessible name of the step list, e.g. "Agent steps". */
  label: string;
  /** Create: only completed steps can be revisited. Edit: every step can be opened. */
  mode?: WizardMode;
  /** Open a step; without it no step is clickable. */
  onSelect?: (index: number) => void;
}

/**
 * Presentational: numbered wizard steps, horizontal from `sm` and stacked on phones.
 * Completed steps show a check and can be revisited; in edit mode every step is a link.
 */
export function WizardStepper({ steps, current, label, mode = "create", onSelect }: WizardStepperProps) {
  const edit = mode === "edit";
  return (
    <nav aria-label={label}>
      <ol className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-0">
        {steps.map((step, i) => {
          const done = !edit && i < current;
          const active = i === current;
          const reachable = edit ? !active : done;
          const clickable = reachable && !!onSelect;
          const content = (
            <>
              <span
                aria-hidden="true"
                className={cn(
                  "flex size-8 shrink-0 items-center justify-center rounded-full font-mono text-caption font-semibold transition-colors duration-200",
                  done && "bg-primary text-primary-foreground",
                  active && "bg-brand-tint text-primary ring-1 ring-foreground/20",
                  edit && !active && "bg-surface-high text-foreground",
                  !edit && !done && !active && "bg-surface-high text-text-3",
                )}
              >
                {done ? <Check className="size-4" /> : i + 1}
              </span>
              <span className="flex min-w-0 flex-col text-left">
                <span
                  className={cn(
                    "text-body font-semibold",
                    active || done || edit ? "text-foreground" : "text-text-3",
                  )}
                >
                  {step.label}
                </span>
                <span className="text-caption text-text-3 sm:hidden lg:inline">{step.description}</span>
              </span>
            </>
          );
          return (
            <li
              key={step.id}
              aria-current={active ? "step" : undefined}
              className="flex min-w-0 items-center sm:flex-1 sm:last:flex-none"
            >
              {clickable ? (
                <button
                  type="button"
                  onClick={() => onSelect(i)}
                  className="flex min-h-11 min-w-0 cursor-pointer items-center gap-3 rounded-md pr-2 outline-none hover:opacity-80 focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  {content}
                  <span className="sr-only">{edit ? "(open this step)" : "(completed, edit this step)"}</span>
                </button>
              ) : (
                <div className="flex min-h-11 min-w-0 items-center gap-3 pr-2">{content}</div>
              )}
              {i < steps.length - 1 && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "mx-2 hidden h-0.5 min-w-4 flex-1 rounded-full transition-colors duration-300 sm:block",
                    done ? "bg-primary" : "bg-surface-highest",
                  )}
                />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
