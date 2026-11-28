import { Children, type ReactNode } from "react";
import { RevealList } from "@/components/motion/primitives";
import { Skeleton } from "@/components/ui/skeleton";

const GRID = "m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";
const PLACEHOLDERS = 4;

interface EntityGridProps {
  /** Accessible name of the list, e.g. "Agents". */
  label: string;
  /** The cards: one <li> (or m.li) per entity. */
  children: ReactNode;
  /** Shown instead of the grid when there are no cards. */
  empty: ReactNode;
  /** Placeholder cards while the entities load. */
  loading?: boolean;
}

/** Presentational: a responsive grid of entity cards that reveal one after another. */
export function EntityGrid({ label, children, empty, loading = false }: EntityGridProps) {
  if (loading) {
    return (
      <div aria-busy="true" aria-label={label} className={GRID}>
        {Array.from({ length: PLACEHOLDERS }, (_, index) => (
          <Skeleton key={index} className="h-40 w-full rounded-xl" />
        ))}
      </div>
    );
  }
  if (Children.count(children) === 0) return <>{empty}</>;
  return (
    <RevealList initial="hidden" animate="visible">
      <ul aria-label={label} className={GRID}>
        {children}
      </ul>
    </RevealList>
  );
}
