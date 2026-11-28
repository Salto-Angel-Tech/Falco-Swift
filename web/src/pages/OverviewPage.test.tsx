import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "@/api/client";
import { OverviewPage } from "./OverviewPage";

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <OverviewPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(api, "datasets").mockResolvedValue({ questions: [], data: [], states: [], cases: [] });
  vi.spyOn(api, "datasetSummaries").mockResolvedValue([]);
  vi.spyOn(api, "data").mockResolvedValue({
    dataset: "default",
    exists: false,
    rows: 0,
    usable: 0,
    states: 0,
    questions: {},
    sample: [],
  });
  vi.spyOn(api, "models").mockResolvedValue([]);
  vi.spyOn(api, "activeModel").mockResolvedValue({ active: null });
  vi.spyOn(api, "jobs").mockResolvedValue([]);
  vi.spyOn(api.adk, "agents").mockResolvedValue([]);
  vi.spyOn(api.adk, "graphs").mockResolvedValue([]);
});

describe("OverviewPage", () => {
  it("sends a first-time user to write questions", async () => {
    renderPage();

    expect(await screen.findByRole("heading", { name: "Write questions", level: 2 })).toBeInTheDocument();
    expect(screen.getByText("0 of 7 done")).toBeInTheDocument();
  });

  it("picks the next step from the project's data", async () => {
    vi.spyOn(api, "datasets").mockResolvedValue({
      questions: ["support"],
      data: ["support-v1"],
      states: [],
      cases: [],
    });
    vi.spyOn(api, "datasetSummaries").mockResolvedValue([
      { name: "support-v1", rows: 10, usable: 8, states: 10, questions: {} },
    ]);
    renderPage();

    expect(await screen.findByRole("heading", { name: "Train a model", level: 2 })).toBeInTheDocument();
    expect(screen.getByText("2 of 7 done")).toBeInTheDocument();
  });

  it("counts question and case sets with any name, not only default", async () => {
    vi.spyOn(api, "datasets").mockResolvedValue({
      questions: ["billing", "support"],
      data: [],
      states: [],
      cases: ["smoke"],
    });
    renderPage();

    expect(await screen.findByText("2 question sets")).toBeInTheDocument();
    expect(screen.getByText("1 case set")).toBeInTheDocument();
  });

  it("opens the active model's Tests tab from the evaluate step", async () => {
    vi.spyOn(api, "models").mockResolvedValue([
      { folder: "models/p/old", name: "old" } as never,
      { folder: "models/p/m1", name: "m1" } as never,
    ]);
    vi.spyOn(api, "activeModel").mockResolvedValue({
      active: { folder: "models/p/m1", device: "cpu", max_len: 256, temperature: 1 },
    });
    renderPage();

    const links = await screen.findAllByRole("link", { name: /evaluate a model/i });
    expect(links.map((link) => link.getAttribute("href"))).toContain(
      "/swift/models/m1/tests",
    );
  });

  it("keeps working when the agent gateway is down", async () => {
    vi.spyOn(api.adk, "agents").mockRejectedValue(new ApiError(503, "gateway down"));
    vi.spyOn(api.adk, "graphs").mockRejectedValue(new ApiError(503, "gateway down"));
    renderPage();

    expect(await screen.findByRole("heading", { name: "Write questions", level: 2 })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /one decision, the right agent/i, level: 2 })).toBeInTheDocument();
  });

  it("shows the live status and the glossary", async () => {
    renderPage();

    expect(await screen.findByRole("heading", { name: /live status/i })).toBeInTheDocument();
    expect(screen.getByText("Glossary")).toBeInTheDocument();
  });
});
