import { describe, expect, it } from "vitest";
import type { AdkAgent } from "@/api/types";
import {
  PROMPT_TEMPLATES,
  agentFormErrors,
  agentStepErrors,
  agentToForm,
  changeProvider,
  embedderMismatch,
  emptyAgentForm,
  formToBody,
} from "./adkAgents";

const agent: AdkAgent = {
  id: "a1",
  name: "billing",
  description: "Billing and refunds",
  provider: "openai",
  model: "gpt-x",
  system_prompt: "Be brief.",
  base_url: null,
  api_key_env: "OPENAI_API_KEY",
  embedding_provider: "local",
  embedding_model: null,
  top_k: 4,
  created_at: "",
  updated_at: "",
  has_api_key: false,
};

describe("agent form values", () => {
  it("prefills a new agent from the first chat provider", () => {
    const values = emptyAgentForm([{ id: "openai", default_model: "gpt-x", key_env: "K", base_url: null, supports_embeddings: true }]);
    expect(values).toMatchObject({ provider: "openai", model: "gpt-x", embedding_provider: "local", top_k: "4" });
  });

  it("round-trips an agent, turning blank optional fields into null", () => {
    const values = { ...agentToForm(agent), base_url: "  ", embedding_model: "", top_k: "6", name: " billing " };
    expect(formToBody(values)).toEqual({
      name: "billing",
      description: "Billing and refunds",
      provider: "openai",
      model: "gpt-x",
      system_prompt: "Be brief.",
      base_url: null,
      api_key_env: "OPENAI_API_KEY",
      embedding_provider: "local",
      embedding_model: null,
      top_k: 6,
    });
  });

  it("reports missing required fields and a bad top_k", () => {
    const errors = agentFormErrors({ ...agentToForm(agent), name: "", description: " ", model: "", top_k: "0" });
    expect(Object.keys(errors).sort()).toEqual(["description", "model", "name", "top_k"]);
    expect(agentFormErrors(agentToForm(agent))).toEqual({});
  });
});

describe("embedderMismatch", () => {
  it("flags documents embedded with another provider", () => {
    expect(embedderMismatch("openai:text-embedding-3-small", agent)).toBe(true);
    expect(embedderMismatch("local:hashing-512", agent)).toBe(false);
  });

  it("flags a different model when the agent pins one", () => {
    const pinned = { ...agent, embedding_provider: "openai" as const, embedding_model: "text-embedding-3-large" };
    expect(embedderMismatch("openai:text-embedding-3-small", pinned)).toBe(true);
    expect(embedderMismatch("openai:text-embedding-3-large", pinned)).toBe(false);
  });
});

describe("changeProvider", () => {
  const chat = [
    { id: "openai", default_model: "gpt-x", key_env: "OPENAI_API_KEY", base_url: null, supports_embeddings: true },
    { id: "groq", default_model: "llama-y", key_env: "GROQ_API_KEY", base_url: "https://groq", supports_embeddings: false },
  ];

  it("prefills the new provider's default model when the model was the old default or empty", () => {
    const values = { ...emptyAgentForm(chat) };
    expect(changeProvider(values, "groq", chat).model).toBe("llama-y");
    expect(changeProvider({ ...values, model: "" }, "groq", chat).model).toBe("llama-y");
  });

  it("keeps a model the user typed", () => {
    const values = { ...emptyAgentForm(chat), model: "gpt-custom" };
    expect(changeProvider(values, "groq", chat)).toMatchObject({ provider: "groq", model: "gpt-custom" });
  });
});

describe("agentStepErrors", () => {
  const empty = emptyAgentForm([{ id: "openai", default_model: "gpt-x", key_env: null, base_url: null, supports_embeddings: true }]);

  it("checks only the fields of the given step", () => {
    expect(agentStepErrors("purpose", empty)).toEqual({
      name: "A name is required.",
      description: "Describe when this agent should answer.",
    });
    expect(agentStepErrors("brain", empty)).toEqual({});
    expect(agentStepErrors("brain", { ...empty, model: " " })).toEqual({ model: "A model is required." });
    expect(agentStepErrors("knowledge", { ...empty, top_k: "0" })).toEqual({
      top_k: "Use a whole number from 1 to 50.",
    });
    expect(agentStepErrors("instructions", empty)).toEqual({});
  });

  it("covers every error of agentFormErrors across the steps", () => {
    const bad = { ...empty, provider: "", model: "", top_k: "x" };
    const merged = Object.assign(
      {},
      ...(["purpose", "brain", "instructions", "knowledge", "review"] as const).map((s) => agentStepErrors(s, bad)),
    );
    expect(merged).toEqual(agentFormErrors(bad));
  });
});

describe("PROMPT_TEMPLATES", () => {
  it("offers support, FAQ and sales starters with text", () => {
    expect(PROMPT_TEMPLATES.map((t) => t.id)).toEqual(["support", "faq", "sales"]);
    for (const template of PROMPT_TEMPLATES) expect(template.text.length).toBeGreaterThan(40);
  });
});
