import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import type { JobEvent, JobStatus } from "@/api/types";
import { reduceTagEvents } from "@/lib/jobProgress";
import { TagJourney } from "./TagJourney";

const ev = (e: Record<string, unknown>) => ({ ...e, line: 0 }) as JobEvent;

const labelling = [
  ev({ type: "generating", total: 10 }),
  ev({ type: "generated", n: 10, total: 10 }),
  ev({ type: "labelling", pending: 20, already: 3, dataset: "support-v1" }),
  ev({ type: "progress", done: 10, total: 20 }),
];

function renderJourney(events: JobEvent[], status: JobStatus, datasetHref: string | null = null) {
  render(
    <MemoryRouter>
      <TagJourney state={reduceTagEvents(events)} status={status} datasetHref={datasetHref} />
    </MemoryRouter>,
  );
}

describe("TagJourney", () => {
  it("tells where a running job is, with one overall bar", () => {
    renderJourney(labelling, "running");
    expect(screen.getByRole("heading", { name: "Answering questions" })).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Overall progress" })).toHaveAttribute("aria-valuetext", "65%");
    const phases = screen.getByRole("list", { name: "Labelling phases" });
    const active = within(phases).getAllByRole("listitem")[1];
    expect(active).toHaveAttribute("aria-current", "step");
    expect(within(active).getByText("10 of 20 examples")).toBeInTheDocument();
    expect(screen.getByText(/3 examples were already labelled/)).toBeInTheDocument();
  });

  it("celebrates a finished job and links to the dataset", () => {
    renderJourney(
      [...labelling, ev({ type: "done", ok: 19, failed: 1, dataset: "support-v1" })],
      "succeeded",
      "/swift/datasets/support-v1",
    );
    expect(screen.getByRole("heading", { name: "Your dataset is ready" })).toBeInTheDocument();
    expect(screen.getByText(/19 examples labelled/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /open dataset/i })).toHaveAttribute("href", "/swift/datasets/support-v1");
  });

  it("lists failures and warnings", () => {
    renderJourney([...labelling, ev({ type: "failed", error: "rate limited" })], "running");
    expect(screen.getByText("rate limited")).toBeInTheDocument();
  });

  it("says so when the job stopped", () => {
    renderJourney(labelling, "failed");
    expect(screen.getByRole("heading", { name: "Labelling stopped" })).toBeInTheDocument();
  });
});
