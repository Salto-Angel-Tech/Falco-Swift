import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useWizard } from "./useWizard";

const STEPS = ["one", "two", "three"] as const;

describe("useWizard", () => {
  it("starts on the first step and only moves on when the step is valid", () => {
    let valid = false;
    const { result, rerender } = renderHook(() => useWizard(STEPS, () => valid));

    expect(result.current.index).toBe(0);
    expect(result.current.stepId).toBe("one");
    expect(result.current.canNext).toBe(false);
    act(() => result.current.next());
    expect(result.current.index).toBe(0);

    valid = true;
    rerender();
    act(() => result.current.next());
    expect(result.current.stepId).toBe("two");
    expect(result.current.isFirst).toBe(false);
  });

  it("goes back and never past the ends", () => {
    const { result } = renderHook(() => useWizard(STEPS, () => true));
    act(() => result.current.back());
    expect(result.current.index).toBe(0);
    act(() => result.current.next());
    act(() => result.current.next());
    expect(result.current.isLast).toBe(true);
    act(() => result.current.next());
    expect(result.current.index).toBe(2);
    act(() => result.current.back());
    expect(result.current.stepId).toBe("two");
  });

  it("in create mode jumps only back to visited steps", () => {
    const { result } = renderHook(() => useWizard(STEPS, () => true));
    expect(result.current.canGoTo(2)).toBe(false);
    act(() => result.current.goTo(2));
    expect(result.current.index).toBe(0);
    act(() => result.current.next());
    expect(result.current.canGoTo(0)).toBe(true);
    act(() => result.current.goTo(0));
    expect(result.current.index).toBe(0);
  });

  it("in edit mode jumps to any step", () => {
    const { result } = renderHook(() => useWizard(STEPS, () => false, { mode: "edit" }));
    expect(result.current.canGoTo(2)).toBe(true);
    act(() => result.current.goTo(2));
    expect(result.current.stepId).toBe("three");
  });

  it("can start on a later step", () => {
    const { result } = renderHook(() => useWizard(STEPS, () => true, { initial: "two" }));
    expect(result.current.stepId).toBe("two");
  });

  it("knows whether every step is valid", () => {
    const { result } = renderHook(() => useWizard(STEPS, (id) => id !== "three"));
    expect(result.current.allValid).toBe(false);
  });
});
