import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import type { AdkAgent } from "@/api/types";
import { AgentCard } from "./AgentCard";

const agent: AdkAgent = {
  id: "a1",
  name: "Billing agent",
  description: "Answers invoice and refund questions.",
  provider: "groq",
  model: "llama-3.3-70b",
  system_prompt: "",
  base_url: null,
  api_key_env: null,
  embedding_provider: "local",
  embedding_model: "hashing-512",
  top_k: 4,
  created_at: "2026-11-01T10:00:00Z",
  updated_at: "2026-11-02T10:00:00Z",
  has_api_key: true,
};

function renderCard(overrides: Partial<AdkAgent> = {}) {
  return render(
    <MemoryRouter>
      <ul>
        <AgentCard agent={{ ...agent, ...overrides }} />
      </ul>
    </MemoryRouter>,
  );
}

describe("AgentCard", () => {
  it("shows the name, description, provider and model", () => {
    renderCard();

    expect(screen.getByText("Billing agent")).toBeInTheDocument();
    expect(screen.getByText("Answers invoice and refund questions.")).toBeInTheDocument();
    expect(screen.getByText("groq · llama-3.3-70b")).toBeInTheDocument();
    expect(screen.getByText("local:hashing-512")).toBeInTheDocument();
  });

  it("links the whole card to the agent's page", () => {
    renderCard();

    expect(screen.getByRole("link", { name: /billing agent/i })).toHaveAttribute("href", "/agents/a1");
  });

  it("flags a stored API key only when there is one", () => {
    renderCard();
    expect(screen.getByText("Key stored")).toBeInTheDocument();
  });

  it("omits the key badge without a key", () => {
    renderCard({ has_api_key: false });
    expect(screen.queryByText("Key stored")).not.toBeInTheDocument();
  });
});
