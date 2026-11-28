import { describe, expect, it } from "vitest";
import type { GatewayRequest } from "@/api/gatewayTypes";
import {
  ENDPOINT_MODES,
  emptyEndpointForm,
  endpointBody,
  endpointStepErrors,
  expiryDays,
  keyStepErrors,
  requestPhases,
  scopeLabel,
  slugify,
  snippets,
  upsertRequest,
} from "./gateway";

describe("slugify", () => {
  it("turns a name into a URL-safe slug", () => {
    expect(slugify("  Billing Agent (v2)! ")).toBe("billing-agent-v2");
    expect(slugify("Ünïcode Støre")).toBe("unicode-st-re");
    expect(slugify("---")).toBe("");
    expect(slugify("x".repeat(80))).toHaveLength(63);
  });
});

describe("the endpoint wizard", () => {
  it("needs a kind, then a target and mode, then a valid slug", () => {
    const form = emptyEndpointForm();
    expect(endpointStepErrors("kind", form)).toHaveProperty("kind");

    const withKind = { ...form, kind: "graph" as const };
    expect(endpointStepErrors("kind", withKind)).toEqual({});
    expect(endpointStepErrors("target", withKind)).toHaveProperty("target_id");

    const withTarget = { ...withKind, target_id: "g1", mode: "route" as const };
    expect(endpointStepErrors("target", withTarget)).toEqual({});
    expect(endpointStepErrors("settings", { ...withTarget, slug: "Bad Slug" })).toHaveProperty("slug");
    expect(endpointStepErrors("settings", { ...withTarget, slug: "support-router" })).toEqual({});
  });

  it("only offers the modes a kind supports", () => {
    expect(ENDPOINT_MODES.model).toEqual(["decide"]);
    expect(ENDPOINT_MODES.agent).toEqual(["ask"]);
    expect(ENDPOINT_MODES.graph).toEqual(["route", "invoke"]);
  });

  it("rejects a mode that does not belong to the kind", () => {
    const form = { ...emptyEndpointForm(), kind: "agent" as const, target_id: "a1", mode: "route" as const };

    expect(endpointStepErrors("target", form)).toHaveProperty("mode");
  });

  it("builds the request body, keeping the question set only for models", () => {
    const graph = { ...emptyEndpointForm(), kind: "graph" as const, target_id: "g1", mode: "invoke" as const };
    expect(endpointBody({ ...graph, slug: "g", question_set: "default" })).toEqual({
      slug: "g",
      kind: "graph",
      target_id: "g1",
      mode: "invoke",
      config: {},
      enabled: true,
      log_payloads: false,
    });
    const model = { ...emptyEndpointForm(), kind: "model" as const, target_id: "m1", mode: "decide" as const };
    expect(endpointBody({ ...model, slug: "m", question_set: "default" }).config).toEqual({
      question_set: "default",
    });
  });
});

describe("snippets", () => {
  it("call the public URL with a bearer key, in curl, JavaScript and Python", () => {
    const code = snippets({ baseUrl: "https://api.example.com/", slug: "router", mode: "route" });

    expect(code.curl).toContain("https://api.example.com/v1/endpoints/router");
    expect(code.curl).toContain("Authorization: Bearer $FALCO_API_KEY");
    expect(code.curl).toContain('"query"');
    expect(code.javascript).toContain("process.env.FALCO_API_KEY");
    expect(code.python).toContain('os.environ["FALCO_API_KEY"]');
    expect(`${code.curl}${code.javascript}${code.python}`).not.toContain("flk_");
  });

  it("send a state to a model endpoint", () => {
    expect(snippets({ baseUrl: "http://x", slug: "m", mode: "decide" }).curl).toContain('"state"');
  });
});

describe("API keys", () => {
  it("needs a name and, when scoped, at least one endpoint", () => {
    expect(keyStepErrors("name", { name: " ", access: "all", scopes: [], expiry: "never" })).toHaveProperty("name");
    expect(keyStepErrors("access", { name: "ci", access: "some", scopes: [], expiry: "never" })).toHaveProperty(
      "scopes",
    );
    expect(keyStepErrors("access", { name: "ci", access: "some", scopes: ["e1"], expiry: "never" })).toEqual({});
  });

  it("maps the expiry choice to days", () => {
    expect(expiryDays("never")).toBeUndefined();
    expect(expiryDays("30")).toBe(30);
    expect(expiryDays("90")).toBe(90);
  });

  it("describes a key's scope", () => {
    const names = { e1: "router", e2: "sentiment" };
    expect(scopeLabel(["*"], names)).toBe("All endpoints");
    expect(scopeLabel(["e1", "e2"], names)).toBe("router, sentiment");
    expect(scopeLabel(["gone"], names)).toBe("1 deleted endpoint");
  });
});

const row = (overrides: Partial<GatewayRequest>): GatewayRequest => ({
  id: "r1",
  project_id: "default",
  endpoint_id: "e1",
  endpoint_slug: "router",
  token_id: null,
  token_name: null,
  status: "queued",
  is_async: false,
  http_status: null,
  latency_ms: null,
  input_preview: null,
  output_preview: null,
  error: null,
  created_at: "2026-01-01T00:00:00.000000Z",
  started_at: null,
  finished_at: null,
  updated_at: "2026-01-01T00:00:00.000000Z",
  ...overrides,
});

describe("live requests", () => {
  it("upserts a streamed row, newest first, without duplicates", () => {
    const old = row({ id: "a", created_at: "2026-01-01T00:00:00.000000Z" });
    const added = upsertRequest([old], row({ id: "b", created_at: "2026-01-01T00:00:01.000000Z" }));
    expect(added.map((r) => r.id)).toEqual(["b", "a"]);

    const updated = upsertRequest(added, row({ id: "a", status: "succeeded", updated_at: "2026-01-01T00:00:05.000000Z" }));
    expect(updated.map((r) => [r.id, r.status])).toEqual([
      ["b", "queued"],
      ["a", "succeeded"],
    ]);
  });

  it("ignores a stale update of a row", () => {
    const fresh = row({ status: "succeeded", updated_at: "2026-01-01T00:00:05.000000Z" });

    expect(upsertRequest([fresh], row({ status: "running", updated_at: "2026-01-01T00:00:02.000000Z" }))[0].status).toBe(
      "succeeded",
    );
  });

  it("keeps the list bounded", () => {
    const many = Array.from({ length: 5 }, (_, i) => row({ id: `r${i}` }));

    expect(upsertRequest(many, row({ id: "new" }), 3)).toHaveLength(3);
  });

  it("turns a request into its received, running and done phases", () => {
    const done = row({
      status: "failed",
      started_at: "2026-01-01T00:00:01.000000Z",
      finished_at: "2026-01-01T00:00:02.000000Z",
      error: "boom",
    });

    expect(requestPhases(done).map((p) => [p.label, p.state])).toEqual([
      ["Received", "done"],
      ["Running", "done"],
      ["Failed", "failed"],
    ]);
    expect(requestPhases(row({ status: "running", started_at: "x" })).map((p) => p.state)).toEqual([
      "done",
      "active",
      "pending",
    ]);
  });
});
