import { describe, expect, it } from "vitest";
import { matchPreset, stepValid, trainingPresets } from "./trainingWizard";

const defaults = { epochs: 4, lr: 2e-5, batch: 8 };

describe("trainingPresets", () => {
  it("derives quick, balanced and thorough settings from the defaults", () => {
    const presets = trainingPresets(defaults);
    expect(presets.map((p) => p.id)).toEqual(["quick", "balanced", "thorough"]);
    expect(presets[0].values).toEqual({ epochs: 2, lr: 2e-5, batch: 8 });
    expect(presets[1].values).toEqual({ epochs: 4, lr: 2e-5, batch: 8 });
    expect(presets[2].values).toEqual({ epochs: 8, lr: 1e-5, batch: 8 });
  });

  it("falls back to sensible numbers without defaults", () => {
    expect(trainingPresets({})[1].values).toEqual({ epochs: 4, lr: 2e-5, batch: 8 });
  });
});

describe("matchPreset", () => {
  const presets = trainingPresets(defaults);

  it("finds the preset whose settings match, comparing text and numbers", () => {
    expect(matchPreset({ epochs: "8", lr: "0.00001", batch: 8 }, presets)).toBe("thorough");
  });

  it("is null for custom settings", () => {
    expect(matchPreset({ epochs: 3, lr: 2e-5, batch: 8 }, presets)).toBeNull();
  });
});

describe("stepValid", () => {
  it("needs a valid dataset name for the data step", () => {
    expect(stepValid("data", { dataset: "" })).toBe(false);
    expect(stepValid("data", { dataset: "bad name" })).toBe(false);
    expect(stepValid("data", { dataset: "support-v1" })).toBe(true);
  });

  it("needs a base model and an output name for the model step", () => {
    expect(stepValid("model", { base: "x", output: "" })).toBe(false);
    expect(stepValid("model", { base: "x", output: "model_s1" })).toBe(true);
  });

  it("needs positive rounds, learning rate and batch size for the settings step", () => {
    expect(stepValid("settings", { epochs: 0, lr: 2e-5, batch: 8 })).toBe(false);
    expect(stepValid("settings", { epochs: 2, lr: "abc", batch: 8 })).toBe(false);
    expect(stepValid("settings", { epochs: "2", lr: "2e-5", batch: "8" })).toBe(true);
  });
});
