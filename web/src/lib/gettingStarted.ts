import {
  AGENTS_PATH,
  DATASET_NEW_PATH,
  GRAPHS_PATH,
  MODELS_PATH,
  QUESTIONS_PATH,
  TRAINING_NEW_PATH,
} from "@/components/layout/nav";

/**
 * What the Overview knows about the project, gathered by its container. A value left
 * undefined is still loading (or failed to load): the step it decides is unknown, not done.
 */
export interface GettingStartedInput {
  /** Question sets in the project; a set only exists while it holds a question. */
  questionSetCount?: number;
  usableRows?: number;
  modelCount?: number;
  hasActiveModel?: boolean;
  /** Case sets in the project; a set only exists while it holds a case. */
  caseSetCount?: number;
  agentCount?: number;
  graphCount?: number;
  /** Where "Evaluate with cases" leads: a model's Evaluate tab when one is known. */
  evaluateTo?: string;
}

export type StepStatus = "done" | "current" | "pending";
/** "decision" builds the Falco-Swift model; "gateway" routes requests to FalcoADK agents. */
export type StepTrack = "decision" | "gateway";

export interface Step {
  id: string;
  title: string;
  /** One line on why the step matters. */
  why: string;
  status: StepStatus;
  optional: boolean;
  /** False while the data that decides the step is loading or failed to load. */
  known: boolean;
  to: string;
  cta: string;
  track: StepTrack;
  /** What is already there, e.g. "2 question sets"; absent when not counted. */
  detail?: string;
}

export interface GettingStarted {
  steps: Step[];
  /** The step to do now: the first required one left, else the first optional one left. */
  next: Step | null;
  done: number;
  total: number;
}

type StepDefinition = Omit<Step, "status" | "known" | "detail" | "to"> & {
  to: string | ((input: GettingStartedInput) => string);
  /** True when done, false when not, undefined when unknown. */
  isDone: (input: GettingStartedInput) => boolean | undefined;
  describe?: (input: GettingStartedInput) => string | undefined;
};

const positive = (value: number | undefined) => (value === undefined ? undefined : value > 0);

/** "1 case set", "2 question sets"; undefined while the count is unknown or zero. */
function counted(value: number | undefined, noun: string): string | undefined {
  if (!value) return undefined;
  return `${value} ${noun}${value === 1 ? "" : "s"}`;
}

const DEFINITIONS: StepDefinition[] = [
  {
    id: "questions",
    title: "Write questions",
    why: "Questions define the decisions your model will make.",
    to: QUESTIONS_PATH,
    cta: "Write questions",
    track: "decision",
    optional: false,
    isDone: (input) => positive(input.questionSetCount),
    describe: (input) => counted(input.questionSetCount, "question set"),
  },
  {
    id: "dataset",
    title: "Label a dataset",
    why: "A teacher LLM answers your questions for example states.",
    to: DATASET_NEW_PATH,
    cta: "Create a dataset",
    track: "decision",
    optional: false,
    isDone: (input) => positive(input.usableRows),
  },
  {
    id: "train",
    title: "Train a model",
    why: "A small encoder learns the teacher's answers and gets calibrated.",
    to: TRAINING_NEW_PATH,
    cta: "Start training",
    track: "decision",
    optional: false,
    isDone: (input) => positive(input.modelCount),
  },
  {
    id: "load",
    title: "Load and try the model",
    why: "Load a trained model to answer in milliseconds in the playground.",
    to: MODELS_PATH,
    cta: "Open models",
    track: "decision",
    optional: false,
    isDone: (input) => input.hasActiveModel,
  },
  {
    id: "evaluate",
    title: "Evaluate with cases",
    why: "Saved cases check the model against answers you expect.",
    to: (input) => input.evaluateTo ?? MODELS_PATH,
    cta: "Evaluate a model",
    track: "decision",
    optional: true,
    isDone: (input) => positive(input.caseSetCount),
    describe: (input) => counted(input.caseSetCount, "case set"),
  },
  {
    id: "agents",
    title: "Create agents",
    why: "Each agent has its own knowledge base and API key.",
    to: AGENTS_PATH,
    cta: "Create an agent",
    track: "gateway",
    optional: false,
    isDone: (input) => positive(input.agentCount),
  },
  {
    id: "graph",
    title: "Build a routing graph",
    why: "A graph tells Falco which agent answers each decision.",
    to: GRAPHS_PATH,
    cta: "Build a graph",
    track: "gateway",
    optional: false,
    isDone: (input) => positive(input.graphCount),
  },
];

/** The getting-started checklist: which steps are done and which one comes next. */
export function gettingStartedSteps(input: GettingStartedInput): GettingStarted {
  const evaluated = DEFINITIONS.map(({ isDone, describe, to, ...rest }) => {
    const value = isDone(input);
    const detail = describe?.(input);
    const step = {
      ...rest,
      to: typeof to === "function" ? to(input) : to,
      ...(detail ? { detail } : {}),
    };
    return { step, known: value !== undefined, done: value === true };
  });
  const open = evaluated.filter((entry) => !entry.done);
  const nextId = (open.find((entry) => !entry.step.optional) ?? open[0])?.step.id;

  const steps: Step[] = evaluated.map(({ step, known, done }) => ({
    ...step,
    known,
    status: done ? "done" : step.id === nextId ? "current" : "pending",
  }));

  return {
    steps,
    next: steps.find((step) => step.id === nextId) ?? null,
    done: evaluated.filter((entry) => entry.done).length,
    total: steps.length,
  };
}
