import type { ReactNode } from "react";

/** Presentational: one figure of an entity card, a mono value over a caps label. */
export function CardStat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate font-mono text-code-base font-semibold text-foreground">{value}</span>
      <span className="truncate label-caps text-text-3">{label}</span>
    </span>
  );
}
