/** Plain-language names and one-line explanations for the AI providers Falco talks to. */
export interface ProviderInfo {
  title: string;
  description: string;
}

const CHAT: Record<string, ProviderInfo> = {
  openai: { title: "OpenAI", description: "GPT models. Reliable all-rounder." },
  anthropic: { title: "Anthropic", description: "Claude models. Careful, well-written answers." },
  gemini: { title: "Gemini", description: "Google models. Fast, with a generous free tier." },
  openrouter: { title: "OpenRouter", description: "One key for many vendors' models." },
  groq: { title: "Groq", description: "Open models served very fast." },
};

const EMBEDDING: Record<string, ProviderInfo> = {
  local: { title: "Built-in", description: "Runs on this server. Free, no key needed." },
  openai: { title: "OpenAI", description: "Better matching of meaning. Needs an API key." },
  gemini: { title: "Gemini", description: "Google embeddings. Needs an API key." },
};

const fallback = (id: string): ProviderInfo => ({ title: id, description: "OpenAI-compatible provider." });

export const chatProviderInfo = (id: string): ProviderInfo => CHAT[id] ?? fallback(id);

export const embeddingProviderInfo = (id: string): ProviderInfo =>
  EMBEDDING[id] ?? { title: id, description: "Embedding provider." };
