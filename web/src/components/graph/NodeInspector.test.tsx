import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { FlowNode } from "@/lib/adkGraph";
import { NodeInspector } from "./NodeInspector";

const agents = [{ id: "a1", name: "Billing", description: "Billing and refunds" }];

const router: FlowNode = {
  id: "router-1",
  type: "router",
  position: { x: 0, y: 0 },
  data: { config: { instructions: "Pick", threshold: 0.2 } },
};

function renderInspector(props: Partial<Parameters<typeof NodeInspector>[0]> = {}) {
  const handlers = { onConfigChange: vi.fn(), onDeleteNode: vi.fn(), onDeleteEdge: vi.fn() };
  render(<NodeInspector agents={agents} node={router} isRouterOption={false} {...handlers} {...props} />);
  return handlers;
}

describe("NodeInspector", () => {
  it("asks to select something when nothing is selected", () => {
    renderInspector({ node: undefined });
    expect(screen.getByText(/Select a node or an edge/)).toBeInTheDocument();
  });

  it("edits router config, keeping the other fields", () => {
    const { onConfigChange } = renderInspector();
    fireEvent.change(screen.getByLabelText("Instructions"), { target: { value: "Pick a team" } });
    expect(onConfigChange).toHaveBeenLastCalledWith("router-1", { instructions: "Pick a team", threshold: 0.2 });
    fireEvent.change(screen.getByLabelText("Threshold"), { target: { value: "0.5" } });
    expect(onConfigChange).toHaveBeenLastCalledWith("router-1", { instructions: "Pick", threshold: 0.5 });
    fireEvent.change(screen.getByLabelText("Min confidence"), { target: { value: "0.4" } });
    expect(onConfigChange).toHaveBeenLastCalledWith("router-1", { instructions: "Pick", threshold: 0.2, min_confidence: 0.4 });
  });

  it("marks the router description required when the router is an option", () => {
    renderInspector({ isRouterOption: true });
    expect(screen.getByLabelText("Option description")).toHaveAccessibleDescription(/Required/);
  });

  it("shows the chosen agent's routing description", () => {
    renderInspector({
      node: { id: "agent-1", type: "agent", position: { x: 0, y: 0 }, data: { config: { agent_id: "a1" } } },
    });
    expect(screen.getByText("Billing and refunds")).toBeInTheDocument();
  });

  it("explains what each kind of node does", () => {
    renderInspector();
    expect(screen.getByText(/reads each message and picks the option/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Threshold")).toHaveAccessibleDescription(/fallback answers/i);
  });

  it("lists the problems of the selected node in plain words", () => {
    renderInspector({ issues: ["This router needs instructions."] });
    expect(screen.getByRole("list", { name: /to fix/i })).toHaveTextContent("This router needs instructions.");
  });

  it("deletes the selected node or edge", async () => {
    const { onDeleteNode } = renderInspector();
    await userEvent.click(screen.getByRole("button", { name: "Delete node" }));
    expect(onDeleteNode).toHaveBeenCalledWith("router-1");
  });

  it("describes and deletes a selected fallback edge", async () => {
    const onDeleteEdge = vi.fn();
    render(
      <NodeInspector
        agents={agents}
        edge={{ id: "router-1->fallback-1", source: "router-1", target: "fallback-1" }}
        edgeLabels={{ source: "router-1", target: "Fallback", fallback: true }}
        onConfigChange={vi.fn()}
        onDeleteNode={vi.fn()}
        onDeleteEdge={onDeleteEdge}
      />,
    );
    expect(screen.getByText("fallback edge")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Delete edge" }));
    expect(onDeleteEdge).toHaveBeenCalledWith("router-1->fallback-1");
  });
});
