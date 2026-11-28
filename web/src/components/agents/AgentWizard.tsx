import { Bot, BrainCircuit, Cpu, HardDrive, Plus, Save, Sparkles, Zap, type LucideIcon } from "lucide-react";
import { useState } from "react";
import type { AdkAgentBody, AdkEmbeddingProviderId, AdkProviders } from "@/api/types";
import { MonoLabel } from "@/components/brand/Eyebrow";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { Field } from "@/components/common/Field";
import { ModelPicker } from "@/components/common/ModelPicker";
import { Advanced } from "@/components/common/wizard/Advanced";
import { ChoiceCards } from "@/components/common/wizard/ChoiceCards";
import { WizardShell, type WizardShellStep } from "@/components/common/wizard/WizardShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useWizard, type WizardMode } from "@/hooks/useWizard";
import {
  PROMPT_TEMPLATES,
  agentFormErrors,
  agentStepErrors,
  changeProvider,
  formToBody,
  type AgentFormValues,
  type AgentStepId,
} from "@/lib/adkAgents";
import { chatProviderInfo, embeddingProviderInfo } from "@/lib/providers";

const STEPS: (WizardShellStep & { id: AgentStepId })[] = [
  {
    id: "purpose",
    label: "Purpose",
    description: "What it answers",
    title: "What is this agent for?",
    intro:
      "Give it a short name and describe the questions it should answer. When a graph routes a " +
      "message, the router compares it with these descriptions to pick the right agent.",
    example: (
      <>
        <span>
          <strong className="text-foreground">Good:</strong> “Billing, invoices, payment methods and refunds.”
        </span>
        <span>
          <strong className="text-foreground">Too vague:</strong> “Helps customers.” The router cannot tell it apart
          from other agents.
        </span>
      </>
    ),
  },
  {
    id: "brain",
    label: "Brain",
    description: "Which AI model",
    title: "Choose its brain",
    intro: "Pick the AI provider and model that write the answers. The default model is a safe choice.",
  },
  {
    id: "instructions",
    label: "Instructions",
    description: "How it behaves",
    title: "Tell it how to behave",
    intro:
      "The system prompt is read before every conversation: tone, rules and what to do when it " +
      "does not know. Start from a template and adapt it, or leave it empty.",
  },
  {
    id: "knowledge",
    label: "Knowledge",
    description: "What it reads",
    title: "Decide how it searches its documents",
    intro:
      "Agents answer from the documents you upload. Before each answer it searches them and " +
      "reads the passages that match the question best.",
  },
  {
    id: "review",
    label: "Review",
    description: "Check and finish",
    title: "Review",
    intro: "Check the agent in plain words. You can go back to any step.",
  },
];

const STEP_IDS = STEPS.map((step) => step.id);

const CHAT_ICONS: Record<string, LucideIcon> = {
  openai: Sparkles,
  anthropic: BrainCircuit,
  gemini: Sparkles,
  openrouter: Bot,
  groq: Zap,
};

const EMBEDDING_ICONS: Record<string, LucideIcon> = { local: HardDrive };

interface AgentWizardProps {
  providers: AdkProviders;
  initial: AgentFormValues;
  /** Create walks the steps in order; edit opens any step and saves from each. */
  mode?: WizardMode;
  onSubmit: (body: AdkAgentBody) => void;
  submitting?: boolean;
  error?: unknown;
}

/** Presentational: create or edit an agent in five short steps. The parent remounts it per agent. */
export function AgentWizard({ providers, initial, mode = "create", onSubmit, submitting, error }: AgentWizardProps) {
  const [values, setValues] = useState(initial);
  const [touched, setTouched] = useState<Set<keyof AgentFormValues>>(() => new Set());
  const wizard = useWizard(STEP_IDS, (id) => Object.keys(agentStepErrors(id, values)).length === 0, { mode });
  const errors = agentFormErrors(values);
  const shown = (key: keyof AgentFormValues) => (touched.has(key) ? errors[key] : undefined);
  const chat = providers.chat.find((provider) => provider.id === values.provider);
  const embedding = providers.embedding.find((provider) => provider.id === values.embedding_provider);
  const edit = mode === "edit";

  const set = <K extends keyof AgentFormValues>(key: K, value: AgentFormValues[K]) => {
    setValues((current) => ({ ...current, [key]: value }));
    setTouched((current) => new Set(current).add(key));
  };

  const insertTemplate = (text: string) =>
    set("system_prompt", values.system_prompt.trim() ? `${values.system_prompt.trimEnd()}\n\n${text}` : text);

  const steps = edit
    ? STEPS.map((step) => (step.id === "review" ? { ...step, description: "Check and save" } : step))
    : STEPS;
  const finalLabel = submitting ? "Saving..." : edit ? "Save agent" : "Create agent";

  return (
    <WizardShell
      label="Agent steps"
      steps={steps}
      current={wizard.index}
      onStep={(i) => (i === wizard.index + 1 && !edit ? wizard.next() : wizard.goTo(i))}
      canNext={wizard.canNext}
      canFinish={wizard.allValid}
      finalLabel={finalLabel}
      finalIcon={edit ? Save : Plus}
      onFinish={() => onSubmit(formToBody(values))}
      busy={submitting}
      mode={mode}
    >
      {wizard.stepId === "purpose" && (
        <div className="grid gap-4">
          <Field label="Name" hint="Short and lowercase works well, e.g. billing." error={shown("name")} className="max-w-md">
            <Input value={values.name} onChange={(e) => set("name", e.target.value)} placeholder="billing" />
          </Field>
          <Field
            label="Routing description"
            hint="The router reads this to decide when to hand a message to this agent. Name the topics it covers."
            error={shown("description")}
          >
            <Textarea
              rows={3}
              value={values.description}
              onChange={(e) => set("description", e.target.value)}
              placeholder="Billing, invoices and refunds"
            />
          </Field>
        </div>
      )}

      {wizard.stepId === "brain" && (
        <>
          <ChoiceCards
            label="Provider"
            columns={providers.chat.length > 3 ? 3 : undefined}
            options={providers.chat.map((provider) => ({
              value: provider.id,
              ...chatProviderInfo(provider.id),
              icon: CHAT_ICONS[provider.id] ?? Cpu,
            }))}
            value={values.provider || null}
            onChange={(id) => {
              setValues((current) => changeProvider(current, id, providers.chat));
              setTouched((current) => new Set(current).add("provider"));
            }}
          />
          {shown("provider") && <p className="text-caption text-destructive">{shown("provider")}</p>}
          <Field label="Model" hint="Bigger models answer better but cost more and are slower." error={shown("model")} className="max-w-md">
            <ModelPicker
              kind="chat"
              provider={values.provider}
              value={values.model}
              onChange={(id) => set("model", id)}
              disabled={!values.provider}
            />
          </Field>
          <Advanced hint="Optional. Only needed for a custom endpoint or a different key variable.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Base URL" hint="Leave empty for the provider default.">
                <Input
                  value={values.base_url}
                  onChange={(e) => set("base_url", e.target.value)}
                  placeholder={chat?.base_url ?? "https://…"}
                  className="font-mono"
                />
              </Field>
              <Field label="API key env var" hint="Read on the server when no key is stored for this agent.">
                <Input
                  value={values.api_key_env}
                  onChange={(e) => set("api_key_env", e.target.value)}
                  placeholder={chat?.key_env ?? "PROVIDER_API_KEY"}
                  className="font-mono"
                />
              </Field>
            </div>
          </Advanced>
        </>
      )}

      {wizard.stepId === "instructions" && (
        <>
          <div className="flex flex-col gap-2">
            <MonoLabel>Start from a template</MonoLabel>
            <div className="grid gap-2 sm:grid-cols-3">
              {PROMPT_TEMPLATES.map((template) => (
                <Button
                  key={template.id}
                  type="button"
                  variant="outline"
                  onClick={() => insertTemplate(template.text)}
                  className="h-auto min-h-11 flex-col items-start gap-0.5 whitespace-normal py-2 text-left"
                >
                  <span className="font-semibold">{template.label}</span>
                  <span className="text-caption font-normal text-muted-foreground">{template.description}</span>
                </Button>
              ))}
            </div>
          </div>
          <Field label="System prompt" hint="Optional. Clicking a template adds it to the end of the text.">
            <Textarea
              rows={6}
              value={values.system_prompt}
              onChange={(e) => set("system_prompt", e.target.value)}
              placeholder="You are the billing assistant. Answer briefly using the knowledge base."
            />
          </Field>
        </>
      )}

      {wizard.stepId === "knowledge" && (
        <>
          <ChoiceCards
            label="Embedder"
            options={providers.embedding.map((provider) => ({
              value: provider.id,
              ...embeddingProviderInfo(provider.id),
              icon: EMBEDDING_ICONS[provider.id] ?? Sparkles,
              recommended: provider.id === "local" ? true : undefined,
            }))}
            value={values.embedding_provider}
            onChange={(id) =>
              // A model of the previous embedder means nothing to the new one: use its default.
              setValues((current) => ({
                ...current,
                embedding_provider: id as AdkEmbeddingProviderId,
                embedding_model: "",
              }))
            }
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Embedding model"
              hint={
                edit
                  ? "Changing the embedder means re-uploading the documents."
                  : "The default is fine for most agents."
              }
            >
              <ModelPicker
                kind="embedding"
                provider={values.embedding_provider}
                value={values.embedding_model || embedding?.default_model || ""}
                // Keep the provider default implicit (null in the body) so it follows Falco's default.
                onChange={(id) => set("embedding_model", id === embedding?.default_model ? "" : id)}
              />
            </Field>
            <Field
              label="Passages per answer (top K)"
              hint="How many passages it reads before answering. 3–6 suits most agents; more gives context but slows it down."
              error={shown("top_k")}
            >
              <Input
                type="number"
                min={1}
                max={50}
                value={values.top_k}
                onChange={(e) => set("top_k", e.target.value)}
                className="font-mono"
              />
            </Field>
          </div>
        </>
      )}

      {wizard.stepId === "review" && (
        <>
          <p data-testid="agent-summary" className="rounded-xl bg-brand-tint p-4 text-headline-sm font-normal text-foreground">
            <strong>{values.name.trim()}</strong> answers questions about “{values.description.trim()}” with{" "}
            <strong>
              {chatProviderInfo(values.provider).title} {values.model.trim()}
            </strong>{" "}
            and reads the <strong>{values.top_k}</strong> most relevant passages of its knowledge base.
          </p>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            {[
              ["Instructions", values.system_prompt.trim() ? `${values.system_prompt.trim().length} characters` : "none"],
              ["Embedder", `${embeddingProviderInfo(values.embedding_provider).title} · ${values.embedding_model || embedding?.default_model || "default"}`],
              ["Base URL", values.base_url.trim() || "provider default"],
              ["API key env var", values.api_key_env.trim() || chat?.key_env || "provider default"],
            ].map(([label, value]) => (
              <div key={label} className="flex min-w-0 items-baseline justify-between gap-3">
                <dt className="text-body text-muted-foreground">{label}</dt>
                <dd className="truncate font-mono text-caption text-foreground">{value}</dd>
              </div>
            ))}
          </dl>
          {!edit && (
            <p className="text-caption text-text-3">
              Next you will add its API key and documents. You can change everything later.
            </p>
          )}
        </>
      )}

      <ErrorAlert error={error} />
    </WizardShell>
  );
}
