import { useCallback, useState } from "react";

export type WizardMode = "create" | "edit";

export interface WizardState<Id extends string> {
  index: number;
  stepId: Id;
  isFirst: boolean;
  isLast: boolean;
  /** The current step has what it needs to move on. */
  canNext: boolean;
  /** Every step is valid (the final action may run). */
  allValid: boolean;
  next: () => void;
  back: () => void;
  goTo: (index: number) => void;
  /** Create mode: only visited steps; edit mode: any step. */
  canGoTo: (index: number) => boolean;
}

/**
 * Step state for a wizard: where it is, whether it may move on, and where it may jump.
 * In create mode the user goes forward one valid step at a time; in edit mode every step
 * is reachable.
 */
export function useWizard<Id extends string>(
  stepIds: readonly Id[],
  isValid: (id: Id) => boolean,
  options: { mode?: WizardMode; initial?: Id } = {},
): WizardState<Id> {
  const { mode = "create", initial } = options;
  const [index, setIndex] = useState(() => Math.max(0, initial ? stepIds.indexOf(initial) : 0));
  const [furthest, setFurthest] = useState(index);
  const last = stepIds.length - 1;
  const stepId = stepIds[index];
  const canNext = isValid(stepId);

  const canGoTo = useCallback(
    (target: number) =>
      target >= 0 &&
      target <= last &&
      (mode === "edit" || (target <= furthest && stepIds.slice(0, target).every(isValid))),
    [furthest, last, mode, stepIds, isValid],
  );

  const goTo = (target: number) => {
    if (canGoTo(target)) setIndex(target);
  };

  const next = () => {
    if (!canNext || index >= last) return;
    setIndex(index + 1);
    setFurthest((f) => Math.max(f, index + 1));
  };

  return {
    index,
    stepId,
    isFirst: index === 0,
    isLast: index === last,
    canNext,
    allValid: stepIds.every(isValid),
    next,
    back: () => setIndex((i) => Math.max(0, i - 1)),
    goTo,
    canGoTo,
  };
}
