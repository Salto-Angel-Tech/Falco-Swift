import { describe, expect, it } from "vitest";
import type { CaseResult } from "@/components/models/ModelWorkspaceContext";
import { answerBar, confidenceTone, runStats } from "./runSummary";

const ok = (name: string, result: CaseResult["result"]): CaseResult => ({
  name,
  id: null,
  state: "s",
  result,
  error: null,
  ranAt: 0,
});

describe("answerBar", () => {
  it("shows a yes/no answer as the likelier side", () => {
    expect(answerBar({ type: "noul", noul: 0.82 })).toEqual({ answer: "yes", value: 0.82 });
    const no = answerBar({ type: "noul", noul: 0.134 });
    expect(no.answer).toBe("no");
    expect(no.value).toBeCloseTo(0.866);
  });

  it("shows a choice as the chosen option and its probability", () => {
    const bar = answerBar({
      type: "choice",
      choice: "facturación",
      probability: { facturación: 0.85, otro: 0.15 },
      confidence: 0.7,
    });
    expect(bar).toEqual({ answer: "facturación", value: 0.85 });
  });

  it("shows a score as its likeliest level, with the score as detail", () => {
    const bar = answerBar({
      type: "score",
      score: 0.771,
      distribution: { baja: 0.1, media: 0.3, alta: 0.6 },
      confidence: 0.26,
    });
    expect(bar).toEqual({ answer: "alta", value: 0.6, detail: "score 0.771" });
  });
});

describe("confidenceTone", () => {
  it("buckets a probability into high, medium and low", () => {
    expect(confidenceTone(0.91)).toBe("high");
    expect(confidenceTone(0.8)).toBe("high");
    expect(confidenceTone(0.65)).toBe("medium");
    expect(confidenceTone(0.47)).toBe("low");
  });
});

describe("runStats", () => {
  it("counts answered and failed cases and averages the answers' probability", () => {
    const results = [
      ok("a", { q: { type: "noul", noul: 0.9 } }),
      ok("b", { q: { type: "noul", noul: 0.3 } }),
      { ...ok("c", null), error: "boom" },
    ];
    expect(runStats(results)).toEqual({ total: 3, answered: 2, errors: 1, meanConfidence: 0.8 });
  });

  it("has no mean confidence when nothing was answered", () => {
    expect(runStats([])).toEqual({ total: 0, answered: 0, errors: 0, meanConfidence: null });
  });
});
