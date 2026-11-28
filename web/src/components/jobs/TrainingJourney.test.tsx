import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { JobEvent } from "@/api/types";
import { reduceTrainEvents } from "@/lib/jobProgress";
import { TrainingJourney } from "./TrainingJourney";

const ev = (e: Record<string, unknown>) => ({ ...e, line: 0 }) as JobEvent;

const midRun = reduceTrainEvents([
  ev({ type: "device", device: "cpu", train: 900, validation: 100 }),
  ev({ type: "step", epoch: 1, step: 10, total: 10, loss: 1.2 }),
  ev({ type: "epoch", epoch: 1, loss: 0.9, accuracy: 0.72, ece: 0.05 }),
  ev({ type: "step", epoch: 2, step: 5, total: 10, loss: 0.8 }),
]);

function renderJourney(props: Partial<Parameters<typeof TrainingJourney>[0]> = {}) {
  return render(
    <MemoryRouter>
      <TrainingJourney state={midRun} epochsPlanned={3} status="running" {...props} />
    </MemoryRouter>,
  );
}

describe("TrainingJourney", () => {
  it("marks the active phase and shows the overall percent and round", () => {
    renderJourney();

    const active = screen.getByRole("listitem", { current: "step" });
    expect(within(active).getByText("Training")).toBeInTheDocument();
    expect(within(active).getByText("Round 2 of 3")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: /overall progress/i })).toBeInTheDocument();
    expect(screen.getByText("50%")).toBeInTheDocument();
    expect(screen.getByText("Round 2 of 3", { selector: "p *, p" })).toBeInTheDocument();
  });

  it("shows friendly stats: accuracy, loss trend and examples", () => {
    renderJourney();

    expect(screen.getByText("72.0%")).toBeInTheDocument();
    expect(screen.getByText("Improving")).toBeInTheDocument();
    expect(screen.getByText("900")).toBeInTheDocument();
  });

  it("keeps the charts collapsed until asked", async () => {
    const user = userEvent.setup();
    renderJourney();

    const toggle = screen.getByRole("button", { name: /show charts/i });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Training loss · per step")).not.toBeInTheDocument();
    await user.click(toggle);
    expect(screen.getByText("Training loss · per step")).toBeInTheDocument();
  });

  it("celebrates a finished run with a link to the model", () => {
    renderJourney({
      state: { ...midRun, finalPath: "models/default/model_s1" },
      status: "succeeded",
      modelHref: "/swift/models/model_s1",
    });

    expect(screen.getByText("Your model is ready")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /open model/i })).toHaveAttribute("href", "/swift/models/model_s1");
    expect(screen.getByText("100%")).toBeInTheDocument();
  });

  it("explains a failed run", () => {
    renderJourney({ status: "failed" });

    expect(screen.getByText("Training stopped")).toBeInTheDocument();
    expect(screen.getByRole("listitem", { current: "step" })).toHaveTextContent(/failed/i);
  });
});

// ---------- JobPanel: the terminal stays out of the way for train jobs ----------

vi.mock("@/hooks/useJobStream", () => ({
  useJobStream: () => ({
    events: [
      { type: "device", device: "cpu", train: 900, validation: 100, line: 0 },
      { type: "step", epoch: 1, step: 5, total: 10, loss: 1.2, line: 1 },
    ],
    lines: ["raw log line 1"],
    status: null,
    returncode: null,
  }),
}));

vi.mock("@/hooks/queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/queries")>();
  return {
    ...actual,
    useJob: () => ({
      data: {
        id: "train-1",
        kind: "train",
        params: { dataset: "default", epochs: 2, output: "model_s1" },
        argv: ["falco", "train", "--epochs=2"],
        status: "running",
        returncode: null,
        started_at: null,
        ended_at: null,
        error: null,
        interrupted: false,
        line_count: 1,
      },
      error: null,
    }),
    useCancelJob: () => ({ mutate: vi.fn(), isPending: false }),
  };
});

describe("JobPanel for a train job", () => {
  it("shows the journey and hides the command and log behind Technical details", async () => {
    const { JobPanel } = await import("./JobPanel");
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <JobPanel jobId="train-1" />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByRole("list", { name: /training phases/i })).toBeInTheDocument();
    const details = screen.getByRole("button", { name: /technical details/i });
    expect(details).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("raw log line 1")).not.toBeInTheDocument();

    await user.click(details);
    expect(screen.getByText("raw log line 1")).toBeInTheDocument();
    expect(screen.getByText("falco train --epochs=2")).toBeInTheDocument();
  });
});
