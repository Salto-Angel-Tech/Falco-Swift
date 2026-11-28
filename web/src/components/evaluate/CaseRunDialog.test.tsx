import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Case } from "@/api/types";
import type { CaseResult } from "@/components/models/ModelWorkspaceContext";
import { CaseRunDialog, type CaseRunDialogProps } from "./CaseRunDialog";

const CASE: Case = { name: "angry", id: "A", state: { message: "I want a refund NOW" } };

const RESULT: CaseResult = {
  ...CASE,
  result: { angry: { type: "noul", noul: 0.9, distribution: { sí: 0.9, no: 0.1 }, confidence: 0.5 } },
  error: null,
  ranAt: Date.UTC(2026, 0, 1, 12),
};

function renderDialog(overrides: Partial<CaseRunDialogProps> = {}) {
  const props: CaseRunDialogProps = {
    item: CASE,
    result: RESULT,
    open: true,
    onOpenChange: vi.fn(),
    running: false,
    canRun: true,
    onRunAgain: vi.fn(),
    ...overrides,
  };
  render(<CaseRunDialog {...props} />);
  return props;
}

describe("CaseRunDialog", () => {
  it("shows the full state and the model's answers", () => {
    renderDialog();

    expect(screen.getByRole("dialog", { name: "angry" })).toBeInTheDocument();
    expect(screen.getByText(/"message": "I want a refund NOW"/)).toBeInTheDocument();
    expect(screen.getByText("conf. 50.0%")).toBeInTheDocument();
    expect(screen.getByText(/^Ran /)).toBeInTheDocument();
  });

  it("shows the error of a failed run", () => {
    renderDialog({ result: { ...RESULT, result: null, error: "state is too long" } });

    expect(screen.getByText("state is too long")).toBeInTheDocument();
  });

  it("runs the case again", async () => {
    const props = renderDialog();

    await userEvent.click(screen.getByRole("button", { name: "Run again" }));

    expect(props.onRunAgain).toHaveBeenCalledTimes(1);
  });

  it("blocks running again while the case runs", () => {
    renderDialog({ running: true });

    expect(screen.getByRole("button", { name: /running/i })).toBeDisabled();
  });
});
