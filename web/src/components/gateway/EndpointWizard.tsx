import { Bot, BrainCircuit, MessageSquareText, Route, Send, Workflow } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { EndpointKind, EndpointMode, GatewayEndpointBody } from "@/api/gatewayTypes";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { Field } from "@/components/common/Field";
import { ChoiceCards, type Choice } from "@/components/common/wizard/ChoiceCards";
import { WizardShell, type WizardShellStep } from "@/components/common/wizard/WizardShell";
import { Input } from "@/components/ui/input";
import { useWizard } from "@/hooks/useWizard";
import {
  ENDPOINT_MODES,
  ENDPOINT_STEPS,
  emptyEndpointForm,
  endpointBody,
  endpointStepErrors,
  slugify,
  type EndpointFormValues,
  type EndpointStepId,
} from "@/lib/gateway";

export interface EndpointTarget {
  id: string;
  label: string;
  /** A short note under the label (description, "active", agent count). */
  detail?: string;
}

export type EndpointTargets = Record<EndpointKind, EndpointTarget[]>;

const STEPS: (WizardShellStep & { id: EndpointStepId })[] = [
  {
    id: "kind",
    label: "What",
    description: "What to expose",
    title: "What do you want to expose?",
    intro: "Pick the kind of thing other applications will call over HTTP with an API key.",
  },
  {
    id: "target",
    label: "Which",
    description: "Which one and how",
    title: "Which one, and how should it answer?",
    intro: "Choose the model, agent or graph of this project, then what a call returns.",
  },
  {
    id: "settings",
    label: "Settings",
    description: "Address and logging",
    title: "Name its address",
    intro:
      "The slug is the last part of the URL clients call. Keep it short and stable: changing it " +
      "breaks the applications that use it.",
    example: <span>support-router → POST /v1/endpoints/support-router</span>,
  },
  {
    id: "review",
    label: "Review",
    description: "Check and publish",
    title: "Review",
    intro: "Check the endpoint. Once published, any API key with access can call it.",
  },
];

const KIND_CHOICES: Choice<EndpointKind>[] = [
  {
    value: "model",
    title: "Model",
    description: "A trained classifier scores a text against your questions.",
    icon: BrainCircuit,
    detail: "fast · milliseconds",
  },
  {
    value: "agent",
    title: "Agent",
    description: "One assistant answers from its own documents.",
    icon: Bot,
    detail: "calls an LLM · seconds",
  },
  {
    value: "graph",
    title: "Graph",
    description: "Send each message through your routers to the right place.",
    icon: Workflow,
    recommended: true,
  },
];

const MODE_CHOICES: Record<EndpointMode, Omit<Choice<EndpointMode>, "value">> = {
  decide: {
    title: "Decide",
    description: "Returns each question's answer with its confidence.",
    icon: BrainCircuit,
  },
  ask: {
    title: "Ask",
    description: "The agent searches its documents and writes an answer.",
    icon: MessageSquareText,
  },
  route: {
    title: "Route only",
    description: "Returns where the message goes, without writing an answer. Fast.",
    icon: Route,
    detail: "milliseconds",
  },
  invoke: {
    title: "Route & answer",
    description: "Routes the message, then the chosen agent writes the answer.",
    icon: Send,
    detail: "seconds",
  },
};

/** The kind the first step starts on: the card marked "Recommended". */
const DEFAULT_KIND: EndpointKind = KIND_CHOICES.find((choice) => choice.recommended)?.value ?? "graph";

/** The form after picking a kind: its first mode, and no target or derived slug yet. */
function withKind(form: EndpointFormValues, kind: EndpointKind, questionSets: string[], keepSlug: boolean) {
  return {
    ...form,
    kind,
    target_id: "",
    mode: ENDPOINT_MODES[kind][0],
    question_set: kind === "model" && questionSets.includes("default") ? "default" : "",
    slug: keepSlug ? form.slug : "",
  };
}

const KIND_NAMES: Record<EndpointKind, string> = { model: "models", agent: "agents", graph: "graphs" };
const KIND_HINTS: Record<EndpointKind, string> = {
  model: "Train one in Falco-Swift first.",
  agent: "Create one in Agents first.",
  graph: "Build one in Graphs first.",
};

interface EndpointWizardProps {
  targets: EndpointTargets;
  /** Question sets a model endpoint can fall back on when a call sends none. */
  questionSets: string[];
  onSubmit: (body: GatewayEndpointBody) => void;
  submitting?: boolean;
  error?: unknown;
}

/** Presentational: publish a model, agent or graph as an endpoint in four short steps. */
export function EndpointWizard({ targets, questionSets, onSubmit, submitting, error }: EndpointWizardProps) {
  const [values, setValues] = useState<EndpointFormValues>(() =>
    withKind(emptyEndpointForm(), DEFAULT_KIND, questionSets, false),
  );
  const [slugEdited, setSlugEdited] = useState(false);
  const wizard = useWizard(ENDPOINT_STEPS, (id) => Object.keys(endpointStepErrors(id, values)).length === 0);
  const slugError = values.slug ? endpointStepErrors("settings", values).slug : undefined;
  const options = values.kind ? targets[values.kind] : [];
  const target = options.find((option) => option.id === values.target_id);
  // Why Next is disabled, unless the field itself already says it (an invalid typed slug).
  const blocker = wizard.canNext || slugError ? null : Object.values(endpointStepErrors(wizard.stepId, values))[0];

  const chooseKind = (kind: EndpointKind) =>
    setValues((current) => (current.kind === kind ? current : withKind(current, kind, questionSets, slugEdited)));

  const chooseTarget = (id: string) => {
    const label = options.find((option) => option.id === id)?.label ?? id;
    setValues((current) => ({ ...current, target_id: id, slug: slugEdited ? current.slug : slugify(label) }));
  };

  const set = <K extends keyof EndpointFormValues>(key: K, value: EndpointFormValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  return (
    <WizardShell
      label="Endpoint steps"
      steps={STEPS}
      current={wizard.index}
      onStep={(i) => (i === wizard.index + 1 ? wizard.next() : wizard.goTo(i))}
      canNext={wizard.canNext}
      canFinish={wizard.allValid}
      finalLabel={submitting ? "Publishing..." : "Publish endpoint"}
      finalIcon={Send}
      onFinish={() => onSubmit(endpointBody(values))}
      busy={submitting}
    >
      {wizard.stepId === "kind" && (
        <ChoiceCards label="What to expose" options={KIND_CHOICES} value={values.kind} onChange={chooseKind} />
      )}

      {wizard.stepId === "target" && values.kind && (
        <>
          {options.length === 0 ? (
            <EmptyState icon={KIND_CHOICES.find((c) => c.value === values.kind)?.icon ?? Bot}>
              No {KIND_NAMES[values.kind]} yet. {KIND_HINTS[values.kind]}
            </EmptyState>
          ) : (
            <ChoiceCards
              label={`Which ${values.kind}`}
              columns={options.length > 3 ? 3 : undefined}
              options={options.map((option) => ({
                value: option.id,
                title: option.label,
                description: option.detail,
              }))}
              value={values.target_id || null}
              onChange={chooseTarget}
            />
          )}
          <ChoiceCards
            label="How it answers"
            options={ENDPOINT_MODES[values.kind].map((mode) => ({ value: mode, ...MODE_CHOICES[mode] }))}
            value={values.mode}
            onChange={(mode) => set("mode", mode)}
          />
          {values.kind === "model" && (
            <Field
              label="Question set"
              hint="Used when a call sends no questions of its own. Leave empty to make callers always send them."
              className="max-w-md"
            >
              <select
                value={values.question_set}
                onChange={(e) => set("question_set", e.target.value)}
                className="h-10 rounded-md bg-surface-low px-3 text-body text-foreground ring-1 ring-border/60 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <option value="">None: callers send questions</option>
                {questionSets.map((set) => (
                  <option key={set} value={set}>
                    {set}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </>
      )}

      {wizard.stepId === "settings" && (
        <div className="grid gap-4">
          <Field label="Slug" hint="Lowercase letters, digits and dashes." error={slugError} className="max-w-md">
            <Input
              value={values.slug}
              onChange={(e) => {
                setSlugEdited(true);
                set("slug", e.target.value);
              }}
              placeholder="support-router"
              className="font-mono"
            />
          </Field>
          <Toggle
            label="Enabled"
            hint="Disabled endpoints answer 404 until you turn them back on."
            checked={values.enabled}
            onChange={(checked) => set("enabled", checked)}
          />
          <Toggle
            label="Log payload previews"
            hint="Keep the first 2 KB of each request and response in the request log. Off by default: payloads may hold personal data."
            checked={values.log_payloads}
            onChange={(checked) => set("log_payloads", checked)}
          />
        </div>
      )}

      {wizard.stepId === "review" && values.kind && values.mode && (
        <>
          <p
            data-testid="endpoint-summary"
            className="rounded-xl bg-brand-tint p-4 text-headline-sm font-normal break-words text-foreground"
          >
            <code className="font-mono">POST /v1/endpoints/{values.slug}</code> runs{" "}
            <strong>{target?.label ?? values.target_id}</strong> ({values.kind}) in{" "}
            <strong>{MODE_CHOICES[values.mode].title}</strong> mode.
          </p>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            {(
              [
                ["Status", values.enabled ? "enabled" : "disabled"],
                ["Payload previews", values.log_payloads ? "logged (2 KB)" : "not logged"],
                ...(values.kind === "model"
                  ? [["Question set", values.question_set || "callers send questions"]]
                  : []),
              ] as [string, ReactNode][]
            ).map(([label, value]) => (
              <div key={label} className="flex min-w-0 items-baseline justify-between gap-3">
                <dt className="text-body text-muted-foreground">{label}</dt>
                <dd className="truncate font-mono text-caption text-foreground">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-caption text-text-3">Next you will get ready-to-copy code and can try it.</p>
        </>
      )}

      {blocker && (
        <p className="text-caption text-text-3" aria-live="polite">
          {blocker}
        </p>
      )}
      <ErrorAlert error={error} />
    </WizardShell>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex max-w-prose cursor-pointer items-start gap-3 rounded-xl bg-surface-low p-3 ring-1 ring-border/60">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 size-4 shrink-0 accent-primary"
      />
      <span className="flex min-w-0 flex-col gap-1">
        <span className="text-body font-semibold text-foreground">{label}</span>
        <span className="text-caption text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}

