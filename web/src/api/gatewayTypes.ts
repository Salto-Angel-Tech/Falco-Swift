/** The public API gateway, as the studio admin routes (/api/[projects/{p}/]gateway) see it. */

export type EndpointKind = "model" | "agent" | "graph";
export type EndpointMode = "decide" | "route" | "invoke" | "ask";
export type RequestStatus = "queued" | "running" | "succeeded" | "failed";

export interface GatewayEndpoint {
  id: string;
  project_id: string;
  slug: string;
  kind: EndpointKind;
  /** A model name, agent id or graph id of the project. */
  target_id: string;
  mode: EndpointMode;
  /** Model endpoints: { question_set } used when a call sends no questions. */
  config: { question_set?: string };
  enabled: boolean;
  log_payloads: boolean;
  created_at: string;
  updated_at: string;
}

export interface GatewayEndpointBody {
  slug: string;
  kind: EndpointKind;
  target_id: string;
  mode: EndpointMode;
  config: { question_set?: string };
  enabled: boolean;
  log_payloads: boolean;
}

export type GatewayEndpointPatch = Partial<Pick<GatewayEndpointBody, "slug" | "enabled" | "log_payloads" | "config">>;

export interface ApiKey {
  id: string;
  project_id: string;
  name: string;
  /** The 8 characters after "flk_": how a key is recognised without its secret. */
  prefix: string;
  /** Endpoint ids, or ["*"] for every endpoint of the project. */
  scopes: string[];
  created_at: string;
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
}

/** Only the creation response carries the secret, and only once. */
export interface CreatedApiKey extends ApiKey {
  token: string;
}

export interface ApiKeyBody {
  name: string;
  scopes?: string[];
  expires_in_days?: number;
}

export interface GatewayRequest {
  id: string;
  project_id: string;
  endpoint_id: string | null;
  endpoint_slug: string;
  token_id: string | null;
  token_name: string | null;
  status: RequestStatus;
  is_async: boolean;
  http_status: number | null;
  latency_ms: number | null;
  input_preview: string | null;
  output_preview: string | null;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  updated_at: string;
}

export interface RequestFilters {
  endpoint?: string;
  status?: RequestStatus;
  since?: string;
  limit?: number;
}

export interface RequestStats {
  hours: number;
  total: number;
  counts: Record<RequestStatus, number>;
  success_rate: number | null;
  p50_latency_ms: number | null;
  p95_latency_ms: number | null;
  buckets: { start: string; succeeded: number; failed: number }[];
}

export interface TryResult {
  request_id: string;
  status: RequestStatus;
  result: unknown;
  latency_ms: number;
}

export interface GatewayInfo {
  /** Base URL of `falco serve`, for the copyable snippets. */
  public_url: string;
  rate_limit_per_minute: number | null;
  rate_limit_env: string;
}
