import { m, type Variants } from "motion/react";
import type { CSSProperties, SVGProps } from "react";
import { EASE_BRAND } from "@/lib/motion";

/** Brand green of the wings and the dot (taken from the original bitmap logo). */
const MARK_GREEN = "#57d27a";

interface FalcoMarkProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  /** Accessible name. Omit it when the mark sits next to visible text (decorative). */
  title?: string;
  /** Unfold the wings, then show the diamond and the dot, once on mount. */
  animated?: boolean;
}

const unfold = (rotate: number, delay: number): Variants => ({
  hidden: { opacity: 0, rotate, scale: 0.7 },
  visible: {
    opacity: 1,
    rotate: 0,
    scale: 1,
    transition: { duration: 0.6, delay, ease: EASE_BRAND },
  },
});

const WING_LEFT = unfold(-28, 0);
const WING_RIGHT = unfold(28, 0);
const DIAMOND = unfold(0, 0.2);
const DOT = unfold(0, 0.35);

/** SVG shapes transform around their own box, so each one pivots on its own root. */
const origin = (transformOrigin: string): CSSProperties => ({ transformBox: "fill-box", transformOrigin });

/**
 * The Falco mark (falcon icon) as a transparent inline SVG.
 *
 * The wings and dot are always brand green; the center diamond uses `currentColor`
 * so it stays visible on both the light and the dark theme.
 */
export function FalcoMark({ title, animated = false, ...props }: FalcoMarkProps) {
  const labelled = Boolean(title);
  const play = animated ? ({ initial: "hidden", animate: "visible" } as const) : {};
  return (
    <svg
      viewBox="100 90 302 302"
      xmlns="http://www.w3.org/2000/svg"
      role={labelled ? "img" : undefined}
      aria-label={labelled ? title : undefined}
      aria-hidden={labelled ? undefined : true}
      focusable="false"
      {...props}
    >
      <g fill={MARK_GREEN}>
        <m.path
          d="M121 97 L211 148 L233 200 L235 240 L229 250 Z"
          variants={animated ? WING_LEFT : undefined}
          style={origin("100% 100%")}
          {...play}
        />
        <m.path
          d="M380 97 L290 148 L268 200 L266 240 L272 250 Z"
          variants={animated ? WING_RIGHT : undefined}
          style={origin("0% 100%")}
          {...play}
        />
        <m.circle
          cx="250.5"
          cy="372"
          r="14"
          variants={animated ? DOT : undefined}
          style={origin("50% 50%")}
          {...play}
        />
      </g>
      <m.path
        d="M250.5 127 L270 206 L250.5 333 L231 206 Z"
        fill="currentColor"
        variants={animated ? DIAMOND : undefined}
        style={origin("50% 50%")}
        {...play}
      />
    </svg>
  );
}
