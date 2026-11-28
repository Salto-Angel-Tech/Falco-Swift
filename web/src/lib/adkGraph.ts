import type { Edge, Node } from "@xyflow/react";
import type {
  AdkGraphBody,
  AdkGraphEdge,
  AdkGraphNode,
  AdkNodeConfig,
  AdkNodeKind,
  AdkRoute,
  AdkValidation,
} from "@/api/types";

/** Data carried by every canvas node: the API config of its kind. */
export type AdkNodeData = { config: AdkNodeConfig };
export type FlowNode = Node<AdkNodeData, AdkNodeKind>;
export type FlowEdge = Edge;

/** Minimal agent info the graph helpers need (name for labels, description as option text). */
export type AgentInfo = { name: string; description: string };
export type AgentsById = Record<string, AgentInfo>;

/** Mirrors the backend default for `max_router_options`. */
export const DEFAULT_MAX_ROUTER_OPTIONS = 20;

export const KIND_LABEL: Record<AdkNodeKind, string> = {
  input: "Input",
  router: "Router",
  agent: "Agent",
  fallback: "Fallback",
};

export function edgeId(source: string, target: string): string {
  return `${source}->${target}`;
}

export function toFlow(graph: Pick<AdkGraphBody, "nodes" | "edges">): {
  nodes: FlowNode[];
  edges: FlowEdge[];
} {
  return {
    nodes: graph.nodes.map((node) => ({
      id: node.id,
      type: node.kind,
      position: { x: node.position.x, y: node.position.y },
      data: { config: { ...node.config } },
    })),
    edges: graph.edges.map((edge) => ({
      id: edge.id || edgeId(edge.source, edge.target),
      source: edge.source,
      target: edge.target,
    })),
  };
}

/** Drop empty optional values so the backend sees only what the user set. */
function cleanConfig(kind: AdkNodeKind, config: AdkNodeConfig): AdkNodeConfig {
  const clean: AdkNodeConfig = {};
  for (const [key, value] of Object.entries(config) as [keyof AdkNodeConfig, unknown][]) {
    if (value === undefined || value === null) continue;
    // Router instructions stay even when empty so validation can name the problem.
    if (value === "" && !(kind === "router" && key === "instructions")) continue;
    (clean as Record<string, unknown>)[key] = value;
  }
  return clean;
}

export function fromFlow(name: string, nodes: FlowNode[], edges: FlowEdge[]): AdkGraphBody {
  return {
    name,
    nodes: nodes.map(
      (node): AdkGraphNode => ({
        id: node.id,
        kind: node.type as AdkNodeKind,
        config: cleanConfig(node.type as AdkNodeKind, node.data.config),
        position: { x: Math.round(node.position.x), y: Math.round(node.position.y) },
      }),
    ),
    edges: edges.map((edge): AdkGraphEdge => ({ id: edge.id, source: edge.source, target: edge.target })),
  };
}

export function nextNodeId(kind: AdkNodeKind, existing: string[]): string {
  const pattern = new RegExp(`^${kind}-(\\d+)$`);
  const highest = existing.reduce((max, id) => {
    const match = pattern.exec(id);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  return `${kind}-${highest + 1}`;
}

export function defaultConfig(kind: AdkNodeKind): AdkNodeConfig {
  switch (kind) {
    case "router":
      return { instructions: "", threshold: 0 };
    case "agent":
      return { agent_id: "" };
    case "fallback":
      return { message: "" };
    default:
      return {};
  }
}

export function newNode(kind: AdkNodeKind, existing: FlowNode[], position: { x: number; y: number }): FlowNode {
  return {
    id: nextNodeId(
      kind,
      existing.map((node) => node.id),
    ),
    type: kind,
    position,
    data: { config: defaultConfig(kind) },
  };
}

type KindLookup = Pick<FlowNode, "id" | "type">[];

function kindOf(nodes: KindLookup, id: string): AdkNodeKind | undefined {
  return nodes.find((node) => node.id === id)?.type as AdkNodeKind | undefined;
}

/** An edge whose target is a fallback node is its router's fallback edge. */
export function isFallbackEdge(edge: Pick<FlowEdge, "target">, nodes: KindLookup): boolean {
  return kindOf(nodes, edge.target) === "fallback";
}

/** A router reached from another router: it needs a description (its option text). */
export function isRouterOption(nodeId: string, nodes: KindLookup, edges: Pick<FlowEdge, "source" | "target">[]): boolean {
  if (kindOf(nodes, nodeId) !== "router") return false;
  return edges.some((edge) => edge.target === nodeId && kindOf(nodes, edge.source) === "router");
}

/** Why a new edge would break the graph rules, or null when it is allowed. */
export function canConnect(
  connection: { source: string | null; target: string | null },
  nodes: KindLookup,
  edges: Pick<FlowEdge, "source" | "target">[],
): string | null {
  const { source, target } = connection;
  if (!source || !target) return "Pick a source and a target.";
  const sourceKind = kindOf(nodes, source);
  const targetKind = kindOf(nodes, target);
  if (!sourceKind || !targetKind) return "Node not found.";
  if (source === target) return "A node cannot connect to itself.";
  if (sourceKind === "agent" || sourceKind === "fallback") {
    return `${KIND_LABEL[sourceKind]} nodes have no outgoing edges.`;
  }
  if (targetKind === "input") return "Nothing can connect into the input node.";
  if (edges.some((edge) => edge.source === source && edge.target === target)) {
    return "These nodes are already connected.";
  }
  const outgoing = edges.filter((edge) => edge.source === source);
  if (sourceKind === "input" && outgoing.length > 0) return "The input node has only one outgoing edge.";
  if (
    sourceKind === "router" &&
    targetKind === "fallback" &&
    outgoing.some((edge) => kindOf(nodes, edge.target) === "fallback")
  ) {
    return "A router has at most one fallback edge.";
  }
  return null;
}

function inUnitRange(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function hasCycle(nodes: AdkGraphNode[], edges: AdkGraphEdge[]): boolean {
  const next = new Map<string, string[]>();
  for (const edge of edges) next.set(edge.source, [...(next.get(edge.source) ?? []), edge.target]);
  const state = new Map<string, "visiting" | "done">();
  const visit = (id: string): boolean => {
    if (state.get(id) === "visiting") return true;
    if (state.get(id) === "done") return false;
    state.set(id, "visiting");
    const found = (next.get(id) ?? []).some(visit);
    state.set(id, "done");
    return found;
  };
  return nodes.some((node) => visit(node.id));
}

/**
 * Client-side mirror of the backend graph rules, for instant feedback while editing.
 * The server's POST /adk/graphs/validate stays the source of truth.
 */
export function precheckGraph(
  graph: Pick<AdkGraphBody, "nodes" | "edges">,
  options: { agents?: AgentsById; maxOptions?: number } = {},
): string[] {
  const { agents, maxOptions = DEFAULT_MAX_ROUTER_OPTIONS } = options;
  const errors: string[] = [];
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const outgoing = (id: string) => graph.edges.filter((edge) => edge.source === id);

  for (const edge of graph.edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target)) {
      errors.push(`Edge ${edge.source} → ${edge.target} points to a missing node.`);
    }
  }

  const inputs = graph.nodes.filter((node) => node.kind === "input");
  if (inputs.length !== 1) {
    errors.push("The graph needs exactly one input node.");
  } else if (outgoing(inputs[0].id).length !== 1) {
    errors.push("The input node must have exactly one outgoing edge.");
  }

  for (const node of graph.nodes) {
    const { config } = node;
    if (node.kind === "agent" || node.kind === "fallback") {
      if (outgoing(node.id).length > 0) {
        errors.push(`${KIND_LABEL[node.kind]} node ${node.id} cannot have outgoing edges.`);
      }
    }
    if (node.kind === "agent" && !config.agent_id) {
      errors.push(`Agent node ${node.id} has no agent selected.`);
    }
    if (node.kind === "fallback" && !config.message?.trim() && !config.agent_id) {
      errors.push(`Fallback ${node.id} needs a message or an agent.`);
    }
    if (node.kind !== "router") continue;

    if (!config.instructions?.trim()) errors.push(`Router ${node.id} needs instructions.`);
    if (config.threshold !== undefined && !inUnitRange(config.threshold)) {
      errors.push(`Router ${node.id}: threshold must be between 0 and 1.`);
    }
    if (config.min_confidence !== undefined && !inUnitRange(config.min_confidence)) {
      errors.push(`Router ${node.id}: min confidence must be between 0 and 1.`);
    }

    const targets = outgoing(node.id)
      .map((edge) => byId.get(edge.target))
      .filter((target): target is AdkGraphNode => !!target);
    const fallbacks = targets.filter((target) => target.kind === "fallback");
    const choices = targets.filter((target) => target.kind !== "fallback");
    if (choices.length === 0) errors.push(`Router ${node.id} needs at least one option (an agent or router).`);
    if (choices.length > maxOptions) {
      errors.push(`Router ${node.id} has ${choices.length} options; the limit is ${maxOptions}.`);
    }
    if (fallbacks.length > 1) errors.push(`Router ${node.id} can have at most one fallback edge.`);

    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const choice of choices) {
      let description: string | undefined;
      if (choice.kind === "router") {
        description = choice.config.description?.trim();
        if (!description) {
          errors.push(`Router ${choice.id} is an option of another router and needs a description.`);
        }
      } else if (choice.kind === "agent" && choice.config.agent_id) {
        description = agents?.[choice.config.agent_id]?.description.trim();
      }
      if (!description) continue;
      if (seen.has(description)) duplicates.add(description);
      seen.add(description);
    }
    if (duplicates.size > 0) {
      const list = [...duplicates].map((text) => `"${text}"`).join(", ");
      errors.push(`Router ${node.id} has duplicate option descriptions: ${list}.`);
    }
  }

  if (hasCycle(graph.nodes, graph.edges)) errors.push("The graph has a cycle.");
  return [...new Set(errors)];
}

/** Nodes and edges on the path a routed query took, for highlighting on the canvas. */
export function routeHighlight(
  route: AdkRoute,
  nodes: KindLookup,
  edges: FlowEdge[],
): { nodes: Set<string>; edges: Set<string> } {
  const chosenBy = new Map(route.decisions.map((decision) => [decision.router_node_id, decision.chosen_node_id]));
  const onPath = new Set<string>([route.node_id, ...chosenBy.keys(), ...chosenBy.values()]);
  const input = nodes.find((node) => node.type === "input");
  if (input) onPath.add(input.id);
  const pathEdges = new Set<string>();
  for (const edge of edges) {
    if (!onPath.has(edge.source) || !onPath.has(edge.target)) continue;
    const chosen = chosenBy.get(edge.source);
    if (chosen === undefined ? edge.source === input?.id : chosen === edge.target) pathEdges.add(edge.id);
  }
  return { nodes: onPath, edges: pathEdges };
}

/** A human label for a node: the agent name, the router's option text, or its kind. */
export function nodeLabel(
  node: Pick<FlowNode, "id" | "type" | "data"> | undefined,
  agents: AgentsById,
  fallbackId = "",
): string {
  if (!node) return fallbackId;
  const { config } = node.data;
  switch (node.type) {
    case "agent":
      return (config.agent_id && agents[config.agent_id]?.name) || node.id;
    case "router":
      return config.description?.trim() || node.id;
    case "fallback":
      return "Fallback";
    default:
      return "Input";
  }
}

// ---------- the graph setup wizard ----------

export type Strictness = "relaxed" | "balanced" | "strict";

/**
 * How picky the router is. Threshold: below this top probability the fallback answers.
 * Min confidence: below this the decision is flagged as low confidence.
 */
export const STRICTNESS: Record<Strictness, { threshold: number; min_confidence: number }> = {
  relaxed: { threshold: 0, min_confidence: 0.3 },
  balanced: { threshold: 0.3, min_confidence: 0.5 },
  strict: { threshold: 0.6, min_confidence: 0.75 },
};

export interface GraphWizardInput {
  name: string;
  /** What the router decides between; read by the router model. */
  instructions: string;
  /** Agents the router chooses from, in order. */
  agentIds: string[];
  strictness: Strictness;
  /** Canned reply when no agent fits; empty for none. */
  fallbackMessage: string;
  /** Agent that answers when no other fits, instead of (or with) the message. */
  fallbackAgentId: string | null;
}

export type GraphWizardStepId = "goal" | "agents" | "routing" | "preview";

/** Whether a graph wizard step has what it needs to move on. */
export function graphWizardStepValid(
  step: GraphWizardStepId,
  input: GraphWizardInput,
  maxOptions = DEFAULT_MAX_ROUTER_OPTIONS,
): boolean {
  switch (step) {
    case "goal":
      return input.name.trim().length > 0;
    case "agents":
      return input.agentIds.length > 0 && input.agentIds.length <= maxOptions;
    case "routing":
      return input.instructions.trim().length > 0;
    case "preview":
      return true;
  }
}

const COLUMN = 300;
const ROW = 130;

/**
 * The graph the setup wizard describes: input → router → one agent node per chosen agent,
 * plus a fallback edge when a fallback message or agent is set. Laid out left to right.
 */
export function buildGraphFromWizard(input: GraphWizardInput): AdkGraphBody {
  const message = input.fallbackMessage.trim();
  const fallback = message || input.fallbackAgentId;
  const rows = input.agentIds.length + (fallback ? 1 : 0);
  const middle = ((Math.max(rows, 1) - 1) * ROW) / 2;

  const agentNodes: AdkGraphNode[] = input.agentIds.map((agentId, i) => ({
    id: `agent-${i + 1}`,
    kind: "agent",
    config: { agent_id: agentId },
    position: { x: COLUMN * 2, y: i * ROW },
  }));
  const fallbackNode: AdkGraphNode | null = fallback
    ? {
        id: "fallback-1",
        kind: "fallback",
        config: {
          ...(message ? { message } : {}),
          ...(input.fallbackAgentId ? { agent_id: input.fallbackAgentId } : {}),
        },
        position: { x: COLUMN * 2, y: input.agentIds.length * ROW },
      }
    : null;

  const nodes: AdkGraphNode[] = [
    { id: "input-1", kind: "input", config: {}, position: { x: 0, y: middle } },
    {
      id: "router-1",
      kind: "router",
      config: { instructions: input.instructions.trim(), ...STRICTNESS[input.strictness] },
      position: { x: COLUMN, y: middle },
    },
    ...agentNodes,
    ...(fallbackNode ? [fallbackNode] : []),
  ];
  const targets = nodes.slice(2).map((node) => node.id);
  const pairs: [string, string][] = [["input-1", "router-1"], ...targets.map((t): [string, string] => ["router-1", t])];
  return {
    name: input.name.trim(),
    nodes,
    edges: pairs.map(([source, target]) => ({ id: edgeId(source, target), source, target })),
  };
}

export interface ValidationSummary {
  /** Blocking problems: the graph cannot be saved while there is one. */
  errors: string[];
  /** Non-blocking problems, e.g. a router the active model was not trained on. */
  warnings: string[];
  valid: boolean;
}

/**
 * What the editor shows: local precheck errors win, because the last server answer is
 * stale while they exist; otherwise the server's errors and warnings.
 */
export function validationSummary(
  precheck: string[],
  server: AdkValidation | null | undefined,
): ValidationSummary {
  if (precheck.length > 0) return { errors: precheck, warnings: [], valid: false };
  return {
    errors: server?.errors ?? [],
    warnings: server?.warnings ?? [],
    valid: server?.valid === true,
  };
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The validation problems that name one node, reworded for its inspector:
 * "Router router-1 needs instructions." becomes "This router needs instructions."
 */
export function nodeIssues(errors: string[], nodeId: string): string[] {
  const id = escapeRegExp(nodeId);
  const mentions = new RegExp(`(^|\\s)${id}(?=[\\s:.,]|$)`);
  const subject = new RegExp(`^(Router|Agent node|Fallback|Input node|Agent|Router node) ${id}(?=[\\s:.,]|$)`);
  const issues = errors
    .filter((error) => mentions.test(error))
    .map((error) => error.replace(subject, (_match, kind: string) => `This ${kind.toLowerCase()}`));
  return [...new Set(issues)];
}
