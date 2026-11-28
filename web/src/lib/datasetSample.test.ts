import { describe, expect, it } from "vitest";
import { sampleTable } from "./datasetSample";

const row = (state: unknown, question: string, options: string[], target: number[]) => ({
  state,
  question,
  type: "single",
  instructions: "",
  options,
  target,
});

describe("sampleTable", () => {
  it("groups the rows of one state into a single table row", () => {
    const table = sampleTable([
      row("hello", "intent", ["buy", "ask"], [0.9, 0.1]),
      row("hello", "urgent", ["sí", "no"], [0.95, 0.05]),
      row("hello", "tone", ["calm", "angry"], [0.7, 0.3]),
      row("hello", "lang", ["es", "en"], [0.2, 0.8]),
    ]);

    expect(table.rows).toHaveLength(1);
    expect(table.rows[0].state).toBe("hello");
    expect(table.questions).toEqual(["intent", "urgent", "tone", "lang"]);
  });

  it("picks the most likely option and its probability", () => {
    const table = sampleTable([row("s", "urgent", ["sí", "no", "maybe"], [0.03, 0.02, 0.95])]);

    expect(table.rows[0].answers.urgent).toEqual({ label: "maybe", p: 0.95 });
  });

  it("leaves a question out of a state that has no answer for it", () => {
    const table = sampleTable([
      row("a", "intent", ["buy", "ask"], [0.9, 0.1]),
      row("b", "urgent", ["sí", "no"], [0.4, 0.6]),
    ]);

    expect(table.questions).toEqual(["intent", "urgent"]);
    expect(table.rows.map((r) => r.state)).toEqual(["a", "b"]);
    expect(table.rows[0].answers.urgent).toBeUndefined();
    expect(table.rows[1].answers.urgent).toEqual({ label: "no", p: 0.6 });
  });

  it("returns an empty table for no rows", () => {
    expect(sampleTable([])).toEqual({ questions: [], rows: [] });
  });

  it("shows a non-string state as text and skips malformed rows", () => {
    const table = sampleTable([
      row({ text: "hi" }, "intent", ["buy"], [1]),
      null,
      { state: "x" },
      row("y", "intent", [], []),
    ]);

    expect(table.rows).toHaveLength(1);
    expect(table.rows[0].state).toContain('"text": "hi"');
  });
});
