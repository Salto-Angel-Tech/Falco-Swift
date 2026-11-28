import { Database, TriangleAlert } from "lucide-react";
import { m } from "motion/react";
import { Link } from "react-router-dom";
import type { DatasetSummaryEntry } from "@/api/types";
import { Badge } from "@/components/ui/badge";
import { fadeUp, SPRING } from "@/lib/motion";
import { CardStat } from "./CardStat";

/** Below this many rows a question gives the student too little to learn from. */
export const MIN_ROWS_PER_QUESTION = 20;

/** Questions of the dataset with fewer rows than MIN_ROWS_PER_QUESTION. */
export function thinQuestions(questions: Record<string, number>): string[] {
  return Object.entries(questions)
    .filter(([, count]) => count < MIN_ROWS_PER_QUESTION)
    .map(([name]) => name);
}

/** Presentational: one labelled dataset in the grid; the whole card opens its page. */
export function DatasetCard({ summary }: { summary: DatasetSummaryEntry }) {
  const thin = thinQuestions(summary.questions);
  return (
    <m.li variants={fadeUp} exit="exit" className="min-w-0">
      <m.div className="h-full" whileHover={{ y: -2 }} transition={SPRING}>
        <Link
          to={`/swift/datasets/${encodeURIComponent(summary.name)}`}
          className="flex h-full min-w-0 flex-col gap-3 glass-subtle rounded-xl border p-4 outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="flex min-w-0 items-start gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-brand-tint text-primary">
              <Database aria-hidden="true" className="size-4" />
            </span>
            <span className="min-w-0 flex-1 truncate pt-1 font-mono text-headline-sm text-foreground">
              {summary.name}
            </span>
          </span>
          <span className="grid grid-cols-2 gap-3">
            <CardStat label="rows" value={summary.rows} />
            <CardStat label="usable" value={summary.usable} />
            <CardStat label="states" value={summary.states} />
            <CardStat label="questions" value={Object.keys(summary.questions).length} />
          </span>
          {thin.length > 0 && (
            <span className="mt-auto">
              <Badge variant="warning" className="max-w-full" title={thin.join(", ")}>
                <TriangleAlert aria-hidden="true" />
                <span className="truncate">
                  {thin.length} question{thin.length > 1 ? "s" : ""} with few rows
                </span>
              </Badge>
            </span>
          )}
        </Link>
      </m.div>
    </m.li>
  );
}
