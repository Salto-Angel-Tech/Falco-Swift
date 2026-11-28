import { CircleAlert, FlaskConical, ListChecks, LoaderCircle, Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { errorMessage } from "@/api/client";
import type { Case } from "@/api/types";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { nameError } from "@/components/common/NameInput";
import { CaseEditor, EMPTY_CASE, type CaseDraft } from "@/components/evaluate/CaseEditor";
import { CaseList } from "@/components/evaluate/CaseList";
import { CaseRunDialog } from "@/components/evaluate/CaseRunDialog";
import { RunSummaryDialog } from "@/components/evaluate/RunSummaryDialog";
import { modelDetailPath } from "@/components/layout/nav";
import { useModelWorkspace, type CaseResult } from "@/components/models/ModelWorkspaceContext";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useConfirm } from "@/hooks/confirm";
import { useCases, useDeleteCase } from "@/hooks/queries";
import { stateToInput } from "@/lib/format";

/**
 * Container: the Tests tab. The cases of the case set chosen in Settings, run against this
 * model (loading it first when another one is active). Results stay valid only while the
 * case's state is unchanged.
 */
export function ModelTestsPage() {
  const { model, tests } = useModelWorkspace();
  const cases = useCases(tests.caseSet);
  const remove = useDeleteCase(tests.caseSet);
  const confirm = useConfirm();
  const [draft, setDraft] = useState<CaseDraft | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [summary, setSummary] = useState<CaseResult[] | null>(null);

  const questionSetError = nameError(tests.questionSet.trim());
  const canRun = !questionSetError;
  const runnable = (cases.data ?? []).filter((item) => !item.error).map((item) => item.name);
  // A result only describes the case while its state is unchanged (edits make it stale).
  const freshResults: Record<string, CaseResult> = Object.fromEntries(
    (cases.data ?? [])
      .filter((item) => {
        const entry = tests.results[item.name];
        return entry && stateToInput(entry.state) === stateToInput(item.state);
      })
      .map((item) => [item.name, tests.results[item.name]]),
  );
  const viewedCase = cases.data?.find((item) => item.name === viewing);

  const runAll = async () => {
    const ran = await tests.run(runnable);
    if (ran) setSummary(ran);
  };

  const edit = (item: Case) =>
    setDraft({ name: item.name, id: item.id ?? "", state: stateToInput(item.state), isNew: false });

  const onDelete = async (name: string) => {
    const confirmed = await confirm({
      title: "Delete case?",
      description: `Delete case "${name}"?`,
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!confirmed) return;
    remove.mutate(name, {
      onSuccess: () => {
        toast.success(`Deleted case ${name}`);
        tests.forget(name);
      },
      onError: (error) => toast.error("Could not delete the case", { description: errorMessage(error) }),
    });
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="m-0 text-body text-muted-foreground">
          Case set <span className="font-mono text-foreground">{tests.caseSet}</span> · questions from{" "}
          <span className="font-mono text-foreground">{tests.questionSet || "–"}</span> ·{" "}
          <Link
            to={modelDetailPath(model.name, "settings")}
            className="inline-flex min-h-10 items-center rounded-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Change
          </Link>
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="h-10 px-4" onClick={() => setDraft(EMPTY_CASE)}>
            <Plus />
            New case
          </Button>
          <Button
            className="h-10 px-4"
            onClick={() => void runAll()}
            disabled={!canRun || !runnable.length || tests.running.size > 0}
          >
            {tests.running.size > 0 ? <LoaderCircle className="animate-spin" /> : <ListChecks />}
            {tests.running.size > 0 ? "Running..." : "Run all"}
          </Button>
        </div>
      </div>

      {questionSetError && (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertDescription>
            The question set name is not valid ({questionSetError}). Fix it in Settings to run the tests.
          </AlertDescription>
        </Alert>
      )}
      <ErrorAlert error={cases.error ?? remove.error} />
      {cases.isPending && <Skeleton className="h-40 rounded-xl" />}
      {cases.data && cases.data.length > 0 && (
        <CaseList
          cases={cases.data}
          results={freshResults}
          running={tests.running}
          canRun={canRun}
          onRun={(name) => void tests.run([name])}
          onView={setViewing}
          onEdit={edit}
          onDelete={onDelete}
        />
      )}
      {cases.data?.length === 0 && (
        <EmptyState
          icon={FlaskConical}
          action={
            <Button className="h-10 px-4" onClick={() => setDraft(EMPTY_CASE)}>
              <Plus />
              New case
            </Button>
          }
        >
          No cases in case set {tests.caseSet} yet. A case is a saved state the model should answer the same
          way every time.
        </EmptyState>
      )}

      <CaseRunDialog
        item={viewedCase}
        result={viewing ? freshResults[viewing] : undefined}
        open={viewing !== null}
        onOpenChange={(open) => !open && setViewing(null)}
        running={viewing !== null && tests.running.has(viewing)}
        canRun={canRun}
        onRunAgain={() => viewing && void tests.run([viewing])}
      />

      <RunSummaryDialog
        open={summary !== null}
        onOpenChange={(open) => !open && setSummary(null)}
        results={summary ?? []}
        onView={(name) => {
          setSummary(null);
          setViewing(name);
        }}
      />

      <Dialog open={draft !== null} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="text-headline-sm">
              {draft?.isNew ? "New case" : `Edit ${draft?.name ?? "case"}`}
            </DialogTitle>
            <DialogDescription>Stored in case set {tests.caseSet}.</DialogDescription>
          </DialogHeader>
          {draft && (
            <CaseEditor
              key={`${draft.name}-${draft.isNew}`}
              caseSet={tests.caseSet}
              draft={draft}
              onDone={() => setDraft(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
