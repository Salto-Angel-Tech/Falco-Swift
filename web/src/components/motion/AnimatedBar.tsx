import { m } from "motion/react";
import { SPRING } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * A horizontal track whose fill springs to `value` (a ratio in 0..1). Width rather than
 * scaleX: scaling would squash the rounded ends of these thin bars.
 */
export function AnimatedBar({
  value,
  className,
  fillClassName,
  label,
}: {
  value: number;
  className?: string;
  fillClassName?: string;
  /** Accessible description; the bar is announced as an image when set. */
  label?: string;
}) {
  const ratio = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      className={cn("block h-2 overflow-hidden rounded-full bg-surface-highest", className)}
    >
      <m.span
        data-slot="bar-fill"
        className={cn("block h-full rounded-full bg-primary", fillClassName)}
        initial={{ width: "0%" }}
        animate={{ width: `${ratio * 100}%` }}
        transition={SPRING}
      />
    </span>
  );
}
