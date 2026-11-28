import { m } from "motion/react";
import { NavLink } from "react-router-dom";
import { SWIFT_LABEL, SWIFT_TABS } from "@/components/layout/nav";
import { SPRING } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * Presentational: the numbered Falco-Swift tab bar (1 Questions → 4 Models). A tab stays
 * current on its sub-routes ("/swift/datasets/new"); the highlight slides between tabs.
 */
export function SwiftTabs() {
  return (
    <nav
      aria-label={SWIFT_LABEL}
      className="-mx-1 overflow-x-auto px-1 pr-8 [mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)] sm:pr-1 sm:[mask-image:none]"
    >
      <ul className="m-0 flex w-max list-none gap-1 rounded-lg bg-surface-low p-1">
        {SWIFT_TABS.map((tab) => (
          <li key={tab.to}>
            <NavLink
              to={tab.to}
              className={({ isActive }) =>
                cn(
                  "relative flex items-center gap-2 rounded-md px-3 py-1.5 text-body whitespace-nowrap transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  isActive ? "font-semibold text-primary" : "text-muted-foreground hover:text-foreground",
                )
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <m.span
                      aria-hidden="true"
                      layoutId="swift-tab"
                      transition={SPRING}
                      className="absolute inset-0 rounded-md bg-card shadow-card"
                    />
                  )}
                  <span
                    className={cn(
                      "relative grid size-5 place-items-center rounded-full font-mono text-code-sm font-semibold",
                      isActive ? "bg-brand-tint text-primary" : "bg-surface-container text-text-3",
                    )}
                  >
                    {tab.n}
                  </span>
                  <span className="relative">{tab.label}</span>
                </>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
