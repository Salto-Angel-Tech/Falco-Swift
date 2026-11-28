import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CaseResult } from "@/components/models/ModelWorkspaceContext";
import { RunSummaryDialog } from "./RunSummaryDialog";

const RESULTS: CaseResult[] = [
  {
    name: "angry",
    id: "A",
    state: "refund",
    result: { angry: { type: "noul", noul: 0.9 } },
    error: null,
    ranAt: 0,
  },
  { name: "calm", id: null, state: "thanks", result: null, error: "state is too long", ranAt: 0 },
  { name: "neutral", id: null, state: "ok", result: { angry: { type: "noul", noul: 0.1 } }, error: null, ranAt: 0 },
];

describe("RunSummaryDialog", () => {
  it("counts the cases and the errors of the run", () => {
    render(<RunSummaryDialog open onOpenChange={vi.fn()} results={RESULTS} onView={vi.fn()} />);

    expect(screen.getByRole("dialog", { name: "Run finished" })).toBeInTheDocument();
    expect(screen.getByText("3 cases · 1 with errors")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Answered" })).toHaveTextContent("2");
    expect(screen.getByRole("group", { name: "Errors" })).toHaveTextContent("1");
  });

  it("draws one bar per answer with the model's confidence", () => {
    render(<RunSummaryDialog open onOpenChange={vi.fn()} results={RESULTS} onView={vi.fn()} />);

    expect(screen.getByRole("img", { name: "angry: yes 90.0%" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "angry: no 90.0%" })).toBeInTheDocument();
    expect(screen.getByText("state is too long")).toBeInTheDocument();
  });

  it("opens the run of one case", async () => {
    const onView = vi.fn();
    render(<RunSummaryDialog open onOpenChange={vi.fn()} results={RESULTS} onView={onView} />);

    await userEvent.click(screen.getByRole("button", { name: "View run of calm" }));

    expect(onView).toHaveBeenCalledWith("calm");
  });
});
