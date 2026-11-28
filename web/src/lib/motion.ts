import type { Transition, Variants } from "motion/react";

/**
 * Motion tokens shared by every animated component. Keep curves and timings here so the
 * whole console moves with one rhythm; components never define their own easing.
 */

/** Same curve as --ease-brand in index.css. */
export const EASE_BRAND = [0.16, 1, 0.3, 1] as const;

export const DURATION = {
  fast: 0.15,
  base: 0.25,
  slow: 0.35,
} as const;

/** Physical feel for values that move to a new target (bars, counters, indicators). */
export const SPRING: Transition = { type: "spring", stiffness: 260, damping: 30, mass: 0.8 };

export const fadeUp: Variants = {
  hidden: { opacity: 0, y: 8 },
  visible: { opacity: 1, y: 0, transition: { duration: DURATION.base, ease: EASE_BRAND } },
  exit: { opacity: 0, y: -4, transition: { duration: DURATION.fast, ease: EASE_BRAND } },
};

/**
 * A whole page: fades up on enter and hands "visible" down to its fadeUp descendants
 * (panels, list rows), which then reveal one after another.
 */
export const page: Variants = {
  hidden: { opacity: 0, y: 8 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      duration: DURATION.base,
      ease: EASE_BRAND,
      staggerChildren: 0.04,
      delayChildren: 0.03,
    },
  },
  exit: { opacity: 0, transition: { duration: DURATION.fast, ease: EASE_BRAND } },
};

/** Parent that reveals its fadeUp children one after another. */
export function stagger(step = 0.04, delay = 0): Variants {
  return {
    hidden: {},
    visible: { transition: { staggerChildren: step, delayChildren: delay } },
  };
}

/** Rows that grow in and collapse out, so their neighbours slide instead of jumping. */
export const collapse: Variants = {
  hidden: { opacity: 0, height: 0 },
  visible: {
    opacity: 1,
    height: "auto",
    transition: { duration: DURATION.base, ease: EASE_BRAND },
  },
  exit: { opacity: 0, height: 0, transition: { duration: DURATION.fast, ease: EASE_BRAND } },
};

export const pop: Variants = {
  hidden: { opacity: 0, scale: 0.92 },
  visible: { opacity: 1, scale: 1, transition: { duration: DURATION.fast, ease: EASE_BRAND } },
  exit: { opacity: 0, scale: 0.92, transition: { duration: DURATION.fast, ease: EASE_BRAND } },
};

/** Spread on any m.* element that should play a variant set on mount and unmount. */
export const presence = { initial: "hidden", animate: "visible", exit: "exit" } as const;
