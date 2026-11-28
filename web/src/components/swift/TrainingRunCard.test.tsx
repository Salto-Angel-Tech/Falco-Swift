import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import type { Job } from "@/api/types";
import { TrainingRunCard } from "./TrainingRunCard";

const job: Job = {
  id: "train-20261127-1",
  kind: "train",
  params: { dataset: "support-v1", output: "models/default/model_s1", base: "distilbert", epochs: 3 },
  argv: [],
  status: "succeeded",
  returncode: 0,
  started_at: "2026-11-27T10:00:00Z",
  ended_at: "2026-11-27T10:05:30Z",
  error: null,
  interrupted: false,
  line_count: 12,
};

function renderCard(overrides: Partial<Job> = {}, epoch?: { current: number; total: number }) {
  return render(
    <MemoryRouter>
      <ul>
        <TrainingRunCard job={{ ...job, ...overrides }} epoch={epoch} />
      </ul>
    </MemoryRouter>,
  );
}

describe("TrainingRunCard", () => {
  it("shows the status, dataset, output, base encoder and duration", () => {
    renderCard();

    expect(screen.getByText("succeeded")).toBeInTheDocument();
    expect(screen.getByText("support-v1")).toBeInTheDocument();
    expect(screen.getByText("models/default/model_s1")).toBeInTheDocument();
    expect(screen.getByText("distilbert")).toBeInTheDocument();
    expect(screen.getByText("5m 30s")).toBeInTheDocument();
  });

  it("links to the run's page", () => {
    renderCard();

    expect(screen.getByRole("link", { name: /support-v1/i })).toHaveAttribute(
      "href",
      "/swift/training/train-20261127-1",
    );
  });

  it("shows the epoch of a running job", () => {
    renderCard({ status: "running", ended_at: null }, { current: 2, total: 3 });

    expect(screen.getByText("epoch 2/3")).toBeInTheDocument();
  });

  it("hides the epoch once the job has ended", () => {
    renderCard({}, { current: 3, total: 3 });

    expect(screen.queryByText(/epoch 3\/3/)).not.toBeInTheDocument();
  });
});
