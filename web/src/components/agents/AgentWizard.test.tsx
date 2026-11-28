import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/api/client";
import type { AdkAgent, AdkAgentBody, AdkProviders, ModelCatalog, ModelKind } from "@/api/types";
import { agentToForm, emptyAgentForm, type AgentFormValues } from "@/lib/adkAgents";
import { AgentWizard } from "./AgentWizard";

const providers: AdkProviders = {
  chat: [
    { id: "openai", default_model: "gpt-x", key_env: "OPENAI_API_KEY", base_url: null, supports_embeddings: true },
    { id: "anthropic", default_model: "claude-x", key_env: "ANTHROPIC_API_KEY", base_url: null, supports_embeddings: false },
  ],
  embedding: [
    { id: "local", default_model: "hashing-512", requires_api_key: false },
    { id: "openai", default_model: "text-embedding-3-small", requires_api_key: true },
  ],
  node_kinds: ["input", "router", "agent", "fallback"],
  max_router_options: 20,
};

const catalogs: Record<string, ModelCatalog> = {
  "chat:openai": {
    kind: "chat",
    provider: "openai",
    models: [
      { id: "gpt-x", label: "GPT X", source: "catalog" },
      { id: "gpt-y", label: "GPT Y", source: "catalog" },
    ],
    default: "gpt-x",
    live: false,
    warning: null,
  },
  "chat:anthropic": {
    kind: "chat",
    provider: "anthropic",
    models: [{ id: "claude-x", label: "Claude X", source: "catalog" }],
    default: "claude-x",
    live: false,
    warning: null,
  },
  "embedding:local": {
    kind: "embedding",
    provider: "local",
    models: [{ id: "hashing-512", label: "Local hashing", source: "catalog" }],
    default: "hashing-512",
    live: false,
    warning: null,
  },
  "embedding:openai": {
    kind: "embedding",
    provider: "openai",
    models: [
      { id: "text-embedding-3-small", label: "Small", source: "catalog" },
      { id: "text-embedding-3-large", label: "Large", source: "catalog" },
    ],
    default: "text-embedding-3-small",
    live: true,
    warning: null,
  },
};

const agent: AdkAgent = {
  id: "a1",
  name: "billing",
  description: "Billing and refunds",
  provider: "openai",
  model: "gpt-x",
  system_prompt: "Be brief.",
  base_url: null,
  api_key_env: null,
  embedding_provider: "local",
  embedding_model: null,
  top_k: 4,
  has_api_key: false,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

function renderWizard({
  onSubmit = vi.fn(),
  initial = emptyAgentForm(providers.chat),
  mode = "create" as const,
}: { onSubmit?: (body: AdkAgentBody) => void; initial?: AgentFormValues; mode?: "create" | "edit" } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AgentWizard providers={providers} initial={initial} mode={mode} onSubmit={onSubmit} />
    </QueryClientProvider>,
  );
  return onSubmit;
}

const next = () => userEvent.click(screen.getByRole("button", { name: /next/i }));

async function fillPurpose() {
  await userEvent.type(screen.getByLabelText("Name"), "billing");
  await userEvent.type(screen.getByLabelText("Routing description"), "Billing and refunds");
}

async function walkToReview() {
  await fillPurpose();
  for (let i = 0; i < 4; i++) await next();
}

// Walking every step with userEvent is slow under a loaded runner.
describe("AgentWizard", { timeout: 15_000 }, () => {
  beforeEach(() => {
    vi.spyOn(api, "modelCatalog").mockImplementation((kind: ModelKind, provider?: string) =>
      Promise.resolve(catalogs[`${kind}:${provider}`]),
    );
  });
  afterEach(() => vi.restoreAllMocks());

  it("explains that the router reads the description", () => {
    renderWizard();
    expect(screen.getByLabelText("Routing description")).toHaveAccessibleDescription(/router reads this/i);
  });

  it("keeps Next disabled until the purpose step is complete", async () => {
    renderWizard();
    expect(screen.getByRole("button", { name: /next/i })).toBeDisabled();
    await fillPurpose();
    expect(screen.getByRole("button", { name: /next/i })).toBeEnabled();
  });

  it("shows a field error once a required field is cleared", async () => {
    renderWizard();
    await userEvent.type(screen.getByLabelText("Name"), "x");
    await userEvent.clear(screen.getByLabelText("Name"));
    expect(screen.getByText("A name is required.")).toBeInTheDocument();
  });

  it("picks the provider from cards and prefills its default model", async () => {
    renderWizard();
    await fillPurpose();
    await next();
    expect(screen.getByRole("radio", { name: /openai/i })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(screen.getByRole("radio", { name: /anthropic/i }));
    expect(screen.getByRole("combobox", { name: "Model" })).toHaveTextContent("claude-x");
  });

  it("inserts a starter template into the system prompt", async () => {
    renderWizard();
    await fillPurpose();
    await next();
    await next();
    await userEvent.click(screen.getByRole("button", { name: /customer support/i }));
    expect((screen.getByLabelText("System prompt") as HTMLTextAreaElement).value).toMatch(/support/i);
  });

  it("validates how many passages it reads", async () => {
    renderWizard();
    await fillPurpose();
    for (let i = 0; i < 3; i++) await next();
    const topK = screen.getByLabelText(/passages per answer/i);
    await userEvent.clear(topK);
    await userEvent.type(topK, "0");
    expect(screen.getByText("Use a whole number from 1 to 50.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /next/i })).toBeDisabled();
  });

  it("summarises the agent and creates it with the API body", async () => {
    const onSubmit = renderWizard();
    await walkToReview();
    expect(screen.getByTestId("agent-summary")).toHaveTextContent(
      "billing answers questions about “Billing and refunds” with OpenAI gpt-x and reads the 4 most relevant passages of its knowledge base.",
    );
    await userEvent.click(screen.getByRole("button", { name: "Create agent" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "billing",
        description: "Billing and refunds",
        provider: "openai",
        model: "gpt-x",
        embedding_provider: "local",
        embedding_model: null,
        top_k: 4,
      }),
    );
  });

  it("picks models from selects instead of typing them", async () => {
    const onSubmit = renderWizard();
    await fillPurpose();
    await next();
    await userEvent.click(screen.getByRole("combobox", { name: "Model" }));
    await waitFor(() => expect(screen.getByRole("option", { name: /gpt-y/ })).toBeInTheDocument());
    await userEvent.click(screen.getByRole("option", { name: /gpt-y/ }));
    for (let i = 0; i < 3; i++) await next();
    await userEvent.click(screen.getByRole("button", { name: "Create agent" }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ model: "gpt-y", embedding_model: null }));
  });

  it("stores an explicit non-default embedding model", async () => {
    const onSubmit = renderWizard();
    await fillPurpose();
    for (let i = 0; i < 3; i++) await next();
    await userEvent.click(screen.getByRole("radio", { name: /openai/i }));
    expect(screen.getByRole("combobox", { name: "Embedding model" })).toHaveTextContent("text-embedding-3-small");
    await userEvent.click(screen.getByRole("combobox", { name: "Embedding model" }));
    await waitFor(() => expect(screen.getByRole("option", { name: /text-embedding-3-large/ })).toBeInTheDocument());
    await userEvent.click(screen.getByRole("option", { name: /text-embedding-3-large/ }));
    await next();
    await userEvent.click(screen.getByRole("button", { name: "Create agent" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ embedding_provider: "openai", embedding_model: "text-embedding-3-large" }),
    );
  });

  it("in edit mode opens any step and saves from it", async () => {
    const onSubmit = renderWizard({ initial: agentToForm(agent), mode: "edit" });
    await userEvent.click(screen.getByRole("button", { name: /instructions/i }));
    const prompt = screen.getByLabelText("System prompt");
    await userEvent.clear(prompt);
    await userEvent.type(prompt, "Answer in Spanish.");
    await userEvent.click(screen.getByRole("button", { name: "Save agent" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ name: "billing", system_prompt: "Answer in Spanish." }),
    );
  });

  it("in edit mode blocks saving while a field is invalid", async () => {
    renderWizard({ initial: agentToForm(agent), mode: "edit" });
    await userEvent.clear(screen.getByLabelText("Name"));
    expect(screen.getByRole("button", { name: "Save agent" })).toBeDisabled();
  });
});
