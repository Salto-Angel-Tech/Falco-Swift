import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api, detailMessage, getApiProject, jobEventsUrl, setApiProject } from "./client";

function respond(status: number, body: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("detailMessage", () => {
  it("returns a string detail unchanged", () => {
    expect(detailMessage("no model loaded")).toBe("no model loaded");
  });

  it("joins a per-name error object", () => {
    expect(detailMessage({ a: "a is not a valid question", b: "bad" })).toBe(
      "a: a is not a valid question; b: bad",
    );
  });

  it("formats FastAPI validation error lists", () => {
    const detail = [{ loc: ["body", "state"], msg: "Field required", type: "missing" }];
    expect(detailMessage(detail)).toBe("body.state: Field required");
  });

  it("falls back for unknown shapes", () => {
    expect(detailMessage(null)).toBe("request failed");
  });
});

describe("api client", () => {
  afterEach(() => vi.restoreAllMocks());

  it("parses JSON on success", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(respond(200, { active: null }));
    await expect(api.activeModel()).resolves.toEqual({ active: null });
    expect(fetchMock).toHaveBeenCalledWith("/api/models/active", expect.any(Object));
  });

  it("maps a string detail to an ApiError with status", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      respond(409, { detail: "a train job is already running" }),
    );
    const error = await api.startJob("train", {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(409);
    expect((error as ApiError).message).toBe("a train job is already running");
    expect((error as ApiError).fieldErrors).toBeNull();
  });

  it("exposes per-question field errors from a 400 object detail", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      respond(400, { detail: { urgent: "urgent is not a valid question" } }),
    );
    const error = (await api
      .saveQuestions("default", {})
      .catch((e: unknown) => e)) as ApiError;
    expect(error.status).toBe(400);
    expect(error.fieldErrors).toEqual({ urgent: "urgent is not a valid question" });
  });

  it("handles a non-JSON error body", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("Internal Server Error", { status: 500 }),
    );
    const error = (await api.meta().catch((e: unknown) => e)) as ApiError;
    expect(error.status).toBe(500);
    expect(error.message).toBe("Internal Server Error");
  });

  it("encodes query parameters and sends JSON bodies", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(respond(200, {}));
    await api.putCase("my_cases", "case_1", { id: "x", state: "hi" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/cases/case_1?set=my_cases");
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(String(init?.body))).toEqual({ id: "x", state: "hi" });
  });

  it("addresses datasets by name", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() => Promise.resolve(respond(200, {})));
    await api.questions("support");
    await api.saveQuestions("support", {});
    await api.data("labelled");
    await api.cases("smoke");
    await api.deleteCase("smoke", "c1");
    await api.datasets();
    const urls = fetchMock.mock.calls.map(([url]) => url);
    expect(urls).toEqual([
      "/api/questions?set=support",
      "/api/questions?set=support",
      "/api/data?dataset=labelled",
      "/api/cases?set=smoke",
      "/api/cases/c1?set=smoke",
      "/api/datasets",
    ]);
  });

  it("reads every dataset summary and deletes a model by name", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() => Promise.resolve(respond(200, [])));
    await api.datasetSummaries();
    await api.deleteModel("model s1");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/datasets/summary");
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe("/api/models/model%20s1");
    expect(init?.method).toBe("DELETE");
  });

  it("sends the case and question set names to evaluate", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(respond(200, []));
    await api.evaluate("smoke", "support");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/evaluate");
    expect(JSON.parse(String(init?.body))).toEqual({ cases_set: "smoke", question_set: "support" });
  });

  it("can evaluate only some cases", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(respond(200, []));
    await api.evaluate("smoke", "support", ["c1"]);
    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(String(init?.body))).toEqual({
      cases_set: "smoke",
      question_set: "support",
      case_names: ["c1"],
    });
  });
});

describe("api.adk", () => {
  afterEach(() => vi.restoreAllMocks());

  function mockFetch(status = 200, body: unknown = {}) {
    return vi.spyOn(globalThis, "fetch").mockImplementation(async () => respond(status, body));
  }

  function call(fetchMock: ReturnType<typeof mockFetch>, index = 0) {
    const [url, init] = fetchMock.mock.calls[index];
    return { url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined };
  }

  it("lists providers under /api/adk", async () => {
    const fetchMock = mockFetch(200, { chat: [], embedding: [], node_kinds: [], max_router_options: 20 });
    await api.adk.providers();
    expect(call(fetchMock)).toMatchObject({ url: "/api/adk/providers", method: "GET" });
  });

  it("creates, replaces and deletes agents", async () => {
    const fetchMock = mockFetch(200, {});
    const body = {
      name: "billing",
      description: "Billing questions",
      provider: "openai",
      model: "gpt-x",
      system_prompt: "",
      base_url: null,
      api_key_env: null,
      embedding_provider: "local" as const,
      embedding_model: null,
      top_k: 4,
    };
    await api.adk.createAgent(body);
    await api.adk.updateAgent("a 1", body);
    expect(call(fetchMock, 0)).toEqual({ url: "/api/adk/agents", method: "POST", body });
    expect(call(fetchMock, 1)).toEqual({ url: "/api/adk/agents/a%201", method: "PUT", body });

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(api.adk.deleteAgent("a1")).resolves.toBeUndefined();
    expect(call(fetchMock, 2)).toMatchObject({ url: "/api/adk/agents/a1", method: "DELETE" });
  });

  it("sets and clears the write-only API key", async () => {
    const fetchMock = mockFetch(200, { has_api_key: true });
    await expect(api.adk.setAgentKey("a1", "sk-secret")).resolves.toEqual({ has_api_key: true });
    await api.adk.clearAgentKey("a1");
    expect(call(fetchMock, 0)).toEqual({
      url: "/api/adk/agents/a1/api-key",
      method: "PUT",
      body: { api_key: "sk-secret" },
    });
    expect(call(fetchMock, 1)).toMatchObject({ url: "/api/adk/agents/a1/api-key", method: "DELETE" });
  });

  it("manages documents and searches an agent's knowledge base", async () => {
    const fetchMock = mockFetch(200, { results: [] });
    await api.adk.documents("a1");
    await api.adk.addDocument("a1", { name: "faq.md", text: "hello" });
    await api.adk.deleteDocument("a1", "d1");
    await api.adk.search("a1", "refund", 3);
    expect(call(fetchMock, 0)).toMatchObject({ url: "/api/adk/agents/a1/documents", method: "GET" });
    expect(call(fetchMock, 1)).toEqual({
      url: "/api/adk/agents/a1/documents",
      method: "POST",
      body: { name: "faq.md", text: "hello" },
    });
    expect(call(fetchMock, 2)).toMatchObject({ url: "/api/adk/agents/a1/documents/d1", method: "DELETE" });
    expect(call(fetchMock, 3)).toEqual({
      url: "/api/adk/agents/a1/search",
      method: "POST",
      body: { query: "refund", top_k: 3 },
    });
  });

  it("omits top_k from a search when not given", async () => {
    const fetchMock = mockFetch(200, { results: [] });
    await api.adk.search("a1", "refund");
    expect(call(fetchMock).body).toEqual({ query: "refund" });
  });

  it("saves, validates, routes and invokes graphs", async () => {
    const fetchMock = mockFetch(200, {});
    const graph = { name: "main", nodes: [], edges: [] };
    await api.adk.graphs();
    await api.adk.graph("g1");
    await api.adk.createGraph(graph);
    await api.adk.updateGraph("g1", graph);
    await api.adk.validateGraph(graph);
    await api.adk.route("g1", "where is my refund?");
    await api.adk.invoke("g1", "where is my refund?");
    expect(fetchMock.mock.calls.map((_, i) => [call(fetchMock, i).method, call(fetchMock, i).url])).toEqual([
      ["GET", "/api/adk/graphs"],
      ["GET", "/api/adk/graphs/g1"],
      ["POST", "/api/adk/graphs"],
      ["PUT", "/api/adk/graphs/g1"],
      ["POST", "/api/adk/graphs/validate"],
      ["POST", "/api/adk/graphs/g1/route"],
      ["POST", "/api/adk/graphs/g1/invoke"],
    ]);
    expect(call(fetchMock, 5).body).toEqual({ query: "where is my refund?" });
    expect(call(fetchMock, 6).body).toEqual({ query: "where is my refund?", max_tokens: 1024 });
  });

  it("surfaces a 409 when no model is loaded", async () => {
    mockFetch(409, { detail: "no model loaded" });
    const error = (await api.adk.route("g1", "hi").catch((e: unknown) => e)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(409);
  });
});

describe("projects", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setApiProject("default");
  });

  function mockFetch(body: unknown = {}) {
    return vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() => Promise.resolve(respond(200, body)));
  }

  it("uses the plain /api routes for the default project", async () => {
    const fetchMock = mockFetch();
    expect(getApiProject()).toBe("default");
    await api.datasets();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/datasets");
  });

  it("prefixes every project scoped route with the current project", async () => {
    const fetchMock = mockFetch();
    setApiProject("acme");

    await api.questions("support");
    await api.adk.agents();
    await api.startJob("train", {});

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/projects/acme/questions?set=support",
      "/api/projects/acme/adk/agents",
      "/api/projects/acme/jobs",
    ]);
    expect(jobEventsUrl("j1", 3)).toBe("/api/projects/acme/jobs/j1/events?offset=3");
  });

  it("manages projects at /api/projects whatever the current project is", async () => {
    const fetchMock = mockFetch();
    setApiProject("acme");

    await api.projects.list();
    await api.projects.create({ id: "beta", name: "Beta" });
    await api.projects.get("beta");
    await api.projects.updateSettings("beta", { max_len: 256 });

    const calls = fetchMock.mock.calls.map(([url, init]) => [init?.method, url]);
    expect(calls).toEqual([
      ["GET", "/api/projects"],
      ["POST", "/api/projects"],
      ["GET", "/api/projects/beta"],
      ["PATCH", "/api/projects/beta/settings"],
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ id: "beta", name: "Beta" });
  });
});

describe("model catalog", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setApiProject("default");
  });

  it("reads the global catalog whatever the current project is", async () => {
    const body = { kind: "chat", provider: "openai", models: [], default: "gpt-5", live: false, warning: null };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(respond(200, body)));
    setApiProject("acme");

    await expect(api.modelCatalog("chat", "openai")).resolves.toEqual(body);
    await api.modelCatalog("encoder");
    await api.modelCatalog("embedding", "gemini", true);

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/models/catalog?kind=chat&provider=openai",
      "/api/models/catalog?kind=encoder",
      "/api/models/catalog?kind=embedding&provider=gemini&refresh=true",
    ]);
  });
});
