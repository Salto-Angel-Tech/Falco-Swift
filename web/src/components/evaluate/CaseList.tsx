import { Eye, LoaderCircle, Pencil, Play, Trash2 } from "lucide-react";
import { useId } from "react";
import type { Case } from "@/api/types";
import type { CaseResult } from "@/components/models/ModelWorkspaceContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { stateToInput } from "@/lib/format";

export interface CaseListProps {
  cases: Case[];
  /** Latest valid result per case name; a case without an entry has not been run yet. */
  results: Record<string, CaseResult>;
  running: ReadonlySet<string>;
  /** False when the tests cannot run (e.g. an invalid question set name). */
  canRun: boolean;
  onRun: (name: string) => void;
  onView: (name: string) => void;
  onEdit: (item: Case) => void;
  onDelete: (name: string) => void;
}

type CaseStatus = "Not run" | "Running" | "Answered" | "Error";

const STATUS_VARIANT = {
  "Not run": "muted",
  Running: "info",
  Answered: "success",
  Error: "danger",
} as const;

export function caseStatus(isRunning: boolean, result?: CaseResult): CaseStatus {
  if (isRunning) return "Running";
  if (!result) return "Not run";
  return result.error ? "Error" : "Answered";
}

function CaseCard({
  item,
  result,
  isRunning,
  canRun,
  onRun,
  onView,
  onEdit,
  onDelete,
}: Omit<CaseListProps, "cases" | "results" | "running"> & {
  item: Case;
  result?: CaseResult;
  isRunning: boolean;
}) {
  const titleId = useId();
  const status = caseStatus(isRunning, result);
  return (
    <li
      aria-labelledby={titleId}
      className="flex min-w-0 flex-col gap-3 rounded-xl bg-surface-low p-4 ring-1 ring-border/60"
    >
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id={titleId} className="truncate font-mono text-code-base font-semibold text-foreground">
            {item.name}
          </h3>
          {item.id && <p className="truncate font-mono text-code-sm text-muted-foreground">{item.id}</p>}
        </div>
        <Badge variant={STATUS_VARIANT[status]}>{status}</Badge>
      </div>
      <p className="line-clamp-2 min-h-10 text-body break-words whitespace-pre-line text-muted-foreground">
        {item.error ? <span className="text-destructive">{item.error}</span> : stateToInput(item.state)}
      </p>
      <div className="mt-auto flex flex-wrap items-center gap-2">
        <Button
          className="h-10 px-4"
          aria-label={`Run ${item.name}`}
          disabled={!canRun || isRunning || !!item.error}
          onClick={() => onRun(item.name)}
        >
          {isRunning ? <LoaderCircle className="animate-spin" /> : <Play />}
          Run
        </Button>
        {result && (
          <Button
            variant="outline"
            className="h-10 px-4"
            aria-label={`View run of ${item.name}`}
            onClick={() => onView(item.name)}
          >
            <Eye />
            View run
          </Button>
        )}
        <span className="ml-auto flex gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="size-10"
            aria-label={`Edit ${item.name}`}
            onClick={() => onEdit(item)}
            disabled={!!item.error}
          >
            <Pencil />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-10 hover:text-destructive"
            aria-label={`Delete ${item.name}`}
            onClick={() => onDelete(item.name)}
          >
            <Trash2 />
          </Button>
        </span>
      </div>
    </li>
  );
}

/** Presentational: the cases of a set as cards, each with its status and own actions. */
export function CaseList({ cases, results, running, ...actions }: CaseListProps) {
  return (
    <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 md:grid-cols-2 xl:grid-cols-3">
      {cases.map((item) => (
        <CaseCard
          key={item.name}
          item={item}
          result={results[item.name]}
          isRunning={running.has(item.name)}
          {...actions}
        />
      ))}
    </ul>
  );
}
