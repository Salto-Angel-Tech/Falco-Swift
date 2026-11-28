import { useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/api/client";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { Field } from "@/components/common/Field";
import { nameError as checkName } from "@/components/common/NameInput";
import { StepIntro } from "@/components/common/wizard/StepIntro";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { usePutCase } from "@/hooks/queries";
import { parseStateInput } from "@/lib/format";

export interface CaseDraft {
  name: string;
  id: string;
  state: string;
  isNew: boolean;
}

export const EMPTY_CASE: CaseDraft = { name: "", id: "", state: "", isNew: true };

const EXAMPLE = { message: "My card was charged twice for the same order." };
const EXAMPLE_STATE = JSON.stringify(EXAMPLE, null, 2);

/** Container: form that saves one case of a case set (PUT /api/cases/{name}). */
export function CaseEditor({
  caseSet,
  draft,
  onDone,
}: {
  caseSet: string;
  draft: CaseDraft;
  onDone: () => void;
}) {
  const [value, setValue] = useState(draft);
  const put = usePutCase(caseSet);
  const nameError = checkName(value.name);

  const save = () =>
    put.mutate(
      { name: value.name, id: value.id.trim() || null, state: parseStateInput(value.state) },
      {
        onSuccess: () => {
          toast.success(`Saved case ${value.name}`);
          onDone();
        },
        onError: (error) => toast.error("Could not save the case", { description: errorMessage(error) }),
      },
    );

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <StepIntro
        intro="A case is one example message with a known situation. Evaluate runs the model on every case so you can check its answers."
        example={
          <>
            <span>Example state:</span>
            <code className="font-mono text-caption break-all text-foreground">{JSON.stringify(EXAMPLE)}</code>
            {!value.state.trim() && (
              <Button
                type="button"
                variant="link"
                className="h-auto min-h-11 w-fit p-0"
                onClick={() => setValue({ ...value, state: EXAMPLE_STATE })}
              >
                Use this example
              </Button>
            )}
          </>
        }
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" error={nameError} hint="Unique within the case set, e.g. double-charge.">
          <Input
            value={value.name}
            disabled={!value.isNew}
            className="font-mono"
            onChange={(e) => setValue({ ...value, name: e.target.value })}
          />
        </Field>
        <Field label="Id" hint="Optional identifier.">
          <Input value={value.id} onChange={(e) => setValue({ ...value, id: e.target.value })} />
        </Field>
      </div>
      <Field label="State" hint="The situation the model reads: plain text or JSON, like the examples it was trained on.">
        <Textarea
          rows={7}
          value={value.state}
          className="font-mono text-[13px]"
          onChange={(e) => setValue({ ...value, state: e.target.value })}
        />
      </Field>
      <ErrorAlert error={put.error} />
      <div className="flex flex-col-reverse gap-2 border-t pt-5 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={!value.name || !!nameError || !value.state.trim() || put.isPending}
        >
          {put.isPending ? "Saving..." : "Save case"}
        </Button>
      </div>
    </form>
  );
}
