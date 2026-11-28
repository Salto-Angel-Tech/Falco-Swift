import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import type { AdkGraph } from "@/api/types";
import { GraphCard } from "./GraphCard";

const graph: AdkGraph = {
  id: "g1",
  name: "Support graph",
  created_at: "2026-11-01T10:00:00Z",
  updated_at: "2026-11-02T10:00:00Z",
  edges: [],
  nodes: [
    { id: "input-1", kind: "input", config: {}, position: { x: 0, y: 0 } },
    { id: "router-1", kind: "router", config: {}, position: { x: 0, y: 0 } },
    { id: "agent-1", kind: "agent", config: { agent_id: "a1" }, position: { x: 0, y: 0 } },
    { id: "agent-2", kind: "agent", config: { agent_id: "a2" }, position: { x: 0, y: 0 } },
    { id: "agent-3", kind: "agent", config: { agent_id: "a1" }, position: { x: 0, y: 0 } },
    { id: "fallback-1", kind: "fallback", config: { agent_id: "gone" }, position: { x: 0, y: 0 } },
  ],
};

function renderCard() {
  return render(
    <MemoryRouter>
      <ul>
        <GraphCard graph={graph} agentNames={{ a1: "Billing", a2: "Shipping" }} />
      </ul>
    </MemoryRouter>,
  );
}

describe("GraphCard", () => {
  it("counts the nodes per kind", () => {
    renderCard();

    expect(screen.getByText("1 router")).toBeInTheDocument();
    expect(screen.getByText("3 agents")).toBeInTheDocument();
    expect(screen.getByText("1 fallback")).toBeInTheDocument();
  });

  it("lists each agent it uses once, by name, falling back to the id", () => {
    renderCard();

    expect(screen.getAllByText("Billing")).toHaveLength(1);
    expect(screen.getByText("Shipping")).toBeInTheDocument();
    expect(screen.getByText("gone")).toBeInTheDocument();
  });

  it("links the whole card to the graph editor", () => {
    renderCard();

    expect(screen.getByRole("link", { name: /support graph/i })).toHaveAttribute("href", "/graphs/g1");
  });
});
