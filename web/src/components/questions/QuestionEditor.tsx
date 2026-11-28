import { CircleAlert, ListChecks, SlidersHorizontal, ToggleLeft, Trash2, type LucideIcon } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useState, type ReactNode } from "react";
import type { Question, QuestionType } from "@/api/types";
import { Field } from "@/components/common/Field";
import { StringListEditor } from "@/components/common/StringListEditor";
import { ChoiceCards } from "@/components/common/wizard/ChoiceCards";
import { Collapse } from "@/components/motion/primitives";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { changeType } from "@/lib/questions";
import { validateName, validateQuestion } from "@/lib/validation";

const TYPE_INFO: Record<QuestionType, { title: string; description: string; example: ReactNode; icon: LucideIcon }> = {
  noul: {
    title: "Yes / no",
    description: "Is a statement true? The model returns how likely it is.",
    example: "“The customer is angry” → 82% yes",
    icon: ToggleLeft,
  },
  choice: {
    title: "One of several",
    description: "Picks one option. The model returns a share for each.",
    example: "Area: billing · tech · sales → billing",
    icon: ListChecks,
  },
  score: {
    title: "Scale",
    description: "Rates on ordered levels. The model returns a 0–1 score.",
    example: "Urgency: low < medium < high → 0.7",
    icon: SlidersHorizontal,
  },
};

interface QuestionEditorProps {
  name: string;
  question: Question;
  /** Names already used by other questions (renaming to one of them is rejected). */
  otherNames: string[];
  serverError?: string;
  types?: QuestionType[];
  onSave: (name: string, question: Question) => void;
  onCancel?: () => void;
  onDelete?: () => void;
}

/**
 * Edits a local copy of one question (name, type, instructions, options/levels) with live
 * validation; `onSave` receives the result only when it is valid.
 */
export function QuestionEditor({
  name,
  question: initial,
  otherNames,
  serverError,
  types = ["noul", "choice", "score"],
  onSave,
  onCancel,
  onDelete,
}: QuestionEditorProps) {
  const [draftName, setDraftName] = useState(name);
  const [question, setQuestion] = useState<Question>(initial);
  const [nameError, setNameError] = useState<string | null>(null);

  const errors = validateQuestion(question);

  const save = () => {
    const trimmed = draftName.trim();
    const error = validateName(trimmed, otherNames);
    setNameError(error);
    if (error || errors.length) return;
    onSave(trimmed, question);
  };

  return (
    <form
      className="flex min-w-0 flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <Field label="Name" error={nameError} hint="Key in the question set and in the model output.">
        <Input
          value={draftName}
          autoComplete="off"
          className="font-mono"
          onChange={(e) => {
            setDraftName(e.target.value);
            setNameError(null);
          }}
        />
      </Field>

      <div className="flex flex-col gap-2">
        <span className="text-[13px] font-medium text-muted-foreground">Type</span>
        <ChoiceCards<QuestionType>
          label="Type"
          options={types.map((type) => ({
            value: type,
            title: TYPE_INFO[type].title,
            description: TYPE_INFO[type].description,
            icon: TYPE_INFO[type].icon,
            detail: TYPE_INFO[type].example,
          }))}
          value={question.type}
          onChange={(type) => setQuestion(changeType(question, type))}
        />
      </div>

      <Field label="Instructions" hint="The question in plain words, as you would ask a colleague.">
        <Textarea
          rows={3}
          value={question.instructions}
          onChange={(e) => setQuestion({ ...question, instructions: e.target.value })}
        />
      </Field>

      {question.type === "choice" && (
        <div className="flex flex-col gap-1">
          <StringListEditor
            label="options"
            items={question.options}
            onChange={(options) => setQuestion({ ...question, options })}
          />
          <p className="text-caption text-text-3">
            At least two. Keep them distinct, so each example clearly fits one.
          </p>
        </div>
      )}
      {question.type === "score" && (
        <div className="flex flex-col gap-1">
          <StringListEditor
            label="levels"
            ordered
            items={question.levels}
            onChange={(levels) => setQuestion({ ...question, levels })}
          />
          <p className="text-caption text-text-3">
            Lowest first, e.g. low, medium, high. Use the arrows to reorder them.
          </p>
        </div>
      )}

      <AnimatePresence initial={false}>
        {(errors.length > 0 || serverError) && (
          <Collapse key="errors">
            <Alert variant="destructive">
              <CircleAlert />
              <AlertDescription>
                <ul aria-label="Validation errors" className="list-none">
                  {errors.map((error) => (
                    <li key={error}>{error}</li>
                  ))}
                  {serverError && <li>Server: {serverError}</li>}
                </ul>
              </AlertDescription>
            </Alert>
          </Collapse>
        )}
      </AnimatePresence>

      <div className="flex flex-col-reverse gap-2 border-t pt-5 sm:flex-row sm:items-center">
        {onDelete && (
          <Button
            type="button"
            variant="destructive"
            className="sm:mr-auto"
            onClick={onDelete}
          >
            <Trash2 />
            Delete
          </Button>
        )}
        <div className="flex flex-col-reverse gap-2 sm:ml-auto sm:flex-row">
          {onCancel && (
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button type="submit" disabled={errors.length > 0}>
            Save question
          </Button>
        </div>
      </div>
    </form>
  );
}
