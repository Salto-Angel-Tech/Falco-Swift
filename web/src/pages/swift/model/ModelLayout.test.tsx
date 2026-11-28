import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/api/client";
import type { ModelEntry } from "@/api/types";
import { ConfirmProvider } from "@/components/common/ConfirmProvider";
import { ModelChatPage } from "./ModelChatPage";
import { ModelLayout } from "./ModelLayout";
import { ModelSettingsPage } from "./ModelSettingsPage";
import { ModelSummaryPage } from "./ModelSummaryPage";
import { ModelTestsPage } from "./ModelTestsPage";

const MODEL: ModelEntry = {
  folder: "models/p/m1",
  name: "m1",
  base: "bert-base",
  config: { max_len: 128, pooling: "mean", temperature: 1.2 },
  metrics: { accuracy: 0.9, ece: 0.031, loss: 0.2, epochs: 3 },
  complete: true,
  mtime: 1_700_000_000,
  active: true,
};

function Location() {
  const { pathname, search } = useLocation();
  return <output aria-label="location">{`${pathname}${search}`}</output>;
}

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ConfirmProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/swift/models" element={<p>Every model</p>} />
            <Route path="/swift/models/:name" element={<ModelLayout />}>
              <Route index element={<ModelSummaryPage />} />
              <Route path="chat" element={<ModelChatPage />} />
              <Route path="tests" element={<ModelTestsPage />} />
              <Route path="settings" element={<ModelSettingsPage />} />
            </Route>
          </Routes>
          <Location />
        </MemoryRouter>
      </ConfirmProvider>
    </QueryClientProvider>,
  );
}

const location = () => screen.getByRole("status", { name: "location" }).textContent;

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(api, "models").mockResolvedValue([MODEL]);
  vi.spyOn(api, "activeModel").mockResolvedValue({
    active: { folder: MODEL.folder, device: "cpu", max_len: 128, temperature: 1.2 },
  });
  vi.spyOn(api, "jobs").mockResolvedValue([]);
  vi.spyOn(api, "datasets").mockResolvedValue({ questions: ["default"], data: [], states: [], cases: ["default"] });
  vi.spyOn(api, "questions").mockResolvedValue({
    set: "default",
    questions: { angry: { type: "noul", instructions: "Is the user angry?" } },
  });
  vi.spyOn(api, "cases").mockResolvedValue([{ name: "refund", id: null, state: "I want a refund" }]);
  vi.spyOn(api, "decide").mockResolvedValue({
    angry: { type: "noul", noul: 0.9, distribution: { sí: 0.9, no: 0.1 }, confidence: 0.5 },
  });
});

describe("ModelLayout", () => {
  it("opens on the summary with the model's key metrics", async () => {
    renderAt("/swift/models/m1");

    expect(await screen.findByRole("heading", { name: "m1" })).toBeInTheDocument();
    expect(screen.getByText("90.0%")).toBeInTheDocument();
    const sections = screen.getByRole("navigation", { name: "Model sections" });
    expect(within(sections).getByRole("link", { name: "Summary" })).toHaveAttribute("aria-current", "page");
  });

  it("says so when there is no such model", async () => {
    renderAt("/swift/models/nope");

    expect(await screen.findByText(/There is no model called nope/)).toBeInTheDocument();
  });

  it.each([
    ["evaluate", "/swift/models/m1/tests"],
    ["playground", "/swift/models/m1/chat"],
  ])("redirects the old ?tab=%s link to its tab", async (tab, path) => {
    renderAt(`/swift/models/m1?tab=${tab}`);

    await waitFor(() => expect(location()).toBe(path));
  });
});

describe("ModelChatPage", () => {
  it("sends the message on Enter and shows the model's answer", async () => {
    renderAt("/swift/models/m1/chat");
    const composer = await screen.findByRole("textbox", { name: "Message" });
    await waitFor(() => expect(screen.getByText(/Answers 1 question/)).toBeInTheDocument());

    await userEvent.type(composer, "I was charged twice{Enter}");

    const thread = screen.getByRole("log", { name: "Conversation" });
    expect(await within(thread).findByText("conf. 50.0%")).toBeInTheDocument();
    expect(within(thread).getByText("I was charged twice")).toBeInTheDocument();
    expect(api.decide).toHaveBeenCalledWith("I was charged twice", {
      angry: { type: "noul", instructions: "Is the user angry?" },
    });
    expect(composer).toHaveValue("");
  });

  it("adds a new line on Shift+Enter instead of sending", async () => {
    renderAt("/swift/models/m1/chat");
    const composer = await screen.findByRole("textbox", { name: "Message" });

    await userEvent.type(composer, "first{Shift>}{Enter}{/Shift}second");

    expect(composer).toHaveValue("first\nsecond");
    expect(api.decide).not.toHaveBeenCalled();
  });

  it("keeps the conversation when switching tabs", async () => {
    renderAt("/swift/models/m1/chat");
    const composer = await screen.findByRole("textbox", { name: "Message" });
    await waitFor(() => expect(screen.getByText(/Answers 1 question/)).toBeInTheDocument());
    await userEvent.type(composer, "keep me{Enter}");
    expect(await screen.findByText("conf. 50.0%")).toBeInTheDocument();

    const sections = screen.getByRole("navigation", { name: "Model sections" });
    await userEvent.click(within(sections).getByRole("link", { name: "Settings" }));
    expect(await screen.findByRole("heading", { name: "Danger zone" })).toBeInTheDocument();
    await userEvent.click(within(sections).getByRole("link", { name: "Chat" }));

    expect(await screen.findByText("keep me")).toBeInTheDocument();
    expect(screen.getByText("conf. 50.0%")).toBeInTheDocument();
  });

  it("shows a failed answer in the thread", async () => {
    vi.spyOn(api, "decide").mockRejectedValue(new Error("model exploded"));
    renderAt("/swift/models/m1/chat");
    const composer = await screen.findByRole("textbox", { name: "Message" });
    await waitFor(() => expect(screen.getByText(/Answers 1 question/)).toBeInTheDocument());

    await userEvent.type(composer, "hello{Enter}");

    expect(await screen.findByText("model exploded")).toBeInTheDocument();
  });

  it("asks to load the model before chatting with it", async () => {
    vi.spyOn(api, "models").mockResolvedValue([{ ...MODEL, active: false }]);
    vi.spyOn(api, "activeModel").mockResolvedValue({ active: null });
    renderAt("/swift/models/m1/chat");

    expect(await screen.findByText(/Load m1 to chat with it/)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeDisabled();
  });
});

describe("ModelTestsPage", () => {
  it("runs every case and sums the run up", async () => {
    vi.spyOn(api, "evaluate").mockResolvedValue([
      {
        name: "refund",
        id: null,
        state: "I want a refund",
        result: { angry: { type: "noul", noul: 0.9 } },
        error: null,
      },
    ]);
    renderAt("/swift/models/m1/tests");
    await screen.findByRole("listitem", { name: "refund" });

    await userEvent.click(screen.getByRole("button", { name: "Run all" }));

    const summary = await screen.findByRole("dialog", { name: "Run finished" });
    expect(within(summary).getByText("1 case · 0 with errors")).toBeInTheDocument();
    expect(api.evaluate).toHaveBeenCalledWith("default", "default", ["refund"]);
    await userEvent.click(within(summary).getByRole("button", { name: "View run of refund" }));
    expect(await screen.findByRole("dialog", { name: "refund" })).toBeInTheDocument();
  });
});

describe("ModelSettingsPage", () => {
  it("lists the chat questions and keeps the active model from being deleted", async () => {
    renderAt("/swift/models/m1/settings");

    expect(await screen.findByText("Is the user angry?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete model" })).toBeDisabled();
  });
});
