import { stateToInput } from "@/lib/format";

/** The top answer of one question for one state: its option and probability. */
export interface SampleAnswer {
  label: string;
  p: number;
}

export interface SampleTableRow {
  state: string;
  answers: Record<string, SampleAnswer>;
}

export interface SampleTable {
  /** Question names, in the order they first appear. */
  questions: string[];
  /** One row per state, in the order the states first appear. */
  rows: SampleTableRow[];
}

interface SampleRow {
  state: unknown;
  question: string;
  options: string[];
  target: number[];
}

function isSampleRow(value: unknown): value is SampleRow {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.question === "string" &&
    Array.isArray(row.options) &&
    Array.isArray(row.target) &&
    row.options.length > 0 &&
    row.options.length === row.target.length
  );
}

function topAnswer(options: string[], target: number[]): SampleAnswer {
  let best = 0;
  target.forEach((p, i) => {
    if (p > target[best]) best = i;
  });
  return { label: String(options[best]), p: target[best] };
}

/**
 * Pivots dataset sample rows (one per state and question) into one row per state with
 * the top answer of each question. Malformed rows are skipped.
 */
export function sampleTable(sample: readonly unknown[]): SampleTable {
  const questions: string[] = [];
  const byState = new Map<string, SampleTableRow>();
  for (const value of sample) {
    if (!isSampleRow(value)) continue;
    const state = stateToInput(value.state);
    let row = byState.get(state);
    if (!row) {
      row = { state, answers: {} };
      byState.set(state, row);
    }
    if (!questions.includes(value.question)) questions.push(value.question);
    row.answers[value.question] = topAnswer(value.options, value.target);
  }
  return { questions, rows: [...byState.values()] };
}
