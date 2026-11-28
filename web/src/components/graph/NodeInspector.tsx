import { CircleAlert, MousePointerClick, SlidersHorizontal, Trash2 } from "lucide-react";
import type { AdkNodeConfig, AdkNodeKind } from "@/api/types";
import { Field } from "@/components/common/Field";
import { SectionCard } from "@/components/common/SectionCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { KIND_LABEL, type FlowEdge, type FlowNode } from "@/lib/adkGraph";

const NO_AGENT = "__none__";

/** One line per node kind: what it does in a conversation. */
const KIND_EXPLAIN: Record<AdkNodeKind, string> = {
  input: "Every message enters the graph here.",
  router: "Reads each message and picks the option that fits it best.",
  agent: "Answers the message with its model and knowledge base.",
  fallback: "Answers when the router is not sure enough about any option.",
};

type AgentOption = { id: string; name: string; description: string };

interface NodeInspectorProps {
  agents: AgentOption[];
  node?: FlowNode;
  /** True when the selected router is an option of another router (description required). */
  isRouterOption?: boolean;
  edge?: FlowEdge;
  edgeLabels?: { source: string; target: string; fallback: boolean };
  /** Validation problems of the selected node, in plain words. */
  issues?: string[];
  onConfigChange: (nodeId: string, config: AdkNodeConfig) => void;
  onDeleteNode: (nodeId: string) => void;
  onDeleteEdge: (edgeId: string) => void;
}

/** A number input value for an optional ratio: empty clears it. */
function ratio(value: string): number | undefined {
  return value === "" ? undefined : Number(value);
}

function AgentPicker({
  id,
  agents,
  value,
  onChange,
  allowNone = false,
}: {
  id: string;
  agents: AgentOption[];
  value: string | undefined;
  onChange: (agentId: string | undefined) => void;
  allowNone?: boolean;
}) {
  return (
    <Select
      value={value || (allowNone ? NO_AGENT : "")}
      onValueChange={(next) => onChange(next === NO_AGENT ? undefined : next)}
    >
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder={agents.length ? "Pick an agent" : "Create an agent first"} />
      </SelectTrigger>
      <SelectContent>
        {allowNone && <SelectItem value={NO_AGENT}>No agent (message only)</SelectItem>}
        {agents.map((agent) => (
          <SelectItem key={agent.id} value={agent.id}>
            {agent.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ConfigFields({
  node,
  agents,
  isRouterOption,
  onChange,
}: {
  node: FlowNode;
  agents: AgentOption[];
  isRouterOption: boolean;
  onChange: (config: AdkNodeConfig) => void;
}) {
  const config = node.data.config;
  const patch = (next: Partial<AdkNodeConfig>) => onChange({ ...config, ...next });
  const kind = node.type as AdkNodeKind;

  if (kind === "input") {
    return <p className="text-body text-text-3">Connect it to one node, usually a router.</p>;
  }

  if (kind === "router") {
    return (
      <>
        <Field label="Instructions" hint="What it decides between, in plain words, e.g. “Which team should answer this customer?”">
          <Textarea rows={3} value={config.instructions ?? ""} onChange={(e) => patch({ instructions: e.target.value })} />
        </Field>
        <Field
          label="Option description"
          hint={
            isRouterOption
              ? "Required: this router is an option of another router, which reads this text."
              : "Only used when another router routes to this one."
          }
        >
          <Input value={config.description ?? ""} onChange={(e) => patch({ description: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Threshold" hint="0 to 1. If no option is at least this likely, the fallback answers. Higher is stricter.">
            <Input
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={config.threshold ?? ""}
              onChange={(e) => patch({ threshold: ratio(e.target.value) })}
              className="font-mono"
            />
          </Field>
          <Field label="Min confidence" hint="Optional, 0 to 1. Decisions below it are marked as unsure in test results.">
            <Input
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={config.min_confidence ?? ""}
              onChange={(e) => patch({ min_confidence: ratio(e.target.value) })}
              className="font-mono"
            />
          </Field>
        </div>
      </>
    );
  }

  const pickerId = `inspector-agent-${node.id}`;
  const chosen = agents.find((agent) => agent.id === config.agent_id);

  if (kind === "agent") {
    return (
      <>
        <Field label="Agent" htmlFor={pickerId} hint="The router offers this agent using its routing description.">
          <AgentPicker id={pickerId} agents={agents} value={config.agent_id} onChange={(agent_id) => patch({ agent_id })} />
        </Field>
        {chosen && (
          <div className="rounded-md bg-surface-low p-3">
            <span className="label-caps text-text-3">Routing option</span>
            <p className="mt-1 text-body break-words text-foreground">{chosen.description}</p>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <Field label="Message" hint="Replied when the router falls back (needed unless an agent answers).">
        <Textarea rows={3} value={config.message ?? ""} onChange={(e) => patch({ message: e.target.value })} />
      </Field>
      <Field label="Fallback agent" htmlFor={pickerId} hint="Optional: an agent that answers fallen-back queries.">
        <AgentPicker
          id={pickerId}
          agents={agents}
          value={config.agent_id}
          onChange={(agent_id) => patch({ agent_id })}
          allowNone
        />
      </Field>
    </>
  );
}

/** Presentational: edit the selected node's config, or inspect and delete the selected edge. */
export function NodeInspector({
  agents,
  node,
  isRouterOption = false,
  edge,
  edgeLabels,
  issues = [],
  onConfigChange,
  onDeleteNode,
  onDeleteEdge,
}: NodeInspectorProps) {
  if (node) {
    return (
      <SectionCard
        title={
          <span className="flex items-center gap-2">
            {KIND_LABEL[node.type as AdkNodeKind]}
            <span className="font-mono text-code-sm font-normal text-text-3">{node.id}</span>
          </span>
        }
        icon={SlidersHorizontal}
        actions={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Delete node"
            onClick={() => onDeleteNode(node.id)}
            className="hover:bg-error-surface hover:text-error-text"
          >
            <Trash2 />
          </Button>
        }
      >
        <p className="text-body text-muted-foreground">{KIND_EXPLAIN[node.type as AdkNodeKind]}</p>
        {issues.length > 0 && (
          <div className="flex gap-2 rounded-md bg-warning-surface p-3 text-warning-text">
            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <ul aria-label="To fix" className="flex flex-col gap-1 text-body">
              {issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          </div>
        )}
        <ConfigFields
          node={node}
          agents={agents}
          isRouterOption={isRouterOption}
          onChange={(config) => onConfigChange(node.id, config)}
        />
      </SectionCard>
    );
  }

  if (edge) {
    return (
      <SectionCard
        title="Edge"
        icon={SlidersHorizontal}
        actions={
          <Button variant="destructive" size="sm" onClick={() => onDeleteEdge(edge.id)}>
            <Trash2 />
            Delete edge
          </Button>
        }
      >
        <p className="flex flex-wrap items-center gap-2 text-body">
          <span className="font-mono text-code-base font-semibold">{edgeLabels?.source ?? edge.source}</span>
          <span aria-hidden="true" className="text-text-3">
            →
          </span>
          <span className="font-mono text-code-base font-semibold">{edgeLabels?.target ?? edge.target}</span>
          {edgeLabels?.fallback && <Badge variant="warning">fallback edge</Badge>}
        </p>
      </SectionCard>
    );
  }

  return (
    <SectionCard title="Inspector" icon={SlidersHorizontal}>
      <p className="flex items-center gap-2 text-body text-text-3">
        <MousePointerClick aria-hidden="true" className="size-4 shrink-0" />
        Select a node or an edge on the canvas to edit it.
      </p>
    </SectionCard>
  );
}
