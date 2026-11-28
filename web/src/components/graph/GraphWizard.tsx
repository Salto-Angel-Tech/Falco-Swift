import { Bot, CircleAlert, Feather, Plus, Scale, ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { AdkAgent, AdkGraphBody } from "@/api/types";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { Field } from "@/components/common/Field";
import { ChoiceCards } from "@/components/common/wizard/ChoiceCards";
import { WizardShell, type WizardShellStep } from "@/components/common/wizard/WizardShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useWizard } from "@/hooks/useWizard";
import {
  buildGraphFromWizard,
  graphWizardStepValid,
  precheckGraph,
  type AgentsById,
  type GraphWizardInput,
  type GraphWizardStepId,
  type Strictness,
} from "@/lib/adkGraph";
import { cn } from "@/lib/utils";
import { GraphPreview } from "./GraphPreview";

const STEPS: (WizardShellStep & { id: GraphWizardStepId })[] = [
  {
    id: "goal",
    label: "Goal",
    description: "Name and purpose",
    title: "What will this graph do?",
    intro:
      "A graph receives each message and sends it to the agent that should answer. Name it and " +
      "say in one sentence what it decides.",
    example: (
      <span>
        <strong className="text-foreground">Example:</strong> “customer-support”, routing “Which team should answer
        this customer?”
      </span>
    ),
  },
  {
    id: "agents",
    label: "Agents",
    description: "Who can answer",
    title: "Pick the agents it chooses from",
    intro: "Each chosen agent becomes an option of the router, described by its routing description.",
  },
  {
    id: "routing",
    label: "Routing",
    description: "How it decides",
    title: "Decide how sure it must be",
    intro:
      "The router scores every agent for each message. Choose how confident it must be, and what " +
      "happens when no agent fits.",
  },
  {
    id: "preview",
    label: "Preview",
    description: "Check and create",
    title: "Preview",
    intro: "This is the graph that will be created. You can fine-tune it on the canvas afterwards.",
  },
];

const STEP_IDS = STEPS.map((step) => step.id);
const NO_AGENT = "__none__";

const STRICTNESS_OPTIONS = [
  {
    value: "relaxed" as const,
    title: "Relaxed",
    description: "Always picks an agent, even when it is unsure.",
    icon: Feather,
  },
  {
    value: "balanced" as const,
    title: "Balanced",
    description: "Uses the fallback when no agent is a reasonable match.",
    icon: Scale,
    recommended: true,
  },
  {
    value: "strict" as const,
    title: "Strict",
    description: "Answers only when it is clearly sure; otherwise the fallback replies.",
    icon: ShieldCheck,
  },
];

const listNames = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

interface GraphWizardProps {
  agents: AdkAgent[];
  maxOptions: number;
  onCreate: (body: AdkGraphBody) => void;
  creating?: boolean;
  error?: unknown;
}

/** Presentational: set up a new graph in four steps; it is then opened on the canvas. */
export function GraphWizard({ agents, maxOptions, onCreate, creating, error }: GraphWizardProps) {
  const [input, setInput] = useState<GraphWizardInput>({
    name: "",
    instructions: "",
    agentIds: [],
    strictness: "balanced",
    fallbackMessage: "",
    fallbackAgentId: null,
  });
  const wizard = useWizard(STEP_IDS, (id) => graphWizardStepValid(id, input, maxOptions));
  const set = <K extends keyof GraphWizardInput>(key: K, value: GraphWizardInput[K]) =>
    setInput((current) => ({ ...current, [key]: value }));

  const agentsById = useMemo<AgentsById>(
    () => Object.fromEntries(agents.map((agent) => [agent.id, { name: agent.name, description: agent.description }])),
    [agents],
  );
  const body = useMemo(() => buildGraphFromWizard(input), [input]);
  const problems = useMemo(() => precheckGraph(body, { agents: agentsById, maxOptions }), [body, agentsById, maxOptions]);
  const chosenNames = input.agentIds.map((id) => agentsById[id]?.name ?? id);

  const toggle = (id: string) =>
    set("agentIds", input.agentIds.includes(id) ? input.agentIds.filter((a) => a !== id) : [...input.agentIds, id]);

  return (
    <WizardShell
      label="Graph steps"
      steps={STEPS}
      current={wizard.index}
      onStep={(i) => (i === wizard.index + 1 ? wizard.next() : wizard.goTo(i))}
      canNext={wizard.canNext}
      canFinish={wizard.allValid && problems.length === 0}
      finalLabel={creating ? "Creating..." : "Create graph"}
      finalIcon={Plus}
      onFinish={() => onCreate(body)}
      busy={creating}
    >
      {wizard.stepId === "goal" && (
        <div className="grid gap-4">
          <Field label="Graph name" hint="Shown in the graph list." className="max-w-md">
            <Input value={input.name} maxLength={100} onChange={(e) => set("name", e.target.value)} placeholder="customer-support" />
          </Field>
          <Field label="What does it route?" hint="Optional now; it becomes the router's instructions in step 3.">
            <Textarea
              rows={2}
              value={input.instructions}
              onChange={(e) => set("instructions", e.target.value)}
              placeholder="Which team should answer this customer?"
            />
          </Field>
        </div>
      )}

      {wizard.stepId === "agents" &&
        (agents.length === 0 ? (
          <div className="flex flex-col items-start gap-3 rounded-xl bg-surface-low p-4 ring-1 ring-border/60">
            <p className="text-body text-muted-foreground">
              You have no agents yet. A graph needs at least one agent to send messages to.
            </p>
            <Button asChild>
              <Link to="/agents/new">
                <Plus />
                Create an agent
              </Link>
            </Button>
          </div>
        ) : (
          <fieldset className="flex min-w-0 flex-col gap-3">
            <legend className="sr-only">Agents</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {agents.map((agent) => {
                const checked = input.agentIds.includes(agent.id);
                return (
                  <label
                    key={agent.id}
                    className={cn(
                      "flex min-h-11 min-w-0 cursor-pointer gap-3 rounded-xl p-4 ring-1 transition-[background-color,box-shadow] duration-200 has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50",
                      checked ? "bg-foreground/[0.06] ring-2 ring-foreground/40" : "bg-surface-low ring-border/60 hover:bg-surface-container",
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggle(agent.id)}
                      className="mt-1 size-4 shrink-0 accent-primary"
                    />
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="flex items-center gap-2 text-body font-semibold text-foreground">
                        <Bot aria-hidden="true" className="size-4 shrink-0 text-primary" />
                        {agent.name}
                      </span>
                      <span className="text-caption break-words text-muted-foreground">{agent.description}</span>
                    </span>
                  </label>
                );
              })}
            </div>
            <p className="text-caption text-text-3" aria-live="polite">
              {input.agentIds.length === 0
                ? "Pick at least one agent."
                : `${input.agentIds.length} of ${agents.length} selected${input.agentIds.length > maxOptions ? `; the limit is ${maxOptions}` : ""}.`}
            </p>
          </fieldset>
        ))}

      {wizard.stepId === "routing" && (
        <>
          <Field label="Router instructions" hint="What the router decides between, in plain words.">
            <Textarea
              rows={2}
              value={input.instructions}
              onChange={(e) => set("instructions", e.target.value)}
              placeholder="Which team should answer this customer?"
            />
          </Field>
          {!input.instructions.trim() && (
            <p className="-mt-3 text-caption text-text-3" aria-live="polite">
              Write the router instructions to continue.
            </p>
          )}
          <ChoiceCards<Strictness>
            label="How sure must it be?"
            options={STRICTNESS_OPTIONS}
            value={input.strictness}
            onChange={(value) => set("strictness", value)}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Fallback message" hint="Optional. Replied when no agent fits the message.">
              <Textarea
                rows={2}
                value={input.fallbackMessage}
                onChange={(e) => set("fallbackMessage", e.target.value)}
                placeholder="Sorry, I can't help with that. A person will contact you."
              />
            </Field>
            <Field label="Fallback agent" htmlFor="graph-wizard-fallback-agent" hint="Optional. An agent that answers instead.">
              <Select
                value={input.fallbackAgentId ?? NO_AGENT}
                onValueChange={(value) => set("fallbackAgentId", value === NO_AGENT ? null : value)}
              >
                <SelectTrigger id="graph-wizard-fallback-agent" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_AGENT}>No agent (message only)</SelectItem>
                  {agents.map((agent) => (
                    <SelectItem key={agent.id} value={agent.id}>
                      {agent.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
        </>
      )}

      {wizard.stepId === "preview" && (
        <>
          <p data-testid="graph-summary" className="rounded-xl bg-brand-tint p-4 text-body text-foreground">
            Every message goes to a router that picks between <strong>{listNames(chosenNames)}</strong>.{" "}
            {input.fallbackMessage.trim() || input.fallbackAgentId
              ? "When no agent fits, the fallback replies."
              : "There is no fallback, so the best match always answers."}
          </p>
          <GraphPreview body={body} agents={agentsById} />
          {problems.length > 0 && (
            <div className="flex gap-2 rounded-md bg-warning-surface p-3 text-warning-text">
              <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <ul aria-label="To fix before creating" className="flex flex-col gap-1 text-body">
                {problems.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      <ErrorAlert error={error} />
    </WizardShell>
  );
}
