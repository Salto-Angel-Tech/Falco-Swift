import type { AdkAgent, AdkAgentBody, AdkChatProvider, AdkEmbeddingProviderId } from "@/api/types";

/** The agent form keeps every field as text; `formToBody` converts it for the API. */
export interface AgentFormValues {
  name: string;
  description: string;
  provider: string;
  model: string;
  system_prompt: string;
  base_url: string;
  api_key_env: string;
  embedding_provider: AdkEmbeddingProviderId;
  embedding_model: string;
  top_k: string;
}

export type AgentFormErrors = Partial<Record<keyof AgentFormValues, string>>;

export const DEFAULT_TOP_K = 4;

export function emptyAgentForm(chat: AdkChatProvider[] = []): AgentFormValues {
  const first = chat[0];
  return {
    name: "",
    description: "",
    provider: first?.id ?? "",
    model: first?.default_model ?? "",
    system_prompt: "",
    base_url: "",
    api_key_env: "",
    embedding_provider: "local",
    embedding_model: "",
    top_k: String(DEFAULT_TOP_K),
  };
}

export function agentToForm(agent: AdkAgent): AgentFormValues {
  return {
    name: agent.name,
    description: agent.description,
    provider: agent.provider,
    model: agent.model,
    system_prompt: agent.system_prompt,
    base_url: agent.base_url ?? "",
    api_key_env: agent.api_key_env ?? "",
    embedding_provider: agent.embedding_provider,
    embedding_model: agent.embedding_model ?? "",
    top_k: String(agent.top_k),
  };
}

const orNull = (value: string) => value.trim() || null;

export function formToBody(values: AgentFormValues): AdkAgentBody {
  return {
    name: values.name.trim(),
    description: values.description.trim(),
    provider: values.provider,
    model: values.model.trim(),
    system_prompt: values.system_prompt,
    base_url: orNull(values.base_url),
    api_key_env: orNull(values.api_key_env),
    embedding_provider: values.embedding_provider,
    embedding_model: orNull(values.embedding_model),
    top_k: Number(values.top_k),
  };
}

export function agentFormErrors(values: AgentFormValues): AgentFormErrors {
  const errors: AgentFormErrors = {};
  if (!values.name.trim()) errors.name = "A name is required.";
  if (!values.description.trim()) errors.description = "Describe when this agent should answer.";
  if (!values.provider) errors.provider = "Pick a provider.";
  if (!values.model.trim()) errors.model = "A model is required.";
  const topK = Number(values.top_k);
  if (!Number.isInteger(topK) || topK < 1 || topK > 50) errors.top_k = "Use a whole number from 1 to 50.";
  return errors;
}

/**
 * True when a document was embedded with a different embedder than the agent uses now,
 * so its chunks no longer match the agent's queries and it must be re-uploaded.
 */
export function embedderMismatch(
  documentEmbedder: string,
  agent: Pick<AdkAgent, "embedding_provider" | "embedding_model">,
): boolean {
  const [provider, ...rest] = documentEmbedder.split(":");
  if (provider !== agent.embedding_provider) return true;
  const model = rest.join(":");
  return !!agent.embedding_model && !!model && model !== agent.embedding_model;
}

/**
 * Switch the chat provider, prefilling its default model unless the user typed their own
 * (an empty model or the previous provider's default counts as not typed).
 */
export function changeProvider(
  values: AgentFormValues,
  providerId: string,
  chat: AdkChatProvider[],
): AgentFormValues {
  const previous = chat.find((provider) => provider.id === values.provider);
  const next = chat.find((provider) => provider.id === providerId);
  const untouched = !values.model.trim() || values.model === previous?.default_model;
  return { ...values, provider: providerId, model: untouched && next ? next.default_model : values.model };
}

// ---------- the agent wizard ----------

export type AgentStepId = "purpose" | "brain" | "instructions" | "knowledge" | "review";

/** The form fields each wizard step owns; its errors come from `agentFormErrors`. */
export const AGENT_STEP_FIELDS: Record<AgentStepId, (keyof AgentFormValues)[]> = {
  purpose: ["name", "description"],
  brain: ["provider", "model", "base_url", "api_key_env"],
  instructions: ["system_prompt"],
  knowledge: ["embedding_provider", "embedding_model", "top_k"],
  review: [],
};

/** The errors of one wizard step: `agentFormErrors` limited to the fields it owns. */
export function agentStepErrors(step: AgentStepId, values: AgentFormValues): AgentFormErrors {
  const all = agentFormErrors(values);
  const errors: AgentFormErrors = {};
  for (const field of AGENT_STEP_FIELDS[step]) {
    if (all[field]) errors[field] = all[field];
  }
  return errors;
}

export interface PromptTemplate {
  id: "support" | "faq" | "sales";
  label: string;
  description: string;
  text: string;
}

/** Starter system prompts the wizard inserts on click. */
export const PROMPT_TEMPLATES: PromptTemplate[] = [
  {
    id: "support",
    label: "Customer support",
    description: "Friendly, solves problems step by step.",
    text:
      "You are a friendly customer support assistant. Answer using only the knowledge base. " +
      "Explain solutions step by step, keep answers short, and if you do not know, say so and " +
      "suggest contacting a human agent.",
  },
  {
    id: "faq",
    label: "FAQ",
    description: "Short, factual answers from the documents.",
    text:
      "You answer frequently asked questions. Reply in two or three sentences, quote the " +
      "knowledge base when you can, and never invent facts that are not in it.",
  },
  {
    id: "sales",
    label: "Sales",
    description: "Helps people choose a product or plan.",
    text:
      "You are a helpful sales assistant. Understand what the customer needs, recommend the " +
      "best matching product or plan from the knowledge base, and explain why in plain words.",
  },
];
