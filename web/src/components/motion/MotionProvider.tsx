import { LazyMotion, MotionConfig } from "motion/react";
import type { ReactNode } from "react";

const loadFeatures = () => import("@/lib/motionFeatures").then((module) => module.default);

/**
 * App-wide motion setup.
 * - LazyMotion + strict: only the lightweight m.* components are allowed and the
 *   animation engine is fetched after the first paint.
 * - reducedMotion="user": the operating system setting turns transforms off.
 */
export function MotionProvider({ children }: { children: ReactNode }) {
  return (
    <LazyMotion features={loadFeatures} strict>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </LazyMotion>
  );
}
