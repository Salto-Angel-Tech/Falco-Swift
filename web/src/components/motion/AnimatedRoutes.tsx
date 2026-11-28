import { AnimatePresence, m } from "motion/react";
import type { ReactNode } from "react";
import { Routes, useLocation } from "react-router-dom";
import { page, presence } from "@/lib/motion";

/** Sections whose list ("/agents") and detail ("/agents/:id") are different pages. */
const LIST_DETAIL_SECTIONS = new Set(["agents", "graphs"]);
/** Sections with a layout of their own that animates its tab content itself. */
const LAYOUT_SECTIONS = new Set(["swift"]);

/**
 * One key per page, not per URL: the first path segment. "/jobs" and "/jobs/:id" render
 * the same page, so switching jobs must not remount it (and lose its state). List/detail
 * sections key their detail pages apart ("/agents/*"), so opening a card cross-fades
 * while moving between details (or from "new" to the saved entity) does not. Layout
 * sections ("/swift/*") keep one key so only their tab content animates, not the page.
 */
export function sectionKey(pathname: string): string {
  const [first, second] = pathname.split("/").filter(Boolean);
  if (!first) return "/";
  if (LAYOUT_SECTIONS.has(first)) return `/${first}`;
  return second && LIST_DETAIL_SECTIONS.has(first) ? `/${first}/*` : `/${first}`;
}

/** <Routes> that cross-fade between pages. */
export function AnimatedRoutes({ children }: { children: ReactNode }) {
  const location = useLocation();
  return (
    <AnimatePresence mode="wait">
      <m.div key={sectionKey(location.pathname)} variants={page} {...presence} className="min-w-0">
        {/* Pinning the location lets the leaving page keep rendering its own route. */}
        <Routes location={location}>{children}</Routes>
      </m.div>
    </AnimatePresence>
  );
}
