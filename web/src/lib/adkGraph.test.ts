import { describe, expect, it } from "vitest";
import type { AdkGraphBody, AdkRoute } from "@/api/types";
import {
  STRICTNESS,
  buildGraphFromWizard,
  canConnect,
  defaultConfig,
  fromFlow,
  graphWizardStepValid,
  nodeIssues,
  validationSummary,
  isFallbackEdge,
  isRouterOption,
  nextNodeId,
  nodeLabel,
  precheckGraph,
  routeHighlight,
  toFlow,
  type AgentsById,
  type GraphWizardInput,
} from "./adkGraph";

const agents = {
  a1: { name: "Billing", description: "Billing and refunds" },
  a2: { name: "Tech", description: "Technical support" },
};

function graph(): AdkGraphBody {
  return {
    name: "main",
    nodes: [
      { id: "input-1", kind: "input", config: {}, position: { x: 0, y: 0 } },
      { id: "router-1", kind: "router", config: { instructions: "Pick a team", threshold: 0.3 }, position: { x: 200, y: 0 } },
      { id: "agent-1", kind: "agent", config: { agent_id: "a1" }, position: { x: 400, y: -80 } },
      { id: "agent-2", kind: "agent", config: { agent_id: "a2" }, position: { x: 400, y: 80 } },
      { id: "fallback-1", kind: "fallback", config: { message: "Sorry" }, position: { x: 400, y: 200 } },
    ],
    edges: [
      { id: "e1", source: "input-1", target: "router-1" },
      { source: "router-1", target: "agent-1" },
      { source: "router-1", target: "agent-2" },
      { source: "router-1", target: "fallback-1" },
    ],
  };
}

describe("toFlow / fromFlow", () => {
  it("maps API nodes to typed React Flow nodes and gives edges stable ids", () => {
    const flow = toFlow(graph());
    expect(flow.nodes[1]).toEqual({
      id: "router-1",
      type: "router",
      position: { x: 200, y: 0 },
      data: { config: { instructions: "Pick a team", threshold: 0.3 } },
    });
    expect(flow.edges.map((edge) => edge.id)).toEqual([
      "e1",
      "router-1->agent-1",
      "router-1->agent-2",
      "router-1->fallback-1",
    ]);
  });

  it("round-trips back to an API body, rounding positions and dropping empty optional fields", () => {
    const flow = toFlow(graph());
    flow.nodes[0].position = { x: 10.6, y: -3.2 };
    flow.nodes[1].data = { config: { instructions: "Pick", threshold: 0, description: "", min_confidence: undefined } };
    flow.nodes[4].data = { config: { message: "Sorry", agent_id: "" } };
    const body = fromFlow("main", flow.nodes, flow.edges);
    expect(body.nodes[0].position).toEqual({ x: 11, y: -3 });
    expect(body.nodes[1].config).toEqual({ instructions: "Pick", threshold: 0 });
    expect(body.nodes[4].config).toEqual({ message: "Sorry" });
    expect(body.edges[1]).toEqual({ id: "router-1->agent-1", source: "router-1", target: "agent-1" });
  });
});

describe("node ids and defaults", () => {
  it("generates the next free id per kind", () => {
    expect(nextNodeId("router", ["router-1", "router-3", "agent-2"])).toBe("router-4");
    expect(nextNodeId("agent", [])).toBe("agent-1");
  });

  it("gives each kind a starting config", () => {
    expect(defaultConfig("router")).toEqual({ instructions: "", threshold: 0 });
    expect(defaultConfig("agent")).toEqual({ agent_id: "" });
    expect(defaultConfig("fallback")).toEqual({ message: "" });
    expect(defaultConfig("input")).toEqual({});
  });
});

describe("edge helpers", () => {
  const flow = toFlow(graph());

  it("treats an edge into a fallback node as the fallback edge", () => {
    expect(isFallbackEdge(flow.edges[3], flow.nodes)).toBe(true);
    expect(isFallbackEdge(flow.edges[1], flow.nodes)).toBe(false);
  });

  it("knows when a router is an option of another router", () => {
    const nested = toFlow({
      ...graph(),
      nodes: [...graph().nodes, { id: "router-2", kind: "router", config: { instructions: "x" }, position: { x: 0, y: 0 } }],
      edges: [...graph().edges, { source: "router-1", target: "router-2" }],
    });
    expect(isRouterOption("router-2", nested.nodes, nested.edges)).toBe(true);
    expect(isRouterOption("router-1", nested.nodes, nested.edges)).toBe(false);
  });

  it("rejects connections that break the graph rules", () => {
    const { nodes, edges } = flow;
    expect(canConnect({ source: "agent-1", target: "router-1" }, nodes, edges)).toMatch(/no outgoing/);
    expect(canConnect({ source: "router-1", target: "input-1" }, nodes, edges)).toMatch(/input/i);
    expect(canConnect({ source: "router-1", target: "router-1" }, nodes, edges)).toMatch(/itself/);
    expect(canConnect({ source: "router-1", target: "agent-1" }, nodes, edges)).toMatch(/already/);
    expect(canConnect({ source: "input-1", target: "agent-2" }, nodes, edges)).toMatch(/one outgoing/);
    expect(canConnect({ source: "router-1", target: "fallback-2" }, nodes, edges)).toMatch(/not found/);
  });

  it("rejects a second fallback edge and accepts a valid connection", () => {
    const withSecond = toFlow({
      ...graph(),
      nodes: [...graph().nodes, { id: "fallback-2", kind: "fallback", config: { message: "x" }, position: { x: 0, y: 0 } }],
    });
    expect(canConnect({ source: "router-1", target: "fallback-2" }, withSecond.nodes, withSecond.edges)).toMatch(
      /fallback/,
    );
    const fresh = toFlow({ ...graph(), edges: [] });
    expect(canConnect({ source: "input-1", target: "router-1" }, fresh.nodes, fresh.edges)).toBeNull();
  });
});

describe("precheckGraph", () => {
  it("accepts a valid graph", () => {
    expect(precheckGraph(graph(), { agents })).toEqual([]);
  });

  it("requires exactly one input with exactly one outgoing edge", () => {
    const noInput = { ...graph(), nodes: graph().nodes.slice(1), edges: graph().edges.slice(1) };
    expect(precheckGraph(noInput)).toContain("The graph needs exactly one input node.");
    const dangling = { ...graph(), edges: graph().edges.slice(1) };
    expect(precheckGraph(dangling)).toContain("The input node must have exactly one outgoing edge.");
  });

  it("checks per-kind config", () => {
    const body = graph();
    body.nodes[1].config = { instructions: " ", threshold: 2 };
    body.nodes[2].config = {};
    body.nodes[4].config = { message: "" };
    const errors = precheckGraph(body);
    expect(errors).toContain("Router router-1 needs instructions.");
    expect(errors).toContain("Router router-1: threshold must be between 0 and 1.");
    expect(errors).toContain("Agent node agent-1 has no agent selected.");
    expect(errors).toContain("Fallback fallback-1 needs a message or an agent.");
  });

  it("flags routers without options, extra fallback edges and outgoing edges from leaves", () => {
    const body = graph();
    body.nodes.push({ id: "fallback-2", kind: "fallback", config: { message: "x" }, position: { x: 0, y: 0 } });
    body.edges = [
      { source: "input-1", target: "router-1" },
      { source: "router-1", target: "fallback-1" },
      { source: "router-1", target: "fallback-2" },
      { source: "agent-1", target: "agent-2" },
    ];
    const errors = precheckGraph(body);
    expect(errors).toContain("Router router-1 needs at least one option (an agent or router).");
    expect(errors).toContain("Router router-1 can have at most one fallback edge.");
    expect(errors).toContain("Agent node agent-1 cannot have outgoing edges.");
  });

  it("limits router options and requires unique, present option descriptions", () => {
    const body = graph();
    body.nodes[3].config = { agent_id: "a1" };
    body.nodes.push({ id: "router-2", kind: "router", config: { instructions: "x" }, position: { x: 0, y: 0 } });
    body.nodes.push({ id: "agent-3", kind: "agent", config: { agent_id: "a2" }, position: { x: 0, y: 0 } });
    body.edges.push({ source: "router-1", target: "router-2" }, { source: "router-2", target: "agent-3" });
    const errors = precheckGraph(body, { agents, maxOptions: 2 });
    expect(errors).toContain("Router router-1 has 3 options; the limit is 2.");
    expect(errors).toContain("Router router-2 is an option of another router and needs a description.");
    expect(errors).toContain('Router router-1 has duplicate option descriptions: "Billing and refunds".');
  });

  it("detects cycles", () => {
    const body = graph();
    body.nodes.push({ id: "router-2", kind: "router", config: { instructions: "x", description: "more" }, position: { x: 0, y: 0 } });
    body.edges.push({ source: "router-1", target: "router-2" }, { source: "router-2", target: "router-1" });
    expect(precheckGraph(body)).toContain("The graph has a cycle.");
  });
});

describe("routeHighlight / nodeLabel", () => {
  it("highlights the chosen path from the input to the final node", () => {
    const flow = toFlow(graph());
    const route: AdkRoute = {
      decisions: [
        {
          router_node_id: "router-1",
          chosen_node_id: "agent-2",
          chosen_option: "Technical support",
          distribution: { "agent-1": 0.2, "agent-2": 0.8 },
          confidence: 0.6,
          top_probability: 0.8,
          fell_back: false,
          low_confidence: false,
        },
      ],
      node_id: "agent-2",
      kind: "agent",
      agent_id: "a2",
      fell_back: false,
    };
    const highlight = routeHighlight(route, flow.nodes, flow.edges);
    expect([...highlight.nodes].sort()).toEqual(["agent-2", "input-1", "router-1"]);
    expect([...highlight.edges].sort()).toEqual(["e1", "router-1->agent-2"]);
  });

  it("labels nodes with agent names, router descriptions or their kind", () => {
    const flow = toFlow(graph());
    expect(nodeLabel(flow.nodes[2], agents)).toBe("Billing");
    expect(nodeLabel(flow.nodes[1], agents)).toBe("router-1");
    expect(nodeLabel({ ...flow.nodes[1], data: { config: { description: "Sales" } } }, agents)).toBe("Sales");
    expect(nodeLabel(flow.nodes[4], agents)).toBe("Fallback");
    expect(nodeLabel(undefined, agents, "ghost")).toBe("ghost");
  });
});

describe("buildGraphFromWizard", () => {
  const agents: AgentsById = {
    a1: { name: "billing", description: "Billing and refunds" },
    a2: { name: "tech", description: "Technical problems" },
  };
  const input: GraphWizardInput = {
    name: "support",
    instructions: "Route customer messages to the right team.",
    agentIds: ["a1", "a2"],
    strictness: "balanced",
    fallbackMessage: "Sorry, I cannot help with that.",
    fallbackAgentId: null,
  };

  it("wires input → router → one agent per choice and a fallback", () => {
    const graph = buildGraphFromWizard(input);
    expect(graph.name).toBe("support");
    expect(graph.nodes.map((n) => [n.id, n.kind])).toEqual([
      ["input-1", "input"],
      ["router-1", "router"],
      ["agent-1", "agent"],
      ["agent-2", "agent"],
      ["fallback-1", "fallback"],
    ]);
    expect(graph.edges.map((e) => `${e.source}->${e.target}`)).toEqual([
      "input-1->router-1",
      "router-1->agent-1",
      "router-1->agent-2",
      "router-1->fallback-1",
    ]);
    expect(graph.nodes[2].config).toEqual({ agent_id: "a1" });
    expect(graph.nodes[4].config).toEqual({ message: "Sorry, I cannot help with that." });
  });

  it("maps strictness to the router threshold and minimum confidence", () => {
    const router = (s: GraphWizardInput["strictness"]) =>
      buildGraphFromWizard({ ...input, strictness: s }).nodes.find((n) => n.kind === "router")!.config;
    expect(router("relaxed")).toMatchObject({ instructions: input.instructions, ...STRICTNESS.relaxed });
    expect(router("balanced")).toMatchObject(STRICTNESS.balanced);
    expect(STRICTNESS.relaxed.threshold).toBeLessThan(STRICTNESS.balanced.threshold);
    expect(STRICTNESS.balanced.threshold).toBeLessThan(STRICTNESS.strict.threshold);
  });

  it("passes the client-side checks", () => {
    expect(precheckGraph(buildGraphFromWizard(input), { agents })).toEqual([]);
    const withAgent = buildGraphFromWizard({ ...input, fallbackMessage: "", fallbackAgentId: "a2" });
    expect(precheckGraph(withAgent, { agents })).toEqual([]);
  });

  it("leaves the fallback out when it has neither message nor agent", () => {
    const graph = buildGraphFromWizard({ ...input, fallbackMessage: "  " });
    expect(graph.nodes.some((n) => n.kind === "fallback")).toBe(false);
    expect(precheckGraph(graph, { agents })).toEqual([]);
  });

  it("lays the agents out without overlapping", () => {
    const graph = buildGraphFromWizard(input);
    const ys = graph.nodes.filter((n) => n.kind !== "input" && n.kind !== "router").map((n) => n.position.y);
    expect(new Set(ys).size).toBe(ys.length);
  });
});

describe("graphWizardStepValid", () => {
  const base: GraphWizardInput = {
    name: "support",
    instructions: "Route messages.",
    agentIds: ["a1"],
    strictness: "balanced",
    fallbackMessage: "",
    fallbackAgentId: null,
  };

  it("needs a name, at least one agent and router instructions", () => {
    expect(graphWizardStepValid("goal", base)).toBe(true);
    expect(graphWizardStepValid("goal", { ...base, name: " " })).toBe(false);
    expect(graphWizardStepValid("agents", { ...base, agentIds: [] })).toBe(false);
    expect(graphWizardStepValid("routing", { ...base, instructions: "" })).toBe(false);
    expect(graphWizardStepValid("routing", base)).toBe(true);
    expect(graphWizardStepValid("preview", base)).toBe(true);
  });

  it("respects the router option limit", () => {
    expect(graphWizardStepValid("agents", { ...base, agentIds: ["a", "b", "c"] }, 2)).toBe(false);
  });
});

describe("nodeIssues", () => {
  it("keeps the problems of one node, worded for that node", () => {
    const errors = [
      "Router router-1 needs instructions.",
      "Router router-1: threshold must be between 0 and 1.",
      "Agent node agent-1 has no agent selected.",
      "Router router-10 needs instructions.",
      "The graph has a cycle.",
    ];
    expect(nodeIssues(errors, "router-1")).toEqual([
      "This router needs instructions.",
      "This router: threshold must be between 0 and 1.",
    ]);
    expect(nodeIssues(errors, "agent-1")).toEqual(["This agent node has no agent selected."]);
    expect(nodeIssues(errors, "fallback-1")).toEqual([]);
  });
});

describe("validationSummary", () => {
  const warning = "Router router-1 asks a question the active model was not trained on.";

  it("is valid with warnings when the server only warns", () => {
    expect(validationSummary([], { valid: true, errors: [], warnings: [warning] })).toEqual({
      errors: [],
      warnings: [warning],
      valid: true,
    });
  });

  it("puts local errors first and hides the server answer, which is stale", () => {
    const summary = validationSummary(["Router router-1 needs instructions."], {
      valid: true,
      errors: [],
      warnings: [warning],
    });
    expect(summary).toEqual({ errors: ["Router router-1 needs instructions."], warnings: [], valid: false });
  });

  it("handles a server that sends no warnings yet, or no answer at all", () => {
    expect(validationSummary([], { valid: false, errors: ["bad"] })).toEqual({
      errors: ["bad"],
      warnings: [],
      valid: false,
    });
    expect(validationSummary([], undefined)).toEqual({ errors: [], warnings: [], valid: false });
  });

  it("words a router warning for that router's inspector", () => {
    expect(nodeIssues([warning], "router-1")).toEqual([
      "This router asks a question the active model was not trained on.",
    ]);
  });
});
