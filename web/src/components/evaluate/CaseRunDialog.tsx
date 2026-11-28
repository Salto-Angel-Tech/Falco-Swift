import { CircleAlert, LoaderCircle, RotateCw } from "lucide-react";
import type { Case } from "@/api/types";
import type { CaseResult } from "@/components/models/ModelWorkspaceContext";
import { PredictionView } from "@/components/models/PredictionView";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { stateToInput } from "@/lib/format";

export interface CaseRunDialogProps {
  item?: Case;
  result?: CaseResult;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  running: boolean;
  canRun: boolean;
  onRunAgain: () => void;
}

function ranAtLabel(ranAt: number): string {
  return new Date(ranAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
}

/** Presentational: the latest run of one case: its full state, the answers and when it ran. */
export function CaseRunDialog({ item, result, open, onOpenChange, running, canRun, onRunAgain }: CaseRunDialogProps) {
  const answers = result?.result ? Object.keys(result.result).length : 0;
  return (
    <Dialog open={open && !!item} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-mono text-headline-sm">{item?.name}</DialogTitle>
          <DialogDescription>
            {result ? `Ran ${ranAtLabel(result.ranAt)}` : "This case has not been run yet."}
          </DialogDescription>
        </DialogHeader>
        <section aria-label="State" className="flex flex-col gap-2">
          <h3 className="label-caps text-text-3">State</h3>
          <pre className="m-0 max-h-60 overflow-auto rounded-md bg-surface-low p-3 font-mono text-code-base break-words whitespace-pre-wrap text-foreground">
            {stateToInput(item?.state)}
          </pre>
        </section>
        {result?.error && (
          <Alert variant="destructive">
            <CircleAlert />
            <AlertDescription>{result.error}</AlertDescription>
          </Alert>
        )}
        {result?.result && (
          <section aria-label="Answers" className="flex flex-col gap-2">
            <h3 className="label-caps text-text-3">Answers</h3>
            {answers > 0 ? (
              <PredictionView decision={result.result} />
            ) : (
              <p className="text-body text-text-3">No questions were asked.</p>
            )}
          </section>
        )}
        <DialogFooter>
          <Button className="h-10 px-4" onClick={onRunAgain} disabled={!canRun || running || !!item?.error}>
            {running ? <LoaderCircle className="animate-spin" /> : <RotateCw />}
            {running ? "Running..." : "Run again"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
