import { Lightbulb } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface StepIntroProps {
  /** Left out inside a dialog, whose own title already names the form. */
  title?: ReactNode;
  /** Plain-language "why this matters". */
  intro?: ReactNode;
  /** An optional worked example, shown in a tinted box. */
  example?: ReactNode;
  /** Heading level: steps use h2, dialogs h3. */
  as?: "h2" | "h3";
  className?: string;
}

/** Presentational: the title of a step, why it matters and, optionally, an example. */
export function StepIntro({ title, intro, example, as: Heading = "h2", className }: StepIntroProps) {
  return (
    <header className={cn("flex flex-col gap-2", className)}>
      {title && <Heading className="text-headline-sm font-semibold text-foreground">{title}</Heading>}
      {intro && <p className="max-w-prose text-body text-muted-foreground">{intro}</p>}
      {example && (
        <div className="flex gap-3 rounded-xl bg-surface-low p-3 text-body text-muted-foreground ring-1 ring-border/60">
          <Lightbulb aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
          <div className="flex min-w-0 flex-col gap-1">{example}</div>
        </div>
      )}
    </header>
  );
}
