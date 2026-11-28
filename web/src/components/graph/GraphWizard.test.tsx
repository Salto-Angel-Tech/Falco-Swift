import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { AdkAgent, AdkGraphBody } from "@/api/types";
import { STRICTNESS } from "@/lib/adkGraph";
import { GraphWizard } from "./GraphWizard";

// React Flow needs a real layout engine; the preview is checked through its summary.
vi.mock("./GraphPreview", () => ({
  GraphPreview: ({ body }: { body: AdkGraphBody }) => <div data-testid="graph-preview">{body.nodes.length} nodes</div>,
}));

const agent = (id: string, name: string, description: string): AdkAgent => ({
  id,
  name,
  description,
  provider: "openai",
  model: "gpt-x",
  system_prompt: "",
  base_url: null,
  api_key_env: null,
  embedding_provider: "local",
  embedding_model: null,
  top_k: 4,
  has_api_key: false,
  created_at: "",
  updated_at: "",
});

const AGENTS = [agent("a1", "billing", "Billing and refunds"), agent("a2", "tech", "Technical problems")];

function renderWizard(agents = AGENTS, onCreate = vi.fn()) {
  render(
    <MemoryRouter>
      <GraphWizard agents={agents} maxOptions={20} onCreate={onCreate} />
    </MemoryRouter>,
  );
  return onCreate;
}

const next = () => userEvent.click(screen.getByRole("button", { name: /next/i }));

describe("GraphWizard", { timeout: 15_000 }, () => {
  it("needs a name before moving on", async () => {
    renderWizard();
    expect(screen.getByRole("button", { name: /next/i })).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Graph name"), "support");
    expect(screen.getByRole("button", { name: /next/i })).toBeEnabled();
  });

  it("points to creating an agent when there are none", async () => {
    renderWizard([]);
    await userEvent.type(screen.getByLabelText("Graph name"), "support");
    await next();
    expect(screen.getByRole("link", { name: /create an agent/i })).toHaveAttribute("href", "/agents/new");
    expect(screen.getByRole("button", { name: /next/i })).toBeDisabled();
  });

  it("explains why it cannot continue without router instructions", async () => {
    renderWizard();
    await userEvent.type(screen.getByLabelText("Graph name"), "support");
    await next();
    await userEvent.click(screen.getByRole("checkbox", { name: /billing/i }));
    await next();

    expect(screen.getByRole("button", { name: /next/i })).toBeDisabled();
    expect(screen.getByText(/write the router instructions to continue/i)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Router instructions"), "Which team?");
    expect(screen.getByRole("button", { name: /next/i })).toBeEnabled();
    expect(screen.queryByText(/write the router instructions to continue/i)).not.toBeInTheDocument();
  });

  it("builds and creates the graph from the answers", async () => {
    const onCreate = renderWizard();
    await userEvent.type(screen.getByLabelText("Graph name"), "support");
    await userEvent.type(screen.getByLabelText("What does it route?"), "Which team should answer?");
    await next();

    await userEvent.click(screen.getByRole("checkbox", { name: /billing/i }));
    await userEvent.click(screen.getByRole("checkbox", { name: /tech/i }));
    await next();

    expect(screen.getByLabelText("Router instructions")).toHaveValue("Which team should answer?");
    expect(screen.getByRole("radio", { name: /balanced/i })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(screen.getByRole("radio", { name: /strict/i }));
    await userEvent.type(screen.getByLabelText("Fallback message"), "Sorry, ask a human.");
    await next();

    expect(screen.getByTestId("graph-preview")).toHaveTextContent("5 nodes");
    expect(screen.getByTestId("graph-summary")).toHaveTextContent(
      "Every message goes to a router that picks between billing and tech.",
    );
    await userEvent.click(screen.getByRole("button", { name: "Create graph" }));
    const body = onCreate.mock.calls[0][0] as AdkGraphBody;
    expect(body.name).toBe("support");
    expect(body.nodes.find((n) => n.kind === "router")?.config).toMatchObject({
      instructions: "Which team should answer?",
      ...STRICTNESS.strict,
    });
    expect(body.nodes.filter((n) => n.kind === "agent").map((n) => n.config.agent_id)).toEqual(["a1", "a2"]);
    expect(body.nodes.find((n) => n.kind === "fallback")?.config).toEqual({ message: "Sorry, ask a human." });
  });

  it("blocks creating while the graph breaks a rule", async () => {
    const twins = [agent("a1", "billing", "Same text"), agent("a2", "tech", "Same text")];
    renderWizard(twins);
    await userEvent.type(screen.getByLabelText("Graph name"), "support");
    await userEvent.type(screen.getByLabelText("What does it route?"), "Pick a team");
    await next();
    await userEvent.click(screen.getByRole("checkbox", { name: /billing/i }));
    await userEvent.click(screen.getByRole("checkbox", { name: /tech/i }));
    await next();
    await next();
    expect(screen.getByText(/duplicate option descriptions/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create graph" })).toBeDisabled();
  });
});
