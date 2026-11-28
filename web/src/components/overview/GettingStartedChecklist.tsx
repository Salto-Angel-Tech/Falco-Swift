import { ArrowRight, CircleCheck, CircleDashed, CircleDot, type LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { Eyebrow } from "@/components/brand/Eyebrow";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import type { GettingStarted, Step, StepStatus, StepTrack } from "@/lib/gettingStarted";
import { cn } from "@/lib/utils";

const STATUS: Record<StepStatus, { icon: LucideIcon; label: string; className: string }> = {
  done: { icon: CircleCheck, label: "Done", className: "text-primary" },
  current: { icon: CircleDot, label: "Next step", className: "text-warning" },
  pending: { icon: CircleDashed, label: "To do", className: "text-text-3" },
};

const GROUPS: { track: StepTrack; title: string; note: string }[] = [
  {
    track: "decision",
    title: "Decision model",
    note: "Falco-Swift: from questions to a calibrated model.",
  },
  {
    track: "gateway",
    title: "Agent gateway",
    note: "Falco ADK: needs a loaded model to route each request.",
  },
];

function StepRow({ step }: { step: Step }) {
  const status = STATUS[step.status];
  const Icon = status.icon;
  return (
    <li
      className={cn(
        "flex flex-col gap-3 rounded-lg px-3 py-3 sm:flex-row sm:items-center",
        step.status === "current" && "bg-surface-low ring-1 ring-foreground/10",
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Icon aria-hidden="true" className={cn("mt-0.5 size-5 shrink-0", status.className)} />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className={cn("text-body font-semibold", step.status === "done" && "text-muted-foreground")}>
              {step.title}
            </h4>
            <span className={cn("label-caps", status.className)}>{status.label}</span>
            {step.optional && <Badge variant="muted">optional</Badge>}
            {!step.known && <span className="text-caption text-text-3">checking…</span>}
            {step.detail && <span className="text-caption text-text-3">{step.detail}</span>}
          </div>
          <p className="mt-0.5 text-caption text-muted-foreground">{step.why}</p>
        </div>
      </div>
      <Link
        to={step.to}
        className="group inline-flex shrink-0 items-center gap-1.5 self-start pl-8 text-caption font-semibold text-primary hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring sm:self-center sm:pl-0"
      >
        {step.cta}
        <ArrowRight aria-hidden="true" className="size-3.5 transition-transform duration-300 ease-brand group-hover:translate-x-0.5" />
      </Link>
    </li>
  );
}

/** Presentational: every getting-started step, grouped by track, with overall progress. */
export function GettingStartedChecklist({ guide }: { guide: GettingStarted }) {
  const percent = guide.total ? Math.round((guide.done / guide.total) * 100) : 0;
  return (
    <section aria-labelledby="checklist-title" className="glass-subtle rounded-xl border p-5 md:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Eyebrow>Getting started</Eyebrow>
          <h2 id="checklist-title" className="mt-2 text-headline-md">
            Set up Falco step by step
          </h2>
        </div>
        <span className="font-mono text-caption text-muted-foreground">
          {guide.done} of {guide.total} done
        </span>
      </div>
      <Progress value={percent} aria-label="Getting started progress" className="mt-4" />
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        {GROUPS.map((group) => (
          <section key={group.track} aria-label={group.title} className="min-w-0">
            <h3 className="text-headline-sm">{group.title}</h3>
            <p className="mt-0.5 text-caption text-text-3">{group.note}</p>
            <ol className="mt-3 flex list-none flex-col gap-1 p-0">
              {guide.steps
                .filter((step) => step.track === group.track)
                .map((step) => (
                  <StepRow key={step.id} step={step} />
                ))}
            </ol>
          </section>
        ))}
      </div>
    </section>
  );
}
