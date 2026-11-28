import { describe, expect, it } from "vitest";
import {
  AGENTS_PATH,
  DATASET_NEW_PATH,
  GRAPHS_PATH,
  MODELS_PATH,
  SWIFT_TABS,
  TRAINING_NEW_PATH,
} from "@/components/layout/nav";
import { gettingStartedSteps, type GettingStartedInput } from "./gettingStarted";

const fresh: GettingStartedInput = {
  questionSetCount: 0,
  usableRows: 0,
  modelCount: 0,
  hasActiveModel: false,
  caseSetCount: 0,
  agentCount: 0,
  graphCount: 0,
};

const everything: GettingStartedInput = {
  questionSetCount: 3,
  usableRows: 120,
  modelCount: 1,
  hasActiveModel: true,
  caseSetCount: 4,
  agentCount: 2,
  graphCount: 1,
};

const statuses = (input: GettingStartedInput) =>
  Object.fromEntries(gettingStartedSteps(input).steps.map((step) => [step.id, step.status]));

describe("gettingStartedSteps", () => {
  it("lists the seven steps in order, on their tracks", () => {
    const { steps, total } = gettingStartedSteps(fresh);

    expect(steps.map((step) => step.id)).toEqual([
      "questions",
      "dataset",
      "train",
      "load",
      "evaluate",
      "agents",
      "graph",
    ]);
    expect(total).toBe(7);
    expect(steps.map((step) => step.track)).toEqual([
      "decision",
      "decision",
      "decision",
      "decision",
      "decision",
      "gateway",
      "gateway",
    ]);
    expect(steps.filter((step) => step.optional).map((step) => step.id)).toEqual(["evaluate"]);
    for (const step of steps) {
      expect(step.title).not.toBe("");
      expect(step.why).not.toBe("");
      expect(step.cta).not.toBe("");
    }
  });

  it("links every step to a route from the navigation", () => {
    const routes = Object.fromEntries(gettingStartedSteps(fresh).steps.map((s) => [s.id, s.to]));

    expect(routes).toEqual({
      questions: SWIFT_TABS[0].to,
      dataset: DATASET_NEW_PATH,
      train: TRAINING_NEW_PATH,
      load: SWIFT_TABS[3].to,
      evaluate: SWIFT_TABS[3].to,
      agents: AGENTS_PATH,
      graph: GRAPHS_PATH,
    });
  });

  it("starts a first-time user on writing questions", () => {
    const result = gettingStartedSteps(fresh);

    expect(result.next?.id).toBe("questions");
    expect(result.done).toBe(0);
    expect(statuses(fresh)).toEqual({
      questions: "current",
      dataset: "pending",
      train: "pending",
      load: "pending",
      evaluate: "pending",
      agents: "pending",
      graph: "pending",
    });
  });

  it("marks each step done from its own count", () => {
    const input = { ...fresh, questionSetCount: 2, usableRows: 10 };
    const result = gettingStartedSteps(input);

    expect(result.done).toBe(2);
    expect(result.next?.id).toBe("train");
    expect(statuses(input)).toMatchObject({ questions: "done", dataset: "done", train: "current" });
  });

  it("skips the optional evaluate step when picking the next one", () => {
    const input = { ...everything, caseSetCount: 0, agentCount: 0, graphCount: 0 };

    expect(gettingStartedSteps(input).next?.id).toBe("agents");
    expect(statuses(input)).toMatchObject({ evaluate: "pending", agents: "current" });
  });

  it("falls back to the optional step once every required one is done", () => {
    const input = { ...everything, caseSetCount: 0 };
    const result = gettingStartedSteps(input);

    expect(result.next?.id).toBe("evaluate");
    expect(result.done).toBe(6);
    expect(statuses(input).evaluate).toBe("current");
  });

  it("has no next step when everything is done", () => {
    const result = gettingStartedSteps(everything);

    expect(result.next).toBeNull();
    expect(result.done).toBe(7);
    expect(result.steps.every((step) => step.status === "done")).toBe(true);
  });

  it("treats a still-loading or failed count as unknown, not done", () => {
    const result = gettingStartedSteps({ ...everything, modelCount: undefined });
    const train = result.steps.find((step) => step.id === "train");

    expect(train?.known).toBe(false);
    expect(train?.status).toBe("current");
    expect(result.done).toBe(6);
    expect(result.steps.find((step) => step.id === "questions")?.known).toBe(true);
  });

  it("accepts an empty input while everything loads", () => {
    const result = gettingStartedSteps({});

    expect(result.done).toBe(0);
    expect(result.next?.id).toBe("questions");
    expect(result.steps.every((step) => !step.known)).toBe(true);
  });

  it("counts every question and case set, not only the default one", () => {
    const result = gettingStartedSteps({ ...fresh, questionSetCount: 2, caseSetCount: 1 });
    const byId = Object.fromEntries(result.steps.map((step) => [step.id, step]));

    expect(byId.questions.status).toBe("done");
    expect(byId.questions.detail).toBe("2 question sets");
    expect(byId.evaluate.status).toBe("done");
    expect(byId.evaluate.detail).toBe("1 case set");
    expect(byId.dataset.detail).toBeUndefined();
  });

  it("sends the evaluate step straight to a model's Evaluate tab when one is known", () => {
    const withModel = gettingStartedSteps({ ...fresh, evaluateTo: "/swift/models/m1?tab=evaluate" });
    const withoutModel = gettingStartedSteps(fresh);

    expect(withModel.steps.find((step) => step.id === "evaluate")?.to).toBe(
      "/swift/models/m1?tab=evaluate",
    );
    expect(withoutModel.steps.find((step) => step.id === "evaluate")?.to).toBe(MODELS_PATH);
  });
});
