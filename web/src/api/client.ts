import type {
  ActiveModel,
  AdkAgent,
  AdkAgentBody,
  AdkDocument,
  AdkGraph,
  AdkGraphBody,
  AdkInvokeResult,
  AdkProviders,
  AdkRoute,
  AdkSearchResult,
  AdkValidation,
  Case,
  DataSummary,
  DatasetNames,
  DatasetSummaryEntry,
  Decision,
  EvaluateEntry,
  Job,
  JobKind,
  Meta,
  ModelCatalog,
  ModelEntry,
  ModelKind,
  ParamValue,
  Project,
  ProjectBody,
  ProjectDetails,
  QuestionSet,
  QuestionsMap,
} from "./types";
import type {
  ApiKey,
  ApiKeyBody,
  CreatedApiKey,
  GatewayEndpoint,
  GatewayEndpointBody,
  GatewayEndpointPatch,
  GatewayInfo,
  GatewayRequest,
  RequestFilters,
  RequestStats,
  TryResult,
} from "./gatewayTypes";

const BASE = "/api";

/** The project every project scoped call works in; "default" keeps the plain /api routes. */
export const DEFAULT_PROJECT = "default";
let currentProject = DEFAULT_PROJECT;

export function setApiProject(project: string): void {
  currentProject = project;
}

export function getApiProject(): string {
  return currentProject;
}

/** Root of the current project's routes. */
function projectBase(): string {
  return currentProject === DEFAULT_PROJECT
    ? BASE
    : `${BASE}/projects/${encodeURIComponent(currentProject)}`;
}

/** An HTTP error from the studio API, carrying FastAPI's `detail`. */
export class ApiError extends Error {
  readonly status: number;
  readonly detail: unknown;
  /** Per-name errors when `detail` is a {name: reason} object (questions validation). */
  readonly fieldErrors: Record<string, string> | null;

  constructor(status: number, detail: unknown) {
    super(detailMessage(detail));
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
    this.fieldErrors = isStringRecord(detail) ? detail : null;
  }
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((v) => typeof v === "string")
  );
}

interface ValidationItem {
  loc?: unknown[];
  msg?: string;
}

/** Turn any FastAPI `detail` shape into one human readable line. */
export function detailMessage(detail: unknown): string {
  if (typeof detail === "string" && detail) return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((item: ValidationItem) => {
        const where = Array.isArray(item?.loc) ? item.loc.join(".") : "";
        const msg = item?.msg ?? JSON.stringify(item);
        return where ? `${where}: ${msg}` : msg;
      })
      .join("; ");
  }
  if (isStringRecord(detail) && Object.keys(detail).length > 0) {
    return Object.entries(detail)
      .map(([name, reason]) => `${name}: ${reason}`)
      .join("; ");
  }
  return "request failed";
}

/** Message for any thrown value, for display in the UI. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function withQuery(url: string, query?: Record<string, string>): string {
  if (!query) return url;
  return `${url}?${new URLSearchParams(query).toString()}`;
}

interface RequestOptions {
  query?: Record<string, string>;
  body?: unknown;
}

/** A call inside the current project. */
function request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
  return send<T>(method, `${projectBase()}${path}`, options);
}

async function send<T>(method: string, url: string, options: RequestOptions = {}): Promise<T> {
  const init: RequestInit = { method, headers: { Accept: "application/json" } };
  if (options.body !== undefined) {
    init.headers = { ...init.headers, "Content-Type": "application/json" };
    init.body = JSON.stringify(options.body);
  }
  const response = await fetch(withQuery(url, options.query), init);
  const text = await response.text();
  let data: unknown = undefined;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!response.ok) {
    const detail =
      typeof data === "object" && data !== null && "detail" in data
        ? (data as { detail: unknown }).detail
        : data || response.statusText;
    throw new ApiError(response.status, detail);
  }
  return data as T;
}

const seg = encodeURIComponent;

/** FalcoADK: agents, their knowledge bases and the routing graphs (mounted at /api/adk). */
const adk = {
  providers: () => request<AdkProviders>("GET", "/adk/providers"),

  agents: () => request<AdkAgent[]>("GET", "/adk/agents"),
  agent: (id: string) => request<AdkAgent>("GET", `/adk/agents/${seg(id)}`),
  createAgent: (body: AdkAgentBody) => request<AdkAgent>("POST", "/adk/agents", { body }),
  updateAgent: (id: string, body: AdkAgentBody) =>
    request<AdkAgent>("PUT", `/adk/agents/${seg(id)}`, { body }),
  deleteAgent: (id: string) => request<void>("DELETE", `/adk/agents/${seg(id)}`),

  setAgentKey: (id: string, apiKey: string) =>
    request<{ has_api_key: boolean }>("PUT", `/adk/agents/${seg(id)}/api-key`, {
      body: { api_key: apiKey },
    }),
  clearAgentKey: (id: string) =>
    request<{ has_api_key: boolean }>("DELETE", `/adk/agents/${seg(id)}/api-key`),

  documents: (id: string) => request<AdkDocument[]>("GET", `/adk/agents/${seg(id)}/documents`),
  addDocument: (id: string, body: { name: string; text: string }) =>
    request<AdkDocument>("POST", `/adk/agents/${seg(id)}/documents`, { body }),
  deleteDocument: (id: string, documentId: string) =>
    request<void>("DELETE", `/adk/agents/${seg(id)}/documents/${seg(documentId)}`),
  search: (id: string, query: string, topK?: number) =>
    request<{ results: AdkSearchResult[] }>("POST", `/adk/agents/${seg(id)}/search`, {
      body: topK === undefined ? { query } : { query, top_k: topK },
    }),

  graphs: () => request<AdkGraph[]>("GET", "/adk/graphs"),
  graph: (id: string) => request<AdkGraph>("GET", `/adk/graphs/${seg(id)}`),
  createGraph: (body: AdkGraphBody) => request<AdkGraph>("POST", "/adk/graphs", { body }),
  updateGraph: (id: string, body: AdkGraphBody) =>
    request<AdkGraph>("PUT", `/adk/graphs/${seg(id)}`, { body }),
  deleteGraph: (id: string) => request<void>("DELETE", `/adk/graphs/${seg(id)}`),
  validateGraph: (body: AdkGraphBody) =>
    request<AdkValidation>("POST", "/adk/graphs/validate", { body }),
  route: (id: string, query: string) =>
    request<AdkRoute>("POST", `/adk/graphs/${seg(id)}/route`, { body: { query } }),
  invoke: (id: string, query: string, maxTokens = 1024) =>
    request<AdkInvokeResult>("POST", `/adk/graphs/${seg(id)}/invoke`, {
      body: { query, max_tokens: maxTokens },
    }),
};

/** The public API gateway's admin side: endpoints, API keys and the request log. */
const gateway = {
  info: () => request<GatewayInfo>("GET", "/gateway/info"),

  endpoints: () => request<GatewayEndpoint[]>("GET", "/gateway/endpoints"),
  endpoint: (id: string) => request<GatewayEndpoint>("GET", `/gateway/endpoints/${seg(id)}`),
  createEndpoint: (body: GatewayEndpointBody) =>
    request<GatewayEndpoint>("POST", "/gateway/endpoints", { body }),
  updateEndpoint: (id: string, body: GatewayEndpointPatch) =>
    request<GatewayEndpoint>("PATCH", `/gateway/endpoints/${seg(id)}`, { body }),
  deleteEndpoint: (id: string) => request<void>("DELETE", `/gateway/endpoints/${seg(id)}`),
  tryEndpoint: (id: string, payload: unknown) =>
    request<TryResult>("POST", `/gateway/endpoints/${seg(id)}/try`, { body: payload }),

  keys: () => request<ApiKey[]>("GET", "/gateway/tokens"),
  createKey: (body: ApiKeyBody) => request<CreatedApiKey>("POST", "/gateway/tokens", { body }),
  revokeKey: (id: string) => request<ApiKey>("POST", `/gateway/tokens/${seg(id)}/revoke`),

  requests: (filters: RequestFilters = {}) => {
    const query: Record<string, string> = {};
    for (const [key, value] of Object.entries(filters)) {
      if (value !== undefined && value !== "") query[key] = String(value);
    }
    return request<GatewayRequest[]>("GET", "/gateway/requests", { query });
  },
  request: (id: string) => request<GatewayRequest>("GET", `/gateway/requests/${seg(id)}`),
  stats: () => request<RequestStats>("GET", "/gateway/requests/stats"),
};

/** SSE of the project's new and updated requests. */
export function gatewayStreamUrl(): string {
  return `${projectBase()}/gateway/requests/stream`;
}

/** The projects themselves; always at /api/projects, whatever the current project. */
const projects = {
  list: () => send<Project[]>("GET", `${BASE}/projects`),
  create: (body: ProjectBody) => send<Project>("POST", `${BASE}/projects`, { body }),
  get: (id: string) => send<ProjectDetails>("GET", `${BASE}/projects/${seg(id)}`),
  updateSettings: (id: string, settings: Record<string, unknown>) =>
    send<ProjectDetails>("PATCH", `${BASE}/projects/${seg(id)}/settings`, { body: { settings } }),
};

/** The model catalog behind every model select; global, not per project. */
function modelCatalog(kind: ModelKind, provider?: string, refresh = false): Promise<ModelCatalog> {
  const query: Record<string, string> = { kind };
  if (provider) query.provider = provider;
  if (refresh) query.refresh = "true";
  return send<ModelCatalog>("GET", `${BASE}/models/catalog`, { query });
}

export const api = {
  adk,
  gateway,
  projects,
  modelCatalog,

  meta: () => request<Meta>("GET", "/meta"),

  datasets: () => request<DatasetNames>("GET", "/datasets"),
  /** The counts of every labelled dataset of the project, in one call. */
  datasetSummaries: () => request<DatasetSummaryEntry[]>("GET", "/datasets/summary"),

  questions: (set: string) => request<QuestionSet>("GET", "/questions", { query: { set } }),
  saveQuestions: (set: string, questions: QuestionsMap) =>
    request<QuestionSet>("PUT", "/questions", { query: { set }, body: { questions } }),

  data: (dataset: string) => request<DataSummary>("GET", "/data", { query: { dataset } }),

  jobs: () => request<Job[]>("GET", "/jobs"),
  job: (id: string, lines = false) =>
    request<Job>("GET", `/jobs/${encodeURIComponent(id)}`, {
      query: lines ? { lines: "true" } : undefined,
    }),
  startJob: (kind: JobKind, params: Record<string, ParamValue>) =>
    request<Job>("POST", "/jobs", { body: { kind, params } }),
  cancelJob: (id: string) => request<Job>("POST", `/jobs/${encodeURIComponent(id)}/cancel`),

  models: () => request<ModelEntry[]>("GET", "/models"),
  activeModel: () => request<{ active: ActiveModel | null }>("GET", "/models/active"),
  loadModel: (folder: string) => request<ActiveModel>("POST", "/models/load", { body: { folder } }),
  deleteModel: (name: string) =>
    request<{ deleted: string }>("DELETE", `/models/${encodeURIComponent(name)}`),

  decide: (state: unknown, questions: QuestionsMap) =>
    request<Decision>("POST", "/decide", { body: { state, questions } }),

  cases: (set: string) => request<Case[]>("GET", "/cases", { query: { set } }),
  putCase: (set: string, name: string, body: { id?: string | null; state: unknown }) =>
    request<Case>("PUT", `/cases/${encodeURIComponent(name)}`, { query: { set }, body }),
  deleteCase: (set: string, name: string) =>
    request<{ deleted: string }>("DELETE", `/cases/${encodeURIComponent(name)}`, {
      query: { set },
    }),
  /** Run the active model over a case set, or only over `caseNames` when given. */
  evaluate: (casesSet: string, questionSet: string, caseNames?: string[]) =>
    request<EvaluateEntry[]>("POST", "/evaluate", {
      body: {
        cases_set: casesSet,
        question_set: questionSet,
        ...(caseNames ? { case_names: caseNames } : {}),
      },
    }),
};

export function jobEventsUrl(id: string, offset: number): string {
  return `${projectBase()}/jobs/${encodeURIComponent(id)}/events?offset=${offset}`;
}
