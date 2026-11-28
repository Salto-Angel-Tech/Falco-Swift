import type {
  EndpointKind,
  EndpointMode,
  GatewayEndpointBody,
  GatewayRequest,
  RequestStatus,
} from "@/api/gatewayTypes";

/** The modes each kind supports, the first being the default (mirrors falco.gateway). */
export const ENDPOINT_MODES: Record<EndpointKind, EndpointMode[]> = {
  model: ["decide"],
  agent: ["ask"],
  graph: ["route", "invoke"],
};

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const SLUG_MAX = 63;

/** A URL-safe slug (a-z, 0-9, -) from any name. */
export function slugify(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX)
    .replace(/-+$/, "");
}

export function isSlug(value: string): boolean {
  return SLUG.test(value);
}

// ---------- endpoint wizard ----------

export type EndpointStepId = "kind" | "target" | "settings" | "review";
export const ENDPOINT_STEPS: EndpointStepId[] = ["kind", "target", "settings", "review"];

export interface EndpointFormValues {
  kind: EndpointKind | null;
  target_id: string;
  mode: EndpointMode | null;
  question_set: string;
  slug: string;
  enabled: boolean;
  log_payloads: boolean;
}

export function emptyEndpointForm(): EndpointFormValues {
  return {
    kind: null,
    target_id: "",
    mode: null,
    question_set: "",
    slug: "",
    enabled: true,
    log_payloads: false,
  };
}

export function endpointStepErrors(step: EndpointStepId, form: EndpointFormValues): Record<string, string> {
  const errors: Record<string, string> = {};
  if (step === "kind" && !form.kind) errors.kind = "Choose what to expose.";
  if (step === "target") {
    if (!form.target_id) errors.target_id = "Choose which one to expose.";
    if (!form.mode || !form.kind || !ENDPOINT_MODES[form.kind].includes(form.mode)) {
      errors.mode = "Choose how it answers.";
    }
  }
  if (step === "settings" && !isSlug(form.slug)) {
    errors.slug = "Use 1-63 lowercase letters, digits and dashes, starting with a letter or digit.";
  }
  return errors;
}

export function endpointBody(form: EndpointFormValues): GatewayEndpointBody {
  if (!form.kind || !form.mode) throw new Error("the endpoint form is incomplete");
  return {
    slug: form.slug,
    kind: form.kind,
    target_id: form.target_id,
    mode: form.mode,
    config: form.kind === "model" && form.question_set ? { question_set: form.question_set } : {},
    enabled: form.enabled,
    log_payloads: form.log_payloads,
  };
}

// ---------- snippets ----------

/** An example body per mode, for snippets and the "Try it" panel. */
export const EXAMPLE_BODIES: Record<EndpointMode, Record<string, unknown>> = {
  decide: { state: "My order never arrived and nobody answers" },
  route: { query: "I want a refund" },
  invoke: { query: "I want a refund", max_tokens: 512 },
  ask: { query: "How long do refunds take?", max_tokens: 512 },
};

export interface SnippetInput {
  baseUrl: string;
  slug: string;
  mode: EndpointMode;
}

/** Ready-to-copy calls; the key is read from FALCO_API_KEY, never written into the code. */
export function snippets({ baseUrl, slug, mode }: SnippetInput): Record<"curl" | "javascript" | "python", string> {
  const url = `${baseUrl.replace(/\/+$/, "")}/v1/endpoints/${slug}`;
  const body = JSON.stringify(EXAMPLE_BODIES[mode]);
  const pretty = JSON.stringify(EXAMPLE_BODIES[mode], null, 2);
  return {
    curl: [
      `curl -X POST "${url}" \\`,
      `  -H "Authorization: Bearer $FALCO_API_KEY" \\`,
      `  -H "Content-Type: application/json" \\`,
      `  -d '${body}'`,
    ].join("\n"),
    javascript: [
      `const response = await fetch("${url}", {`,
      `  method: "POST",`,
      `  headers: {`,
      "    Authorization: `Bearer ${process.env.FALCO_API_KEY}`,",
      `    "Content-Type": "application/json",`,
      `  },`,
      `  body: JSON.stringify(${pretty.replace(/\n/g, "\n  ")}),`,
      `});`,
      `const { result } = await response.json();`,
    ].join("\n"),
    python: [
      `import os`,
      `import requests`,
      ``,
      `response = requests.post(`,
      `    "${url}",`,
      `    headers={"Authorization": f"Bearer {os.environ["FALCO_API_KEY"]}"},`,
      `    json=${pythonLiteral(EXAMPLE_BODIES[mode])},`,
      `    timeout=60,`,
      `)`,
      `print(response.json()["result"])`,
    ].join("\n"),
  };
}

function pythonLiteral(value: Record<string, unknown>): string {
  const entries = Object.entries(value).map(([k, v]) => `"${k}": ${JSON.stringify(v)}`);
  return `{${entries.join(", ")}}`;
}

// ---------- API keys ----------

export type KeyStepId = "name" | "access" | "expiry";
export const KEY_STEPS: KeyStepId[] = ["name", "access", "expiry"];
export type KeyExpiry = "never" | "30" | "90";

export interface KeyFormValues {
  name: string;
  access: "all" | "some";
  scopes: string[];
  expiry: KeyExpiry;
}

export function emptyKeyForm(): KeyFormValues {
  return { name: "", access: "all", scopes: [], expiry: "90" };
}

export function keyStepErrors(step: KeyStepId, form: KeyFormValues): Record<string, string> {
  const errors: Record<string, string> = {};
  if (step === "name" && !form.name.trim()) errors.name = "Give the key a name.";
  if (step === "name" && form.name.trim().length > 100) errors.name = "Use at most 100 characters.";
  if (step === "access" && form.access === "some" && form.scopes.length === 0) {
    errors.scopes = "Pick at least one endpoint.";
  }
  return errors;
}

export function expiryDays(expiry: KeyExpiry): number | undefined {
  return expiry === "never" ? undefined : Number(expiry);
}

/** "All endpoints", or the slugs a key may call (deleted endpoints are counted). */
export function scopeLabel(scopes: string[], slugs: Record<string, string>): string {
  if (scopes.includes("*")) return "All endpoints";
  const known = scopes.filter((id) => slugs[id]).map((id) => slugs[id]);
  const gone = scopes.length - known.length;
  const parts = [...known];
  if (gone) parts.push(`${gone} deleted endpoint${gone === 1 ? "" : "s"}`);
  return parts.join(", ");
}

// ---------- requests ----------

export const MAX_LIVE_ROWS = 200;

/** Insert or replace a streamed row, newest first; an older version never wins. */
export function upsertRequest(
  rows: GatewayRequest[],
  incoming: GatewayRequest,
  limit = MAX_LIVE_ROWS,
): GatewayRequest[] {
  const current = rows.find((r) => r.id === incoming.id);
  if (current && current.updated_at > incoming.updated_at) return rows;
  const next = current
    ? rows.map((r) => (r.id === incoming.id ? incoming : r))
    : [incoming, ...rows].sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
  return next.slice(0, limit);
}

export type PhaseState = "done" | "active" | "pending" | "failed";

export interface RequestPhase {
  label: string;
  at: string | null;
  state: PhaseState;
}

/** Received → Running → Succeeded/Failed, for the request timeline. */
export function requestPhases(request: GatewayRequest): RequestPhase[] {
  const finished = request.status === "succeeded" || request.status === "failed";
  return [
    { label: "Received", at: request.created_at, state: "done" },
    {
      label: "Running",
      at: request.started_at,
      state: finished || request.started_at ? (finished ? "done" : "active") : "pending",
    },
    {
      label: request.status === "failed" ? "Failed" : "Succeeded",
      at: request.finished_at,
      state: request.status === "failed" ? "failed" : request.status === "succeeded" ? "done" : "pending",
    },
  ];
}

export const REQUEST_STATUSES: RequestStatus[] = ["queued", "running", "succeeded", "failed"];

/** Milliseconds as a short label ("12 ms", "1.4 s"). */
export function formatLatency(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/** A server timestamp ("...Z") as a local date and time. */
export function formatStamp(stamp: string | null | undefined): string {
  if (!stamp) return "—";
  const date = new Date(stamp);
  return Number.isNaN(date.getTime()) ? stamp : date.toLocaleString();
}
