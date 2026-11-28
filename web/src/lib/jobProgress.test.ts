import { describe, expect, it } from "vitest";
import type { JobEvent } from "../api/types";
import {
  currentEpoch,
  estimateRemainingMs,
  lossTrend,
  initialTagState,
  overallProgress,
  initialTrainState,
  reduceTagEvents,
  reduceTrainEvents,
  tagOverall,
  tagPhases,
  tagProgress,
  trainedModelName,
  trainingPhases,
  trainingRunLabel,
  type TrainState,
} from "./jobProgress";

const ev = (e: Record<string, unknown>, line = 0) => ({ ...e, line }) as JobEvent;

describe("tag reducer", () => {
  it("starts idle", () => {
    expect(tagProgress(initialTagState)).toBeNull();
  });

  it("tracks generation progress", () => {
    const state = reduceTagEvents([
      ev({ type: "generating", total: 200 }),
      ev({ type: "generated", n: 50, total: 200 }),
    ]);
    expect(state.phase).toBe("generating");
    expect(tagProgress(state)).toEqual({ label: "Generating states", value: 50, max: 200 });
  });

  it("switches to labelling progress", () => {
    const state = reduceTagEvents([
      ev({ type: "generating", total: 10 }),
      ev({ type: "generated", n: 10, total: 10 }),
      ev({ type: "labelling", pending: 8, already: 2, dataset: "default" }),
      ev({ type: "progress", done: 3, total: 8 }),
    ]);
    expect(state.phase).toBe("labelling");
    expect(state.already).toBe(2);
    expect(tagProgress(state)).toEqual({ label: "Labelling states", value: 3, max: 8 });
  });

  it("collects failures, warnings and discarded batches", () => {
    const state = reduceTagEvents([
      ev({ type: "discarded", attempt: 1, max: 3, error: "bad json" }, 1),
      ev({ type: "failed", error: "RateLimit: slow down" }, 2),
      ev({ type: "warning", message: 'the teacher skipped "x"' }, 3),
      ev({ type: "gave_up", generated: 4, total: 10 }, 4),
    ]);
    expect(state.issues.map((i) => i.kind)).toEqual(["discarded", "failed", "warning", "gave_up"]);
    expect(state.issues[0].message).toBe("Batch discarded (1/3): bad json");
    expect(state.issues[3].message).toBe("Gave up on generation with 4/10 states");
  });

  it("records the final summary", () => {
    const state = reduceTagEvents([
      ev({ type: "labelling", pending: 2, already: 0, dataset: "default" }),
      ev({ type: "done", ok: 1, failed: 1, dataset: "default" }),
    ]);
    expect(state.phase).toBe("done");
    expect(state.done).toEqual({ ok: 1, failed: 1, dataset: "default" });
    expect(tagProgress(state)).toEqual({ label: "Labelling states", value: 2, max: 2 });
  });

  it("ignores train events", () => {
    const state = reduceTagEvents([ev({ type: "step", epoch: 1, step: 50, total: 100, loss: 1 })]);
    expect(state).toEqual(initialTagState);
  });
});

describe("train reducer", () => {
  it("builds a global step-loss series across epochs", () => {
    const state = reduceTrainEvents([
      ev({ type: "device", device: "cpu", train: 900, validation: 100 }),
      ev({ type: "step", epoch: 1, step: 50, total: 100, loss: 1.2 }),
      ev({ type: "step", epoch: 1, step: 100, total: 100, loss: 1.0 }),
      ev({ type: "step", epoch: 2, step: 50, total: 100, loss: 0.8 }),
    ]);
    expect(state.device).toEqual({ device: "cpu", train: 900, validation: 100 });
    expect(state.steps).toEqual([
      { x: 50, epoch: 1, step: 50, loss: 1.2 },
      { x: 100, epoch: 1, step: 100, loss: 1.0 },
      { x: 150, epoch: 2, step: 50, loss: 0.8 },
    ]);
    expect(state.stepsPerEpoch).toBe(100);
  });

  it("collects validation metrics for multiple epochs", () => {
    const state = reduceTrainEvents([
      ev({ type: "epoch", epoch: 1, loss: 0.9, accuracy: 0.6, ece: 0.1, n: 100 }),
      ev({ type: "saved", path: "model_s1" }),
      ev({ type: "epoch", epoch: 2, loss: 0.7, accuracy: 0.7, ece: 0.08, n: 100 }),
    ]);
    expect(state.epochs).toEqual([
      { epoch: 1, loss: 0.9, accuracy: 0.6, ece: 0.1 },
      { epoch: 2, loss: 0.7, accuracy: 0.7, ece: 0.08 },
    ]);
    expect(state.bestEpoch).toBe(1);
  });

  it("keeps calibration, final path, dropped rows and warnings", () => {
    const before = { loss: 0.7, accuracy: 0.7, ece: 0.08, n: 100 };
    const after = { loss: 0.6, accuracy: 0.7, ece: 0.03, n: 100 };
    const state = reduceTrainEvents([
      ev({ type: "dropped", n: 3 }),
      ev({ type: "warning", message: "temperature fit diverged, keeping 1.0" }),
      ev({ type: "calibration", temperature: 1.42, before, after }),
      ev({ type: "final", path: "/abs/model_s1" }),
    ]);
    expect(state.dropped).toBe(3);
    expect(state.warnings).toEqual(["temperature fit diverged, keeping 1.0"]);
    expect(state.calibration).toEqual({ temperature: 1.42, before, after });
    expect(state.finalPath).toBe("/abs/model_s1");
  });

  it("starts empty", () => {
    expect(reduceTrainEvents([])).toEqual(initialTrainState);
  });
});

describe("currentEpoch", () => {
  const base = reduceTrainEvents([]);

  it("is unknown before any progress", () => {
    expect(currentEpoch(base, 3)).toBeNull();
  });

  it("follows the step events of the epoch in progress", () => {
    const steps = [{ x: 60, epoch: 2, step: 10, loss: 0.5 }];
    expect(currentEpoch({ ...base, steps }, 3)).toEqual({ current: 2, total: 3 });
  });

  it("moves to the next epoch once one is validated, without passing the total", () => {
    const epoch = { epoch: 1, loss: 0.4, accuracy: 0.8, ece: 0.05 };
    expect(currentEpoch({ ...base, epochs: [epoch] }, 3)).toEqual({ current: 2, total: 3 });
    expect(currentEpoch({ ...base, epochs: [{ ...epoch, epoch: 3 }] }, 3)).toEqual({ current: 3, total: 3 });
  });
});

describe("trainedModelName", () => {
  it("reads the output folder from the command", () => {
    expect(trainedModelName(["--epochs=1", "--output=models/acme/model_s2"], {})).toBe("model_s2");
  });

  it("falls back to the output param", () => {
    expect(trainedModelName([], { output: "custom" })).toBe("custom");
  });

  it("is null without an output", () => {
    expect(trainedModelName([], {})).toBeNull();
  });
});

describe("trainingRunLabel", () => {
  it("names the run after the model it produces and its dataset", () => {
    expect(
      trainingRunLabel({ argv: ["--output=models/demo/support_v1"], params: { dataset: "default" } }),
    ).toBe("support_v1 · default");
  });

  it("uses the model name alone without a dataset", () => {
    expect(trainingRunLabel({ argv: [], params: { output: "support_v1" } })).toBe("support_v1");
  });

  it("falls back to a generic label", () => {
    expect(trainingRunLabel({ argv: [], params: {} })).toBe("Training run");
  });
});

describe("trainingPhases", () => {
  const device = ev({ type: "device", device: "cpu", train: 90, validation: 10 });
  const step = (epoch: number, n: number) => ev({ type: "step", epoch, step: n, total: 10, loss: 1 });
  const epoch = (n: number) => ev({ type: "epoch", epoch: n, loss: 0.5, accuracy: 0.8, ece: 0.05 });
  const states = (s: TrainState, planned = 2, status?: Parameters<typeof trainingPhases>[2]) =>
    trainingPhases(s, planned, status).map((p) => `${p.id}:${p.state}`);

  it("starts by preparing the data", () => {
    expect(states(initialTrainState)).toEqual([
      "prepare:active",
      "train:pending",
      "validate:pending",
      "calibrate:pending",
      "ready:pending",
    ]);
  });

  it("is training mid-round, with the round in the detail", () => {
    const phases = trainingPhases(reduceTrainEvents([device, step(1, 4)]), 2);
    expect(phases.map((p) => p.state)).toEqual(["done", "active", "pending", "pending", "pending"]);
    expect(phases[1].detail).toBe("Round 1 of 2");
  });

  it("checks quality once a round's steps are done", () => {
    expect(states(reduceTrainEvents([device, step(1, 10)]))).toEqual([
      "prepare:done",
      "train:done",
      "validate:active",
      "calibrate:pending",
      "ready:pending",
    ]);
  });

  it("goes back to training for the next round", () => {
    const phases = trainingPhases(reduceTrainEvents([device, step(1, 10), epoch(1), step(2, 3)]), 2);
    expect(phases[1].state).toBe("active");
    expect(phases[2].detail).toBe("1 of 2 rounds checked");
  });

  it("calibrates once every planned round is checked", () => {
    expect(states(reduceTrainEvents([device, step(1, 10), epoch(1), step(2, 10), epoch(2)]))).toEqual([
      "prepare:done",
      "train:done",
      "validate:done",
      "calibrate:active",
      "ready:pending",
    ]);
  });

  it("is all done with a final model or a succeeded status", () => {
    const final = reduceTrainEvents([device, step(1, 10), epoch(1), ev({ type: "final", path: "m" })]);
    expect(trainingPhases(final, 2).every((p) => p.state === "done")).toBe(true);
    expect(trainingPhases(initialTrainState, 2, "succeeded").every((p) => p.state === "done")).toBe(true);
  });

  it("marks the current phase failed when the job failed or was cancelled", () => {
    const s = reduceTrainEvents([device, step(1, 4)]);
    expect(states(s, 2, "failed")).toEqual([
      "prepare:done",
      "train:failed",
      "validate:pending",
      "calibrate:pending",
      "ready:pending",
    ]);
    expect(states(s, 2, "cancelled")[1]).toBe("train:failed");
  });
});

describe("overallProgress", () => {
  const step = (epoch: number, n: number) => ev({ type: "step", epoch, step: n, total: 10, loss: 1 });

  it("is zero before any step", () => {
    expect(overallProgress(initialTrainState, 3)).toEqual({ ratio: 0, round: 0, totalRounds: 3 });
  });

  it("counts steps across all planned rounds", () => {
    expect(overallProgress(reduceTrainEvents([step(1, 10), step(2, 5)]), 3)).toEqual({
      ratio: 0.5,
      round: 2,
      totalRounds: 3,
    });
  });

  it("stops just short of full until the final model is saved", () => {
    const trained = reduceTrainEvents([step(1, 10), step(2, 10)]);
    expect(overallProgress(trained, 2).ratio).toBe(0.99);
    expect(overallProgress({ ...trained, finalPath: "m" }, 2)).toEqual({ ratio: 1, round: 2, totalRounds: 2 });
  });

  it("shows the last completed round once a run finished early", () => {
    const epoch = (n: number) => ev({ type: "epoch", epoch: n, loss: 0.4, accuracy: 0.8, ece: 0.05 });
    const stopped = reduceTrainEvents([step(1, 10), epoch(1), step(2, 10), epoch(2)]);
    expect(overallProgress({ ...stopped, finalPath: "m" }, 4)).toEqual({ ratio: 1, round: 2, totalRounds: 4 });
    expect(overallProgress(stopped, 4, "succeeded").round).toBe(2);
    // While still running, the next round is the one in progress.
    expect(overallProgress(stopped, 4, "running").round).toBe(3);
  });

  it("falls back to the rounds seen when the plan is unknown", () => {
    expect(overallProgress(reduceTrainEvents([step(1, 5)]), undefined)).toEqual({
      ratio: 0.5,
      round: 1,
      totalRounds: 1,
    });
  });
});

describe("estimateRemainingMs", () => {
  it("extrapolates the rate measured since the first observation", () => {
    expect(estimateRemainingMs({ at: 0, ratio: 0.1 }, { at: 60_000, ratio: 0.4 })).toBe(120_000);
  });

  it("is null without enough progress to measure", () => {
    expect(estimateRemainingMs({ at: 0, ratio: 0.1 }, { at: 1_000, ratio: 0.1 })).toBeNull();
    expect(estimateRemainingMs({ at: 0, ratio: 0.1 }, { at: 0, ratio: 0.2 })).toBeNull();
    expect(estimateRemainingMs({ at: 0, ratio: 0.1 }, { at: 5_000, ratio: 1 })).toBeNull();
  });
});

describe("lossTrend", () => {
  const step = (n: number, loss: number) => ev({ type: "step", epoch: 1, step: n, total: 100, loss });
  const epoch = (n: number, loss: number) => ev({ type: "epoch", epoch: n, loss, accuracy: 0.8, ece: 0.05 });

  it("is unknown with fewer than two points", () => {
    expect(lossTrend(initialTrainState)).toBeNull();
    expect(lossTrend(reduceTrainEvents([step(1, 1)]))).toBeNull();
  });

  it("compares the first and last step losses within a round", () => {
    expect(lossTrend(reduceTrainEvents([step(1, 1.2), step(2, 0.9)]))).toBe("improving");
    expect(lossTrend(reduceTrainEvents([step(1, 1.0), step(2, 1.005)]))).toBe("flat");
    expect(lossTrend(reduceTrainEvents([step(1, 0.8), step(2, 1.0)]))).toBe("worse");
  });

  it("prefers the validation loss of the last two rounds", () => {
    expect(lossTrend(reduceTrainEvents([step(1, 0.5), step(2, 1.0), epoch(1, 0.6), epoch(2, 0.4)]))).toBe(
      "improving",
    );
  });
});

describe("tagPhases", () => {
  const generating = reduceTagEvents([ev({ type: "generating", total: 10 }), ev({ type: "generated", n: 4, total: 10 })]);
  const labelling = reduceTagEvents([
    ev({ type: "generating", total: 10 }),
    ev({ type: "generated", n: 10, total: 10 }),
    ev({ type: "labelling", pending: 20, already: 0, dataset: "d" }),
    ev({ type: "progress", done: 5, total: 20 }),
  ]);

  it("walks generating, labelling and done", () => {
    expect(tagPhases(generating, "running").map((p) => [p.id, p.state])).toEqual([
      ["generate", "active"],
      ["label", "pending"],
      ["done", "pending"],
    ]);
    const phases = tagPhases(labelling, "running");
    expect(phases.map((p) => p.state)).toEqual(["done", "active", "pending"]);
    expect(phases[1].detail).toBe("5 of 20 examples");
  });

  it("skips generation when the job only labels stored examples", () => {
    const only = reduceTagEvents([ev({ type: "labelling", pending: 8, already: 2, dataset: "d" })]);
    expect(tagPhases(only, "running").map((p) => p.id)).toEqual(["label", "done"]);
    expect(tagPhases(initialTagState, "queued", false).map((p) => p.id)).toEqual(["label", "done"]);
    expect(tagPhases(initialTagState, "queued", true)[0]).toMatchObject({ id: "generate", state: "active" });
  });

  it("marks everything done once finished and the current phase failed when stopped", () => {
    const done = reduceTagEvents([
      ev({ type: "labelling", pending: 2, already: 0, dataset: "d" }),
      ev({ type: "done", ok: 2, failed: 0, dataset: "d" }),
    ]);
    expect(tagPhases(done, "succeeded").every((p) => p.state === "done")).toBe(true);
    expect(tagPhases(generating, "failed")[0].state).toBe("failed");
  });
});

describe("tagOverall", () => {
  it("weighs generation and labelling and only reaches 1 when done", () => {
    expect(tagOverall(initialTagState)).toBe(0);
    expect(tagOverall(reduceTagEvents([ev({ type: "generating", total: 10 }), ev({ type: "generated", n: 10, total: 10 })]))).toBeCloseTo(0.3);
    expect(tagOverall(reduceTagEvents([ev({ type: "labelling", pending: 4, already: 0, dataset: "d" }), ev({ type: "progress", done: 2, total: 4 })]))).toBeCloseTo(0.5);
    expect(tagOverall(reduceTagEvents([ev({ type: "labelling", pending: 4, already: 0, dataset: "d" }), ev({ type: "progress", done: 4, total: 4 })]))).toBe(0.99);
    expect(tagOverall(reduceTagEvents([ev({ type: "done", ok: 1, failed: 0, dataset: "d" })]))).toBe(1);
  });
});
