import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { WizardShell } from "./WizardShell";

const STEPS = [
  { id: "a", label: "First", description: "One", title: "Do the first thing", intro: "Why it matters." },
  { id: "b", label: "Second", description: "Two" },
  { id: "c", label: "Third", description: "Three" },
];

const shell = (props: Partial<Parameters<typeof WizardShell>[0]> = {}) => (
  <WizardShell
    label="Test steps"
    steps={STEPS}
    current={0}
    onStep={vi.fn()}
    canNext
    finalLabel="Create"
    onFinish={vi.fn()}
    {...props}
  >
    <p>Body</p>
  </WizardShell>
);

describe("WizardShell", () => {
  it("names the stepper, shows the step intro and the position", () => {
    render(shell());
    expect(screen.getByRole("navigation", { name: "Test steps" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Do the first thing" })).toBeInTheDocument();
    expect(screen.getByText("Why it matters.")).toBeInTheDocument();
    expect(screen.getByText("Step 1 of 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /back/i })).toBeDisabled();
  });

  it("gates Next on canNext and moves forward", async () => {
    const user = userEvent.setup();
    const onStep = vi.fn();
    const { rerender } = render(shell({ onStep, canNext: false }));
    expect(screen.getByRole("button", { name: /next/i })).toBeDisabled();

    rerender(shell({ onStep, canNext: true }));
    await user.click(screen.getByRole("button", { name: /next/i }));
    expect(onStep).toHaveBeenCalledWith(1);
  });

  it("shows the final action on the last step", async () => {
    const user = userEvent.setup();
    const onFinish = vi.fn();
    render(shell({ current: 2, onFinish }));
    expect(screen.queryByRole("button", { name: /next/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Create" }));
    expect(onFinish).toHaveBeenCalled();
  });

  it("disables the final action while busy", () => {
    render(shell({ current: 2, busy: true }));
    expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
  });

  it("in create mode only completed steps are clickable", async () => {
    const user = userEvent.setup();
    const onStep = vi.fn();
    render(shell({ current: 1, onStep }));
    expect(screen.queryByRole("button", { name: /third/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /first/i }));
    expect(onStep).toHaveBeenCalledWith(0);
  });

  it("in edit mode every step is clickable and Save shows on every step", async () => {
    const user = userEvent.setup();
    const onStep = vi.fn();
    const onFinish = vi.fn();
    render(shell({ mode: "edit", onStep, onFinish, finalLabel: "Save" }));
    await user.click(screen.getByRole("button", { name: /third/i }));
    expect(onStep).toHaveBeenCalledWith(2);
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onFinish).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /next/i })).toBeEnabled();
  });
});
