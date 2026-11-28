import { Gauge, Play, Rabbit, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import type { DatasetNames, ParamValue } from "@/api/types";
import { MonoLabel } from "@/components/brand/Eyebrow";
import { Field } from "@/components/common/Field";
import { NameInput, nameError } from "@/components/common/NameInput";
import { ParamForm, type FieldSpec } from "@/components/common/ParamForm";
import { Advanced } from "@/components/common/wizard/Advanced";
import { ChoiceCards } from "@/components/common/wizard/ChoiceCards";
import { WizardShell, type WizardShellStep } from "@/components/common/wizard/WizardShell";
import { useWizard } from "@/hooks/useWizard";
import { cleanParams } from "@/lib/format";
import {
  TRAIN_NUMERIC,
  matchPreset,
  stepValid,
  trainingPresets,
  type PresetId,
  type WizardStepId,
} from "@/lib/trainingWizard";

const STEPS: (WizardShellStep & { id: WizardStepId })[] = [
  {
    id: "data",
    label: "Data",
    description: "What to learn from",
    title: "Choose the examples",
    intro: "Pick the labelled dataset the model will learn from.",
  },
  {
    id: "model",
    label: "Model",
    description: "Starting point and name",
    title: "Choose the model",
    intro: "Start from a pretrained encoder and give the new model a name.",
  },
  {
    id: "settings",
    label: "Settings",
    description: "How long to train",
    title: "Choose how to train",
    intro: "Pick a preset. You can fine-tune every value under Advanced settings.",
  },
  {
    id: "review",
    label: "Review",
    description: "Check and start",
    title: "Review and start",
    intro: "Check the plan below, then start training.",
  },
];

const MODEL_FIELDS: FieldSpec[] = [
  {
    key: "base",
    label: "Base model",
    kind: "model",
    modelKind: "encoder",
    hint: "The pretrained Hugging Face encoder to start from.",
  },
  {
    key: "output",
    label: "Output name",
    kind: "text",
    hint: "The name of the new model, as it will appear under Models.",
  },
];

const ADVANCED_FIELDS: FieldSpec[] = [
  { key: "epochs", label: "Rounds (epochs)", kind: "number", step: "1", hint: "Full passes over the examples." },
  { key: "lr", label: "Learning rate", kind: "number", hint: "How big each learning step is." },
  { key: "batch", label: "Batch size", kind: "number", step: "1", hint: "Examples per step." },
  { key: "max_len", label: "Max length", kind: "number", step: "1", hint: "Tokens per pair." },
  {
    key: "pooling",
    label: "Pooling",
    kind: "select",
    options: [
      { value: "cls", label: "First token (cls)" },
      { value: "mean", label: "Mean of tokens" },
    ],
    hint: "How a pair becomes one vector. Mean suits encoders without a CLS token.",
  },
  { key: "val", label: "Validation share", kind: "number", step: "0.01", hint: "Share of examples held out to check quality." },
  { key: "seed", label: "Seed", kind: "number", step: "1", hint: "Makes a run repeatable." },
];

const STEP_IDS = STEPS.map((s) => s.id);

const PRESET_ICONS: Record<PresetId, typeof Rabbit> = {
  quick: Rabbit,
  balanced: Gauge,
  thorough: Sparkles,
};

const text = (value: ParamValue | undefined) =>
  value === null || value === undefined ? "" : String(value).trim();

const rounds = (value: ParamValue | undefined) => {
  const n = Number(value);
  return `${text(value)} ${n === 1 ? "round" : "rounds"}`;
};

interface TrainingWizardProps {
  values: Record<string, ParamValue>;
  /** Backend defaults the presets are derived from. */
  defaults: Record<string, ParamValue>;
  datasetNames?: DatasetNames["data"];
  /** Preview of the chosen dataset (e.g. its summary card), shown on the Data step. */
  datasetPreview?: ReactNode;
  /** Usable examples in the chosen dataset, when known. */
  examples?: number | null;
  /** Another training is running: starting is not possible. */
  blocked?: boolean;
  starting?: boolean;
  onChange: (key: string, value: string) => void;
  onStart: (params: Record<string, ParamValue>) => void;
}

/** Presentational: a four-step guide (data, model, settings, review) to start a training run. */
export function TrainingWizard({
  values,
  defaults,
  datasetNames,
  datasetPreview,
  examples,
  blocked,
  starting,
  onChange,
  onStart,
}: TrainingWizardProps) {
  const wizard = useWizard(STEP_IDS, (id) => stepValid(id, values));
  const step = STEPS[wizard.index];
  const valid = wizard.canNext;

  const presets = trainingPresets(defaults);
  const preset = matchPreset(values, presets);

  const applyPreset = (id: PresetId) => {
    const chosen = presets.find((p) => p.id === id);
    if (!chosen) return;
    for (const [key, value] of Object.entries(chosen.values)) onChange(key, String(value));
  };

  const dataset = text(values.dataset);

  return (
    <WizardShell
      label="Training steps"
      steps={STEPS}
      current={wizard.index}
      onStep={(i) => (i === wizard.index + 1 ? wizard.next() : wizard.goTo(i))}
      canNext={valid}
      canFinish={!blocked && wizard.allValid}
      finalLabel={blocked ? "A training job is running" : starting ? "Starting..." : "Start training"}
      finalIcon={Play}
      onFinish={() => onStart(cleanParams(values, TRAIN_NUMERIC))}
      busy={starting}
    >
        {step.id === "data" && (
          <>
            <Field
              label="Dataset"
              hint="Type a name or pick one of your labelled datasets."
              error={nameError(dataset)}
              className="max-w-md"
            >
              <NameInput
                value={dataset}
                suggestions={datasetNames}
                placeholder="e.g. support-v1"
                onChange={(e) => onChange("dataset", e.target.value)}
              />
            </Field>
            {valid && datasetPreview}
          </>
        )}

        {step.id === "model" && (
          <ParamForm
            fields={MODEL_FIELDS}
            values={values}
            onChange={(key, value) => onChange(key, value)}
          />
        )}

        {step.id === "settings" && (
          <>
            <ChoiceCards
              label="Training preset"
              options={presets.map((p) => ({
                value: p.id,
                title: p.label,
                description: p.description,
                icon: PRESET_ICONS[p.id],
                detail: `${rounds(p.values.epochs)} · batch ${p.values.batch}`,
              }))}
              value={preset}
              onChange={applyPreset}
            />
            {preset === null && (
              <p className="text-caption text-text-3">Custom settings: none of the presets match.</p>
            )}
            <Advanced hint="Optional. The preset is a good starting point.">
              <ParamForm
                fields={ADVANCED_FIELDS}
                values={values}
                onChange={(key, value) => onChange(key, value)}
              />
            </Advanced>
          </>
        )}

        {step.id === "review" && (
          <>
            <p
              data-testid="training-summary"
              className="rounded-xl bg-brand-tint p-4 text-headline-sm font-normal text-foreground"
            >
              Train <strong>{text(values.output)}</strong> from <strong>{text(values.base)}</strong> on{" "}
              <strong>{dataset}</strong> for <strong>{rounds(values.epochs)}</strong>
              {examples ? (
                <>
                  , using about <strong>{examples}</strong> examples.
                </>
              ) : (
                "."
              )}
            </p>
            <div className="flex flex-col gap-3">
              <MonoLabel>All settings</MonoLabel>
              <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
                {[...MODEL_FIELDS, ...ADVANCED_FIELDS].map((field) => (
                  <div key={field.key} className="flex min-w-0 items-baseline justify-between gap-3">
                    <dt className="text-body text-muted-foreground">{field.label}</dt>
                    <dd className="truncate font-mono text-caption text-foreground">
                      {text(values[field.key]) || "default"}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
            <p className="text-caption text-text-3">
              Training runs in the background. You can follow its progress on the next page.
            </p>
          </>
        )}
    </WizardShell>
  );
}
