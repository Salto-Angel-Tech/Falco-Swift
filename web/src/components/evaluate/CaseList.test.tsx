import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Case } from "@/api/types";
import type { CaseResult } from "@/components/models/ModelWorkspaceContext";
import { CaseList, type CaseListProps } from "./CaseList";

const CASES: Case[] = [
  { name: "angry", id: "A", state: "I want a refund NOW" },
  { name: "calm", id: null, state: "thanks a lot" },
];

const ANGRY_RESULT: CaseResult = {
  ...CASES[0],
  result: { angry: { type: "noul", noul: 0.9, distribution: { sí: 0.9, no: 0.1 }, confidence: 0.5 } },
  error: null,
  ranAt: Date.UTC(2026, 0, 1),
};

function renderList(overrides: Partial<CaseListProps> = {}) {
  const props: CaseListProps = {
    cases: CASES,
    results: {},
    running: new Set(),
    canRun: true,
    onRun: vi.fn(),
    onView: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
    ...overrides,
  };
  render(<CaseList {...props} />);
  return props;
}

const card = (name: string) => screen.getByRole("listitem", { name });

describe("CaseList", () => {
  it("shows one card per case with its id and a preview of its state", () => {
    renderList();

    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(within(card("angry")).getByText("A")).toBeInTheDocument();
    expect(within(card("angry")).getByText("I want a refund NOW")).toBeInTheDocument();
    expect(within(card("calm")).getByText("Not run")).toBeInTheDocument();
  });

  it("runs a single case with one click", async () => {
    const props = renderList();

    await userEvent.click(screen.getByRole("button", { name: "Run calm" }));

    expect(props.onRun).toHaveBeenCalledTimes(1);
    expect(props.onRun).toHaveBeenCalledWith("calm");
  });

  it("marks answered and failed cases and offers their run", async () => {
    const props = renderList({
      results: {
        angry: ANGRY_RESULT,
        calm: { ...CASES[1], result: null, error: "state is too long", ranAt: 0 },
      },
    });

    expect(within(card("angry")).getByText("Answered")).toBeInTheDocument();
    expect(within(card("calm")).getByText("Error")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "View run of angry" }));
    expect(props.onView).toHaveBeenCalledWith("angry");
  });

  it("offers View run only for cases that have a result", () => {
    renderList({ results: { angry: ANGRY_RESULT } });

    expect(screen.getByRole("button", { name: "View run of angry" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View run of calm" })).not.toBeInTheDocument();
  });

  it("marks a running case and blocks running it twice", () => {
    renderList({ running: new Set(["angry"]) });

    expect(within(card("angry")).getByText("Running")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run angry" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Run calm" })).toBeEnabled();
  });

  it("disables running when the tests cannot run", () => {
    renderList({ canRun: false });

    expect(screen.getByRole("button", { name: "Run angry" })).toBeDisabled();
  });

  it("edits and deletes a case", async () => {
    const props = renderList();

    await userEvent.click(screen.getByRole("button", { name: "Edit angry" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete calm" }));

    expect(props.onEdit).toHaveBeenCalledWith(CASES[0]);
    expect(props.onDelete).toHaveBeenCalledWith("calm");
  });
});
