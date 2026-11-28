import { m, type TargetAndTransition, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

const BREATHE: TargetAndTransition = {
  opacity: [0.06, 0.1, 0.06],
  scale: [1, 1.06, 1],
  transition: { duration: 8, repeat: Infinity, ease: "easeInOut" },
};

/** Soft accent blur circle behind a hero that slowly breathes (still with reduced motion). */
export function HeroGlow({ className }: { className?: string }) {
  const reduce = useReducedMotion();
  return (
    <m.span
      animate={reduce ? undefined : BREATHE}
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute -top-10 -right-32 size-[420px] rounded-full bg-brand-bright opacity-[0.06] blur-[110px] md:size-[560px]",
        className,
      )}
    />
  );
}
