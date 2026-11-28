import { CircleAlert, Info, Plus, Save, TriangleAlert } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ApiError, errorMessage } from "@/api/client";
import type { Question, QuestionsMap } from "@/api/types";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { Field } from "@/components/common/Field";
import { NameInput, nameError } from "@/components/common/NameInput";
import { Reveal, RevealList } from "@/components/motion/primitives";
import { SectionCard } from "@/components/common/SectionCard";
import { QuestionCard } from "@/components/questions/QuestionCard";
import { QuestionEditor } from "@/components/questions/QuestionEditor";
import { TabHeader } from "@/components/swift/TabHeader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DEFAULT_NAME,
  useDatasetNames,
  useMeta,
  useQuestions,
  useSaveQuestions,
} from "@/hooks/queries";
import { useConfirm } from "@/hooks/confirm";
import { newQuestion, renameKey } from "@/lib/questions";
import { validateQuestions } from "@/lib/validation";

function freshName(existing: string[]): string {
  let i = existing.length + 1;
  while (existing.includes(`question_${i}`)) i += 1;
  return `question_${i}`;
}

/** The question being edited in the dialog; `isNew` ones are inserted on save. */
interface Editing {
  name: string;
  question: Question;
  isNew: boolean;
}

/** Container: tab 1 of Falco-Swift, the question sets the teacher and the model answer. */
export function QuestionsTab() {
  const [setInput, setSetInput] = useState(DEFAULT_NAME);
  const [set, setSet] = useState(DEFAULT_NAME);
  const meta = useMeta();
  const storedNames = useDatasetNames();
  const query = useQuestions(set);
  const save = useSaveQuestions(set);
  const confirm = useConfirm();
  const setInputError = nameError(setInput.trim());
  const [draft, setDraft] = useState<QuestionsMap>({});
  const [dirty, setDirty] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);

  const missing = query.error instanceof ApiError && query.error.status === 404;

  useEffect(() => {
    if (query.data) {
      setDraft(query.data.questions);
      setDirty(false);
    } else if (missing) {
      setDraft({});
      setDirty(false);
    }
  }, [query.data, missing]);

  const names = Object.keys(draft);
  const clientErrors = validateQuestions(draft);
  const invalidCount = Object.keys(clientErrors).length;

  const update = (next: QuestionsMap) => {
    setDraft(next);
    setDirty(true);
    setSaved(false);
  };

  const add = () =>
    setEditing({ name: freshName(names), question: newQuestion(), isNew: true });

  const applyEdit = (name: string, question: Question) => {
    if (!editing) return;
    let next: QuestionsMap;
    if (editing.isNew) {
      next = { ...draft, [name]: question };
    } else {
      next = name === editing.name ? { ...draft } : renameKey(draft, editing.name, name);
      next[name] = question;
    }
    setServerErrors(({ [editing.name]: _old, ...rest }) => rest);
    update(next);
    setEditing(null);
  };

  const remove = async (name: string) => {
    const confirmed = await confirm({
      title: "Delete question?",
      description: `Delete question "${name}"?`,
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!confirmed) return;
    const next = { ...draft };
    delete next[name];
    update(next);
    setEditing(null);
  };

  const onSave = () => {
    setServerErrors({});
    save.mutate(draft, {
      onSuccess: () => {
        setDirty(false);
        setSaved(true);
        toast.success(`Saved question set ${set}`);
      },
      onError: (error) => {
        if (error instanceof ApiError && error.fieldErrors) {
          setServerErrors(error.fieldErrors);
          toast.error("The server rejected some questions");
        } else {
          toast.error("Could not save the questions", { description: errorMessage(error) });
        }
      },
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <TabHeader
        title="Questions"
        description="What the model answers about each state: yes/no statements, one-of choices or ordered scores."
        actions={
          <>
            {dirty && <Badge variant="warning">unsaved changes</Badge>}
            {saved && !dirty && <Badge variant="success">saved</Badge>}
            <Button onClick={onSave} disabled={save.isPending || invalidCount > 0 || !dirty}>
              <Save />
              {save.isPending ? "Saving..." : "Save set"}
            </Button>
          </>
        }
      />

      <SectionCard>
        <form
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              dirty &&
              !(await confirm({
                title: "Discard unsaved changes?",
                description: "Your edits to this question set are not saved yet.",
                confirmLabel: "Discard",
                destructive: true,
              }))
            )
              return;
            setSet(setInput.trim() || DEFAULT_NAME);
          }}
        >
          <Field
            label="Question set"
            hint="Pick a stored set or type a new name."
            error={setInputError}
            className="flex-1"
          >
            <NameInput
              value={setInput}
              suggestions={storedNames.data?.questions}
              onChange={(e) => setSetInput(e.target.value)}
            />
          </Field>
          <Button type="submit" variant="outline" className="sm:mb-6" disabled={!!setInputError}>
            Load
          </Button>
        </form>
        {missing && (
          <Alert variant="info">
            <Info />
            <AlertDescription>
              Question set {set} does not exist yet. Add questions and save to create it.
            </AlertDescription>
          </Alert>
        )}
        {!missing && <ErrorAlert error={query.error} />}
        {invalidCount > 0 && (
          <Alert variant="warning">
            <TriangleAlert />
            <AlertDescription>
              {invalidCount} question{invalidCount > 1 ? "s have" : " has"} errors. Fix them before
              saving.
            </AlertDescription>
          </Alert>
        )}
        {Object.keys(serverErrors).length > 0 && (
          <Alert variant="destructive">
            <CircleAlert />
            <AlertDescription>The server rejected some questions; see the marked ones.</AlertDescription>
          </Alert>
        )}
      </SectionCard>

      <section className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-xl">
            {names.length} question{names.length === 1 ? "" : "s"}
          </h3>
          <Button variant="outline" onClick={add}>
            <Plus />
            Add question
          </Button>
        </div>
        {query.isLoading && (
          <div className="grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-44 rounded-lg" />
            <Skeleton className="h-44 rounded-lg" />
          </div>
        )}
        <RevealList className="grid gap-4 lg:grid-cols-2">
          <AnimatePresence>
            {names.map((name) => (
              <Reveal key={name} layout="position" whileHover={{ y: -2 }} className="min-w-0">
                <QuestionCard
                  name={name}
                  question={draft[name]}
                  clientErrors={clientErrors[name]}
                  serverError={serverErrors[name]}
                  onEdit={() => setEditing({ name, question: draft[name], isNew: false })}
                />
              </Reveal>
            ))}
          </AnimatePresence>
        </RevealList>
        {!names.length && !query.isLoading && (
          <button
            type="button"
            onClick={add}
            className="grid min-h-40 place-items-center rounded-xl border border-dashed text-body text-text-3 transition-colors hover:bg-surface-container hover:text-foreground"
          >
            No questions yet. Define questions: add the first one.
          </button>
        )}
      </section>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="text-headline-sm">
              {editing?.isNew ? "New question" : "Edit question"}
            </DialogTitle>
            <DialogDescription>
              Changes apply to the list; use Save set to store question set {set}.
            </DialogDescription>
          </DialogHeader>
          {editing && (
            <QuestionEditor
              key={`${editing.name}-${editing.isNew}`}
              name={editing.name}
              question={editing.question}
              otherNames={names.filter((n) => editing.isNew || n !== editing.name)}
              serverError={editing.isNew ? undefined : serverErrors[editing.name]}
              types={meta.data?.question_types}
              onSave={applyEdit}
              onCancel={() => setEditing(null)}
              onDelete={editing.isNew ? undefined : () => remove(editing.name)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
