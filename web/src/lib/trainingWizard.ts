import type { ParamValue } from "../api/types";
import { NAME_PATTERN } from "@/components/common/NameInput";

/** Train params sent as numbers (the form keeps every value as text). */
export const TRAIN_NUMERIC = ["epochs", "lr", "batch", "max_len", "val", "seed"];

export type WizardStepId = "data" | "model" | "settings" | "review";

export type PresetId = "quick" | "balanced" | "thorough";

export interface TrainingPreset {
  id: PresetId;
  label: string;
  description: string;
  values: { epochs: number; lr: number; batch: number };
}

const num = (value: ParamValue | undefined): number => {
  if (value === null || value === undefined || String(value).trim() === "") return Number.NaN;
  return Number(value);
};

const orDefault = (value: ParamValue | undefined, fallback: number): number => {
  const n = num(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/**
 * Three ready-made settings derived from the backend defaults: Quick halves the rounds,
 * Balanced is the defaults, Thorough doubles the rounds at half the learning rate.
 */
export function trainingPresets(defaults: Record<string, ParamValue>): TrainingPreset[] {
  const epochs = Math.round(orDefault(defaults.epochs, 4));
  const lr = orDefault(defaults.lr, 2e-5);
  const batch = Math.round(orDefault(defaults.batch, 8));
  return [
    {
      id: "quick",
      label: "Quick",
      description: "A fast first try to check that everything works.",
      values: { epochs: Math.max(1, Math.ceil(epochs / 2)), lr, batch },
    },
    {
      id: "balanced",
      label: "Balanced",
      description: "Recommended. A good trade-off between time and quality.",
      values: { epochs, lr, batch },
    },
    {
      id: "thorough",
      label: "Thorough",
      description: "Takes longer, learns more carefully. Best for a final model.",
      values: { epochs: epochs * 2, lr: lr / 2, batch },
    },
  ];
}

/** The preset matching the current epochs/lr/batch, or null for custom settings. */
export function matchPreset(
  values: Record<string, ParamValue>,
  presets: TrainingPreset[],
): PresetId | null {
  const found = presets.find(
    (preset) =>
      num(values.epochs) === preset.values.epochs &&
      Math.abs(num(values.lr) - preset.values.lr) <= preset.values.lr * 1e-9 &&
      num(values.batch) === preset.values.batch,
  );
  return found?.id ?? null;
}

const filled = (value: ParamValue | undefined) =>
  value !== null && value !== undefined && String(value).trim() !== "";

/** Whether a wizard step has what it needs to move on. */
export function stepValid(step: WizardStepId, values: Record<string, ParamValue>): boolean {
  switch (step) {
    case "data":
      return filled(values.dataset) && NAME_PATTERN.test(String(values.dataset));
    case "model":
      return filled(values.base) && filled(values.output);
    case "settings": {
      const epochs = num(values.epochs);
      const batch = num(values.batch);
      const lr = num(values.lr);
      return Number.isInteger(epochs) && epochs >= 1 && Number.isInteger(batch) && batch >= 1 && lr > 0;
    }
    case "review":
      return true;
  }
}
