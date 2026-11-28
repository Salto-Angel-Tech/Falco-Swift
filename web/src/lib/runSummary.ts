import type { Prediction } from "@/api/types";
import type { CaseResult } from "@/components/models/ModelWorkspaceContext";
import { fixed } from "./format";
import { peakEntry } from "./predictions";

/** One prediction as a single bar: the answer the model gave and how sure it was. */
export interface AnswerBar {
  answer: string;
  /** Probability of that answer, in [0, 1]. */
  value: number;
  /** Extra context shown next to the answer (the raw score of a score question). */
  detail?: string;
}

export function answerBar(prediction: Prediction): AnswerBar {
  if (prediction.type === "noul") {
    const yes = prediction.noul >= 0.5;
    return { answer: yes ? "yes" : "no", value: yes ? prediction.noul : 1 - prediction.noul };
  }
  if (prediction.type === "choice") {
    return { answer: prediction.choice, value: prediction.probability[prediction.choice] ?? 0 };
  }
  const [level, value] = peakEntry(prediction.distribution) ?? ["—", 0];
  return { answer: level, value, detail: `score ${fixed(prediction.score, 3)}` };
}

export type ConfidenceTone = "high" | "medium" | "low";

export function confidenceTone(value: number): ConfidenceTone {
  if (value >= 0.8) return "high";
  if (value >= 0.6) return "medium";
  return "low";
}

export interface RunStats {
  total: number;
  answered: number;
  errors: number;
  /** Mean probability of every answer given in the run; null when nothing was answered. */
  meanConfidence: number | null;
}

export function runStats(results: CaseResult[]): RunStats {
  const values = results.flatMap((result) =>
    result.error ? [] : Object.values(result.result ?? {}).map((prediction) => answerBar(prediction).value),
  );
  const errors = results.filter((result) => result.error).length;
  return {
    total: results.length,
    answered: results.length - errors,
    errors,
    meanConfidence: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null,
  };
}
