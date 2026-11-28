// Types mirroring the Falco Studio backend contract (src/falco/studio: app.py, jobs.py, parse.py).

export type QuestionType = "noul" | "choice" | "score";

export interface NoulQuestion {
  type: "noul";
  instructions: string;
}

export interface ChoiceQuestion {
  type: "choice";
  instructions: string;
  options: string[];
}

export interface ScoreQuestion {
  type: "score";
  instructions: string;
  levels: string[];
}

export type Question = NoulQuestion | ChoiceQuestion | ScoreQuestion;
export type QuestionsMap = Record<string, Question>;

/** A named question set stored in the studio database. */
export interface QuestionSet {
  set: string;
  questions: QuestionsMap;
}

/** Every dataset name stored in the studio database, per kind. */
export interface DatasetNames {
  questions: string[];
  data: string[];
  states: string[];
  cases: string[];
}

export type DatasetKind = keyof DatasetNames;

export type ParamValue = string | number | null;
export type TagParams = Record<string, ParamValue>;
export type TrainParams = Record<string, ParamValue>;

export interface Meta {
  providers: string[];
  default_models: Record<string, string>;
  efforts: string[];
  question_types: QuestionType[];
  defaults: {
    tag: TagParams;
    train: TrainParams;
  };
}

export interface DataSummary {
  dataset: string;
  exists: boolean;
  rows: number;
  usable: number;
  states: number;
  questions: Record<string, number>;
  sample: unknown[];
}

/** The counts of one labelled dataset, as the dataset cards show them (no sample rows). */
export interface DatasetSummaryEntry {
  name: string;
  rows: number;
  usable: number;
  states: number;
  questions: Record<string, number>;
}

export type JobKind = "tag" | "train";
export type JobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

// ----- parser events -----

export type TagEvent =
  | { type: "generating"; total: number }
  | { type: "generated"; n: number; total: number }
  | { type: "discarded"; attempt: number; max: number; error: string }
  | { type: "gave_up"; generated: number; total: number }
  | { type: "labelling"; pending: number; already: number; dataset: string }
  | { type: "failed"; error: string }
  | { type: "warning"; message: string }
  | { type: "progress"; done: number; total: number }
  | { type: "done"; ok: number; failed: number; dataset: string };

export interface Metrics {
  loss: number | null;
  accuracy: number | null;
  ece: number | null;
  n: number;
}

export type TrainEvent =
  | { type: "dropped"; n: number }
  | { type: "device"; device: string; train: number; validation: number }
  | { type: "step"; epoch: number; step: number; total: number; loss: number }
  | {
      type: "epoch";
      epoch: number;
      loss: number | null;
      accuracy: number | null;
      ece: number | null;
      n: number | null;
    }
  | { type: "saved"; path: string }
  | { type: "calibration"; temperature: number; before: Metrics | null; after: Metrics | null }
  | { type: "final"; path: string }
  | { type: "warning"; message: string };

/** A parser event as stored on a job: the event plus the index of the line that produced it. */
export type JobEvent = (TagEvent | TrainEvent) & { line: number };

export interface Job {
  id: string;
  kind: JobKind;
  params: Record<string, ParamValue>;
  argv: string[];
  status: JobStatus;
  returncode: number | null;
  started_at: string | null;
  ended_at: string | null;
  error: string | null;
  interrupted: boolean;
  line_count: number;
  events?: JobEvent[];
  lines?: string[];
}

// ----- models -----

/** Final validation metrics written by `falco train` next to the weights (metrics.json). */
export interface ModelMetrics {
  accuracy: number | null;
  ece: number | null;
  loss: number | null;
  epochs: number;
}

export interface ModelEntry {
  folder: string;
  /** The folder's last segment: how routes and the delete endpoint address the model. */
  name: string;
  /** The base encoder, from the project's model registry or the config. */
  base: string | null;
  config: Record<string, unknown> | null;
  /** Absent for models trained before metrics.json existed. */
  metrics: ModelMetrics | null;
  complete: boolean;
  mtime: number;
  active: boolean;
}

export interface ActiveModel {
  folder: string;
  device: string;
  max_len: number;
  temperature: number;
}

export type Prediction =
  | {
      type: "noul";
      noul: number;
      // Sent by servers that return the full yes/no distribution; absent on older ones.
      distribution?: Record<string, number>;
      confidence?: number;
    }
  | {
      type: "choice";
      choice: string;
      probability: Record<string, number>;
      confidence: number;
    }
  | {
      type: "score";
      score: number;
      distribution: Record<string, number>;
      confidence: number;
      // Dispersion over the ordered levels (0 = one level, 1 = split between the ends).
      spread?: number;
    };

export type Decision = Record<string, Prediction>;

// ----- cases / evaluate -----

export interface Case {
  name: string;
  id: string | null;
  state: unknown;
  error?: string;
}

export interface EvaluateEntry {
  name: string;
  id: string | null;
  state: unknown;
  result: Decision | null;
  error: string | null;
}

// ----- FalcoADK (agents, knowledge bases and routing graphs) -----

export interface AdkChatProvider {
  id: string;
  default_model: string;
  key_env: string | null;
  base_url: string | null;
  supports_embeddings: boolean;
}

export type AdkEmbeddingProviderId = "local" | "openai" | "gemini";

export interface AdkEmbeddingProvider {
  id: AdkEmbeddingProviderId;
  default_model: string;
  requires_api_key: boolean;
}

export type AdkNodeKind = "input" | "router" | "agent" | "fallback";

export interface AdkProviders {
  chat: AdkChatProvider[];
  embedding: AdkEmbeddingProvider[];
  node_kinds: AdkNodeKind[];
  max_router_options: number;
}

/** What the studio sends to create or fully replace an agent. */
export interface AdkAgentBody {
  name: string;
  /** The routing option text: Falco reads it to decide when to pick this agent. */
  description: string;
  provider: string;
  model: string;
  system_prompt: string;
  base_url: string | null;
  api_key_env: string | null;
  embedding_provider: AdkEmbeddingProviderId;
  embedding_model: string | null;
  top_k: number;
}

export interface AdkAgent extends AdkAgentBody {
  id: string;
  created_at: string;
  updated_at: string;
  has_api_key: boolean;
}

export interface AdkDocument {
  id: string;
  agent_id: string;
  name: string;
  chars: number;
  chunk_count: number;
  /** "provider:model" used when the document was embedded, e.g. "local:hashing-512". */
  embedder: string;
  created_at: string;
}

export interface AdkSearchResult {
  chunk_id: string;
  document_id: string;
  document_name: string;
  text: string;
  score: number;
}

/** Node config; which fields apply depends on the node kind. */
export interface AdkNodeConfig {
  /** router: what the router decides between. */
  instructions?: string;
  /** router: below this top probability the fallback edge is taken (0..1). */
  threshold?: number;
  /** router: below this confidence the decision is flagged as low confidence (0..1). */
  min_confidence?: number;
  /** router: option text, required when this router is an option of another router. */
  description?: string;
  /** agent (required) / fallback (optional): the agent that answers. */
  agent_id?: string;
  /** fallback: canned reply when no agent answers. */
  message?: string;
}

export interface AdkGraphNode {
  id: string;
  kind: AdkNodeKind;
  config: AdkNodeConfig;
  position: { x: number; y: number };
}

export interface AdkGraphEdge {
  id?: string;
  source: string;
  target: string;
}

export interface AdkGraphBody {
  name: string;
  nodes: AdkGraphNode[];
  edges: AdkGraphEdge[];
}

export interface AdkGraph extends AdkGraphBody {
  id: string;
  created_at: string;
  updated_at: string;
  /** Non-blocking problems; sent for a single graph, not in the list. */
  warnings?: string[];
}

export interface AdkValidation {
  valid: boolean;
  errors: string[];
  /** Non-blocking problems; older servers do not send it. */
  warnings?: string[];
}

export interface AdkDecision {
  router_node_id: string;
  chosen_node_id: string;
  chosen_option: string;
  /** Probability per option node id. */
  distribution: Record<string, number>;
  confidence: number;
  top_probability: number;
  fell_back: boolean;
  low_confidence: boolean;
}

export interface AdkRoute {
  decisions: AdkDecision[];
  /** The node the query ended on (an agent or a fallback). */
  node_id: string;
  kind: AdkNodeKind;
  agent_id: string | null;
  fell_back: boolean;
}

export interface AdkInvokeResult {
  route: AdkRoute;
  agent_id: string | null;
  answer: string;
  sources: AdkSearchResult[];
  latency_ms: number;
}

/** A project (tenant): everything in the studio belongs to exactly one. */
export interface Project {
  id: string;
  name: string;
  settings: Record<string, unknown>;
  created_at: string;
}

export interface ProjectModel {
  name: string;
  path: string;
  base: string | null;
  active: boolean;
  created_at: string;
}

export interface ProjectDetails extends Project {
  models: ProjectModel[];
}

/** Without an id, the server generates one from the name. */
export interface ProjectBody {
  name: string;
  id?: string;
  settings?: Record<string, unknown>;
}

/** What a model select lists: chat (teachers, agents), embedding (agents), encoder (train). */
export type ModelKind = "chat" | "embedding" | "encoder";

export interface CatalogModel {
  id: string;
  label: string;
  /** "catalog" = curated by Falco, "live" = only reported by the provider's API. */
  source: "catalog" | "live";
}

export interface ModelCatalog {
  kind: ModelKind;
  provider: string | null;
  models: CatalogModel[];
  default: string;
  /** True when the provider's live listing was merged in. */
  live: boolean;
  warning: string | null;
}
