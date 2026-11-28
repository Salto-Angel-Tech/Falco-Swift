import { ArrowRight, PartyPopper, Workflow } from "lucide-react";
import { m } from "motion/react";
import { Link } from "react-router-dom";
import { Eyebrow } from "@/components/brand/Eyebrow";
import { GRAPHS_PATH, MODELS_PATH } from "@/components/layout/nav";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { Step } from "@/lib/gettingStarted";
import { fadeUp } from "@/lib/motion";

interface NextStepCardProps {
  /** The step to do now, or null when every step is done. */
  next: Step | null;
  /** True while the data that decides the next step is still loading. */
  loading?: boolean;
  /** Where "evaluate" leads once everything is set: a model's Evaluate tab when known. */
  evaluateTo?: string;
}

const CARD = "glass-subtle relative overflow-hidden rounded-xl border p-5 md:p-6";

/** Presentational: the one thing to do next, or a "you're all set" state with follow-ups. */
export function NextStepCard({ next, loading = false, evaluateTo = MODELS_PATH }: NextStepCardProps) {
  if (loading) {
    return (
      <div className={CARD} aria-busy="true" aria-label="Loading your next step">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="mt-3 h-6 w-64 max-w-full" />
        <Skeleton className="mt-2 h-4 w-80 max-w-full" />
      </div>
    );
  }

  if (!next) {
    return (
      <m.section variants={fadeUp} aria-labelledby="next-step-title" className={CARD}>
        <Eyebrow className="flex items-center gap-1.5">
          <PartyPopper aria-hidden="true" className="size-3.5" />
          Everything is set up
        </Eyebrow>
        <h2 id="next-step-title" className="mt-2 text-headline-md">
          You're all set
        </h2>
        <p className="mt-1 max-w-[60ch] text-body text-muted-foreground">
          Your model is trained and loaded and your agents are routed. Keep it sharp: evaluate the
          model against your cases, or send test requests through a graph.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Button asChild size="lg">
            <Link to={evaluateTo}>
              Evaluate a model
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link to={GRAPHS_PATH}>
              <Workflow aria-hidden="true" />
              Open the graphs playground
            </Link>
          </Button>
        </div>
      </m.section>
    );
  }

  return (
    <m.section variants={fadeUp} aria-labelledby="next-step-title" className={CARD}>
      <Eyebrow>Your next step{next.optional ? " (optional)" : ""}</Eyebrow>
      <div className="mt-2 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <h2 id="next-step-title" className="text-headline-md">
            {next.title}
          </h2>
          <p className="mt-1 max-w-[60ch] text-body text-muted-foreground">{next.why}</p>
        </div>
        <Button asChild size="lg" className="w-full md:w-auto">
          <Link to={next.to}>
            {next.cta}
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
      </div>
    </m.section>
  );
}
