import { m, MotionGlobalConfig, useReducedMotion, useSpring, useTransform } from "motion/react";
import { useEffect } from "react";
import { cn } from "@/lib/utils";

const defaultFormat = (value: number) => Math.round(value).toLocaleString();

/**
 * A number that counts to its value on mount and glides to every new value after that.
 * With reduced motion (or animations globally skipped) it simply shows the value.
 */
export function AnimatedNumber({
  value,
  format = defaultFormat,
  className,
}: {
  value: number;
  format?: (value: number) => string;
  className?: string;
}) {
  // Springs ignore skipAnimations, so honour it here like a reduced-motion preference.
  const reduce = useReducedMotion() || MotionGlobalConfig.skipAnimations;
  const spring = useSpring(reduce ? value : 0, { stiffness: 140, damping: 24, mass: 0.6 });
  const text = useTransform(spring, (current) => format(current));

  useEffect(() => {
    if (reduce) spring.jump(value);
    else spring.set(value);
  }, [reduce, spring, value]);

  return <m.span className={cn("tabular-nums", className)}>{text}</m.span>;
}
