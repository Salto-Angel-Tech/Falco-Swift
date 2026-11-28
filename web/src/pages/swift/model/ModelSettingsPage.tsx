import { Cpu, FlaskConical, ListChecks, Trash2, TriangleAlert } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Field } from "@/components/common/Field";
import { NameInput, nameError } from "@/components/common/NameInput";
import { SectionCard } from "@/components/common/SectionCard";
import { useModelWorkspace } from "@/components/models/ModelWorkspaceContext";
import { QuestionRow } from "@/components/models/QuestionRow";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { DEFAULT_NAME, useDatasetNames } from "@/hooks/queries";
import { fixed, formatDate } from "@/lib/format";
import { parseQuestionsMap } from "@/lib/predictions";

function configValue(config: Record<string, unknown> | null, key: string): string {
  const value = config?.[key];
  return value === null || value === undefined ? "–" : String(value);
}

/** Presentational: a heading for a SectionCard title, so each section is navigable. */
function SectionTitle({ children }: { children: string }) {
  return <h3 className="m-0">{children}</h3>;
}

/** Container: which question set the chat answers, its questions and their JSON. */
function ChatQuestionsSection({ suggestions }: { suggestions?: string[] }) {
  const { chat } = useModelWorkspace();
  const [setInput, setSetInput] = useState(chat.questionSet);
  const error = nameError(setInput.trim());
  const questions = useMemo(() => parseQuestionsMap(chat.questionsText), [chat.questionsText]);
  const entries = questions ? Object.entries(questions) : [];

  const onUse = (event: FormEvent) => {
    event.preventDefault();
    if (!error) chat.setQuestionSet(setInput.trim() || DEFAULT_NAME);
  };

  return (
    <SectionCard
      title={<SectionTitle>Questions for chat</SectionTitle>}
      description="Every chat message is answered with these questions."
      icon={ListChecks}
    >
      <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={onUse}>
        <Field label="Question set in use" hint="Pick a stored set or type its name." error={error} className="flex-1">
          <NameInput value={setInput} suggestions={suggestions} onChange={(e) => setSetInput(e.target.value)} />
        </Field>
        <Button type="submit" variant="outline" className="h-10 px-4 sm:mb-6" disabled={!!error}>
          Use
        </Button>
      </form>
      {entries.length > 0 ? (
        <ul aria-label="Chat questions" className="m-0 flex list-none flex-col gap-2 p-0">
          {entries.map(([name, question]) => (
            <QuestionRow key={name} name={name} question={question} />
          ))}
        </ul>
      ) : (
        <p className="text-body text-text-3">
          {chat.questionsText.trim() ? "The questions JSON is not valid." : `No questions in set ${chat.questionSet}.`}
        </p>
      )}
      <details>
        <summary className="inline-flex min-h-10 cursor-pointer items-center rounded-sm text-body font-medium text-primary select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          Edit JSON
        </summary>
        <Textarea
          aria-label="Questions (JSON)"
          rows={10}
          value={chat.questionsText}
          onChange={(e) => chat.setQuestionsText(e.target.value)}
          className="mt-3 border-0 bg-surface-low font-mono text-code-base shadow-none md:text-code-base"
        />
        <p className="mt-2 text-caption text-text-3">
          Prefilled from question set {chat.questionSet}. Edits apply to this chat only and are not saved.
        </p>
      </details>
    </SectionCard>
  );
}

/** Container: the case set and question set the Tests tab runs. */
function TestsSection({ suggestions }: { suggestions?: { cases?: string[]; questions?: string[] } }) {
  const { model, tests } = useModelWorkspace();
  const [caseSetInput, setCaseSetInput] = useState(tests.caseSet);
  const caseSetError = nameError(caseSetInput.trim());
  const questionSetError = nameError(tests.questionSet.trim());

  return (
    <SectionCard
      title={<SectionTitle>Tests</SectionTitle>}
      description="Changing either set clears the results of the Tests tab."
      icon={FlaskConical}
    >
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
        <form
          className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            tests.openCaseSet(caseSetInput.trim() || DEFAULT_NAME);
          }}
        >
          <Field label="Case set" hint="Pick a stored set or type a new name." error={caseSetError} className="flex-1">
            <NameInput
              value={caseSetInput}
              suggestions={suggestions?.cases}
              onChange={(e) => setCaseSetInput(e.target.value)}
            />
          </Field>
          <Button type="submit" variant="outline" className="h-10 px-4 sm:mb-6" disabled={!!caseSetError}>
            Open
          </Button>
        </form>
        <Field label="Question set" hint={`Answered by ${model.folder}.`} error={questionSetError} className="flex-1">
          <NameInput
            value={tests.questionSet}
            suggestions={suggestions?.questions}
            onChange={(e) => tests.setQuestionSet(e.target.value)}
          />
        </Field>
      </div>
    </SectionCard>
  );
}

/**
 * Container: the Settings tab of a model page: the questions of the chat, the sets the
 * tests use, the model's technical details and deleting it.
 */
export function ModelSettingsPage() {
  const { model, actions } = useModelWorkspace();
  const names = useDatasetNames();
  const details = [
    { label: "Base encoder", value: model.base ?? "–" },
    { label: "Max length", value: configValue(model.config, "max_len") },
    { label: "Pooling", value: configValue(model.config, "pooling") },
    { label: "Temperature", value: fixed(Number(model.config?.temperature ?? Number.NaN), 3) },
    { label: "Folder", value: model.folder },
    { label: "Updated", value: formatDate(model.mtime) },
  ];

  return (
    <div className="flex flex-col gap-5">
      <ChatQuestionsSection suggestions={names.data?.questions} />
      <TestsSection suggestions={names.data} />

      <SectionCard title={<SectionTitle>Technical details</SectionTitle>} icon={Cpu}>
        <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
          {details.map((item) => (
            <div key={item.label} className="flex min-w-0 flex-col gap-0.5">
              <dt className="label-caps text-text-3">{item.label}</dt>
              <dd className="m-0 font-mono text-code-base break-all text-foreground">{item.value}</dd>
            </div>
          ))}
        </dl>
      </SectionCard>

      <SectionCard title={<SectionTitle>Danger zone</SectionTitle>} icon={TriangleAlert}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="m-0 max-w-[60ch] text-body text-muted-foreground">
            {!actions.isProjectModel
              ? "Models outside the project's models/ folder cannot be deleted here."
              : model.active
                ? "The active model cannot be deleted: load another model first."
                : `Deleting removes the folder ${model.folder} for good.`}
          </p>
          <Button
            variant="destructive"
            className="h-10 px-4"
            onClick={actions.onDelete}
            disabled={!actions.canDelete || actions.deleting}
          >
            <Trash2 />
            {actions.deleting ? "Deleting..." : "Delete model"}
          </Button>
        </div>
      </SectionCard>
    </div>
  );
}
