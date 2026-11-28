import { describe, expect, it } from "vitest";
import {
  datasetHasRows,
  exampleSource,
  labellingSourceHint,
  labellingStepValid,
  newDatasetJobId,
  sourcePatch,
} from "./labelling";

describe("labellingSourceHint", () => {
  const HINT = "Choose a state pool or generate synthetic states";

  it("asks for a source when there is no state pool and nothing to generate", () => {
    expect(labellingSourceHint({ generate: 0, states: "" })).toBe(HINT);
    expect(labellingSourceHint({ generate: "0", states: "   " })).toBe(HINT);
    expect(labellingSourceHint({ generate: "", states: null })).toBe(HINT);
    expect(labellingSourceHint({})).toBe(HINT);
  });

  it("treats a negative or non-numeric generate count as nothing to generate", () => {
    expect(labellingSourceHint({ generate: -5 })).toBe(HINT);
    expect(labellingSourceHint({ generate: "lots" })).toBe(HINT);
  });

  it("accepts a state pool alone", () => {
    expect(labellingSourceHint({ generate: 0, states: "support" })).toBeNull();
  });

  it("accepts generated states alone", () => {
    expect(labellingSourceHint({ generate: 20, states: "" })).toBeNull();
    expect(labellingSourceHint({ generate: "3" })).toBeNull();
  });
});

describe("newDatasetJobId", () => {
  it("shows the job started from the page", () => {
    expect(newDatasetJobId("started", "running")).toBe("started");
  });

  it("falls back to the running labelling job, never to an old finished one", () => {
    expect(newDatasetJobId(null, "running")).toBe("running");
    expect(newDatasetJobId(null, undefined)).toBeNull();
  });
});

describe("datasetHasRows", () => {
  it("is true only for an existing dataset with rows", () => {
    expect(datasetHasRows(undefined)).toBe(false);
    expect(datasetHasRows({ exists: false, rows: 0 })).toBe(false);
    expect(datasetHasRows({ exists: true, rows: 0 })).toBe(false);
    expect(datasetHasRows({ exists: true, rows: 12 })).toBe(true);
  });
});

describe("labellingStepValid", () => {
  const values = { questions: "default", dataset: "support-v1", generate: 50, states: "", provider: "openai" };

  it("needs valid question set and dataset names", () => {
    expect(labellingStepValid("questions", values)).toBe(true);
    expect(labellingStepValid("questions", { ...values, dataset: "bad/name" })).toBe(false);
    expect(labellingStepValid("questions", { ...values, questions: "" })).toBe(false);
  });

  it("needs examples to generate or a stored pool", () => {
    expect(labellingStepValid("examples", values)).toBe(true);
    expect(labellingStepValid("examples", { ...values, generate: 0 })).toBe(false);
    expect(labellingStepValid("examples", { ...values, generate: 2.5 })).toBe(false);
    expect(labellingStepValid("examples", { ...values, generate: 0, states: "pool_1" })).toBe(true);
    expect(labellingStepValid("examples", { ...values, generate: 0, states: "bad pool" })).toBe(false);
  });

  it("needs a teacher provider", () => {
    expect(labellingStepValid("teacher", values)).toBe(true);
    expect(labellingStepValid("teacher", { ...values, provider: "" })).toBe(false);
    expect(labellingStepValid("review", values)).toBe(true);
  });
});

describe("example source", () => {
  it("reads whether the job generates or uses stored examples", () => {
    expect(exampleSource({ generate: 20, states: "" })).toBe("generate");
    expect(exampleSource({ generate: 0, states: "pool" })).toBe("existing");
    expect(exampleSource({ generate: "", states: "" })).toBe("generate");
  });

  it("switches source, keeping the other side out of the job", () => {
    expect(sourcePatch("existing", { generate: 20, states: "" }, 100)).toEqual({ generate: "0" });
    expect(sourcePatch("generate", { generate: 0, states: "pool" }, 100)).toEqual({ generate: "100", states: "" });
    expect(sourcePatch("generate", { generate: 30, states: "" }, 100)).toEqual({ generate: "30", states: "" });
  });
});
