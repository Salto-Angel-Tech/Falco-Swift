import { BrainCircuit, Bot, Cpu, Database, Gauge, PenLine, Play, Sparkles, Turtle, Zap, type LucideIcon } from "lucide-react";
import { useState } from "react";
import type { DatasetNames, Meta, ParamValue } from "@/api/types";
import { MonoLabel } from "@/components/brand/Eyebrow";
import { Field } from "@/components/common/Field";
import { NameInput, nameError } from "@/components/common/NameInput";
import { ParamForm, type FieldSpec } from "@/components/common/ParamForm";
import { Advanced } from "@/components/common/wizard/Advanced";
import { ChoiceCards } from "@/components/common/wizard/ChoiceCards";
import { WizardShell, type WizardShellStep } from "@/components/common/wizard/WizardShell";
import { Input } from "@/components/ui/input";
import { useWizard } from "@/hooks/useWizard";
import { cleanParams } from "@/lib/format";
import {
  TAG_NUMERIC,
  exampleSource,
  labellingStepValid,
  sourcePatch,
  type ExampleSource,
  type LabellingStepId,
} from "@/lib/labelling";
import { chatProviderInfo } from "@/lib/providers";

const STEPS: (WizardShellStep & { id: LabellingStepId })[] = [
  {
    id: "questions",
    label: "Questions",
    description: "What to ask",
    title: "Which questions should be answered?",
    intro:
      "A teacher model reads each example and answers your question set. The answers become the " +
      "labelled rows your model learns from.",
  },
  {
    id: "examples",
    label: "Examples",
    description: "What to label",
    title: "Where do the examples come from?",
    intro: "The teacher can write new examples for you, or label examples you already imported.",
  },
  {
    id: "teacher",
    label: "Teacher",
    description: "Which AI labels",
    title: "Choose the teacher",
    intro: "A stronger teacher gives better labels but costs more. The default model is a good start.",
  },
  {
    id: "review",
    label: "Review",
    description: "Check and start",
    title: "Review and start",
    intro: "Check the plan below, then start labelling.",
  },
];

const STEP_IDS = STEPS.map((step) => step.id);
const DEFAULT_GENERATE = 50;

const PROVIDER_ICONS: Record<string, LucideIcon> = {
  openai: Sparkles,
  anthropic: BrainCircuit,
  gemini: Sparkles,
  openrouter: Bot,
  groq: Zap,
};

const EFFORT_CHOICES: { value: string; title: string; description: string; icon: LucideIcon }[] = [
  { value: "", title: "Default", description: "Let the provider decide.", icon: Gauge },
  { value: "low", title: "Low", description: "Fast and cheap; fine for simple questions.", icon: Zap },
  { value: "medium", title: "Medium", description: "Thinks a bit before answering.", icon: Gauge },
  { value: "high", title: "High", description: "Thinks longest; for tricky questions.", icon: Turtle },
];
const DEFAULT_EFFORT = "default";

const ADVANCED_FIELDS: FieldSpec[] = [
  { key: "threads", label: "Parallel requests", kind: "number", step: "1", hint: "How many examples are labelled at once." },
  { key: "max_retries", label: "Retries", kind: "number", step: "1", hint: "Attempts per example before giving up." },
  { key: "base_url", label: "Base URL", kind: "text", placeholder: "optional", hint: "Only for a custom endpoint." },
  { key: "api_key_env", label: "API key env var", kind: "text", placeholder: "optional", hint: "Read on the server." },
];

/** An input's value as typed (spaces kept). */
const raw = (value: ParamValue | undefined) => (value === null || value === undefined ? "" : String(value));
/** A value as the job will see it. */
const text = (value: ParamValue | undefined) => raw(value).trim();

interface LabellingWizardProps {
  values: Record<string, ParamValue>;
  meta: Meta;
  names?: DatasetNames;
  /** Adding rows to this existing dataset: the dataset is fixed and the wizard opens on Examples. */
  append?: string | null;
  /** Another labelling job is running: starting is not possible. */
  blocked?: boolean;
  starting?: boolean;
  onChange: (key: string, value: string) => void;
  onStart: (params: Record<string, ParamValue>) => void;
}

/** Presentational: a four-step guide (questions, examples, teacher, review) to start a labelling job. */
export function LabellingWizard({
  values,
  meta,
  names,
  append,
  blocked,
  starting,
  onChange,
  onStart,
}: LabellingWizardProps) {
  const wizard = useWizard(STEP_IDS, (id) => labellingStepValid(id, values), {
    initial: append ? "examples" : undefined,
  });
  // Kept locally: "stored examples" with no pool typed yet looks like "generate 0" in the values.
  const [source, setSource] = useState<ExampleSource>(() => exampleSource(values));
  const provider = text(values.provider);
  const model = text(values.model) || meta.default_models[provider] || "";
  const effort = text(values.effort);
  const efforts = EFFORT_CHOICES.filter((choice) => !choice.value || meta.efforts.includes(choice.value));

  const changeProvider = (next: string) => {
    if (!text(values.model) || text(values.model) === meta.default_models[provider]) {
      onChange("model", meta.default_models[next] ?? "");
    }
    onChange("provider", next);
  };

  const chooseSource = (next: ExampleSource) => {
    setSource(next);
    for (const [key, value] of Object.entries(sourcePatch(next, values, DEFAULT_GENERATE))) onChange(key, value);
  };

  const start = () => onStart(cleanParams({ ...values, model: model || null }, TAG_NUMERIC));

  return (
    <WizardShell
      label="Labelling steps"
      steps={STEPS}
      current={wizard.index}
      onStep={(i) => (i === wizard.index + 1 ? wizard.next() : wizard.goTo(i))}
      canNext={wizard.canNext}
      canFinish={!blocked && wizard.allValid}
      finalLabel={blocked ? "A labelling job is running" : starting ? "Starting..." : "Start labelling"}
      finalIcon={Play}
      onFinish={start}
      busy={starting}
    >
      {append && (
        <p className="rounded-md bg-surface-low px-3 py-2 text-body text-muted-foreground">
          Adding rows to <strong className="text-foreground">{append}</strong>. Examples it already has are skipped.
        </p>
      )}

      {wizard.stepId === "questions" && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Question set" hint="Edit the questions under Questions." error={nameError(text(values.questions))}>
            <NameInput
              value={text(values.questions)}
              suggestions={names?.questions}
              placeholder="default"
              onChange={(e) => onChange("questions", e.target.value)}
            />
          </Field>
          <Field
            label="Dataset"
            hint={append ? "Fixed: new rows are added to this dataset." : "A new name, or an existing dataset to add rows to."}
            error={nameError(text(values.dataset))}
          >
            <NameInput
              value={text(values.dataset)}
              suggestions={names?.data}
              placeholder="support-v1"
              disabled={!!append}
              onChange={(e) => onChange("dataset", e.target.value)}
            />
          </Field>
        </div>
      )}

      {wizard.stepId === "examples" && (
        <>
          <ChoiceCards<ExampleSource>
            label="Example source"
            columns={2}
            options={[
              {
                value: "generate",
                title: "Write new examples",
                description: "The teacher invents realistic messages about your topic.",
                icon: PenLine,
                recommended: true,
              },
              {
                value: "existing",
                title: "Use stored examples",
                description: "Label a pool you imported with falco db import states.",
                icon: Database,
              },
            ]}
            value={source}
            onChange={chooseSource}
          />
          {source === "generate" ? (
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="How many examples?" hint="50–200 is a good first dataset.">
                <Input
                  type="number"
                  min={1}
                  step={1}
                  value={raw(values.generate)}
                  onChange={(e) => onChange("generate", e.target.value)}
                  className="font-mono"
                />
              </Field>
              <Field
                label="What are the examples about?"
                hint="One sentence, e.g. “Customer messages to an online bank”."
                className="sm:col-span-2"
              >
                <Input value={raw(values.domain)} onChange={(e) => onChange("domain", e.target.value)} />
              </Field>
              <div className="sm:col-span-3">
                <Advanced hint="Optional. Where the new examples are kept for later reuse.">
                  <Field label="Keep new examples in pool" error={nameError(text(values.generated_pool))} className="max-w-md">
                    <NameInput
                      value={text(values.generated_pool)}
                      suggestions={names?.states}
                      onChange={(e) => onChange("generated_pool", e.target.value)}
                    />
                  </Field>
                </Advanced>
              </div>
            </div>
          ) : (
            <Field
              label="Stored examples (state pool)"
              hint="Pick one of your imported pools."
              error={nameError(text(values.states))}
              className="max-w-md"
            >
              <NameInput
                value={text(values.states)}
                suggestions={names?.states}
                placeholder="pool name"
                onChange={(e) => onChange("states", e.target.value)}
              />
            </Field>
          )}
        </>
      )}

      {wizard.stepId === "teacher" && (
        <>
          <ChoiceCards
            label="Teacher provider"
            options={meta.providers.map((id) => ({
              value: id,
              ...chatProviderInfo(id),
              icon: PROVIDER_ICONS[id] ?? Cpu,
            }))}
            value={provider || null}
            onChange={changeProvider}
          />
          <div className="max-w-md">
            <ParamForm
              fields={[{ key: "model", label: "Model", kind: "model", modelKind: "chat", provider, hint: "Starts at the provider's default." }]}
              values={values}
              onChange={onChange}
            />
          </div>
          <div className="flex flex-col gap-2">
            <MonoLabel>Effort</MonoLabel>
            <ChoiceCards
              label="Effort"
              columns={4}
              options={efforts.map((choice) => ({ ...choice, value: choice.value || DEFAULT_EFFORT }))}
              value={effort ? (efforts.some((c) => c.value === effort) ? effort : null) : DEFAULT_EFFORT}
              onChange={(value) => onChange("effort", value === DEFAULT_EFFORT ? "" : value)}
            />
            {effort && !efforts.some((c) => c.value === effort) && (
              <p className="text-caption text-text-3">Custom effort: {effort}.</p>
            )}
          </div>
          <Advanced hint="Optional. Speed, retries and custom endpoints.">
            <ParamForm fields={ADVANCED_FIELDS} values={values} onChange={onChange} />
          </Advanced>
        </>
      )}

      {wizard.stepId === "review" && (
        <>
          <p data-testid="labelling-summary" className="rounded-xl bg-brand-tint p-4 text-headline-sm font-normal text-foreground">
            <strong>
              {chatProviderInfo(provider).title} {model}
            </strong>{" "}
            {source === "generate" ? (
              <>
                will write <strong>{text(values.generate)}</strong> new examples
                {text(values.domain) ? <> about “{text(values.domain)}”</> : null}, answer the questions in{" "}
              </>
            ) : (
              <>
                will take the examples in <strong>{text(values.states)}</strong>, answer the questions in{" "}
              </>
            )}
            <strong>{text(values.questions)}</strong> for each, and save the rows to the dataset{" "}
            <strong>{text(values.dataset)}</strong>.
          </p>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            {[
              ["Effort", effort || "provider default"],
              ["Parallel requests", text(values.threads) || "default"],
              ["Retries", text(values.max_retries) || "default"],
              ["Base URL", text(values.base_url) || "provider default"],
            ].map(([label, value]) => (
              <div key={label} className="flex min-w-0 items-baseline justify-between gap-3">
                <dt className="text-body text-muted-foreground">{label}</dt>
                <dd className="truncate font-mono text-caption text-foreground">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-caption text-text-3">
            Labelling runs in the background and calls the teacher once per example, so it can take a while.
          </p>
        </>
      )}
    </WizardShell>
  );
}
