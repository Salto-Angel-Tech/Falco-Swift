import type { JobEvent, JobStatus, Metrics, ParamValue } from "../api/types";

// ---------- tag ----------

export type TagPhase = "idle" | "generating" | "labelling" | "done";
export type TagIssueKind = "discarded" | "failed" | "warning" | "gave_up";

export interface TagIssue {
  kind: TagIssueKind;
  message: string;
  line: number;
}

export interface TagState {
  phase: TagPhase;
  generated: { n: number; total: number } | null;
  labelling: { done: number; total: number } | null;
  already: number;
  dataset: string | null;
  issues: TagIssue[];
  done: { ok: number; failed: number; dataset: string } | null;
}

export const initialTagState: TagState = {
  phase: "idle",
  generated: null,
  labelling: null,
  already: 0,
  dataset: null,
  issues: [],
  done: null,
};

export function reduceTag(state: TagState, event: JobEvent): TagState {
  switch (event.type) {
    case "generating":
      return { ...state, phase: "generating", generated: { n: 0, total: event.total } };
    case "generated":
      return { ...state, phase: "generating", generated: { n: event.n, total: event.total } };
    case "labelling":
      return {
        ...state,
        phase: "labelling",
        labelling: { done: 0, total: event.pending },
        already: event.already,
        dataset: event.dataset,
      };
    case "progress":
      return { ...state, phase: "labelling", labelling: { done: event.done, total: event.total } };
    case "discarded":
      return addIssue(
        state,
        "discarded",
        `Batch discarded (${event.attempt}/${event.max}): ${event.error}`,
        event.line,
      );
    case "gave_up":
      return addIssue(
        state,
        "gave_up",
        `Gave up on generation with ${event.generated}/${event.total} states`,
        event.line,
      );
    case "failed":
      return addIssue(state, "failed", event.error, event.line);
    case "warning":
      return addIssue(state, "warning", event.message, event.line);
    case "done": {
      const total = state.labelling?.total ?? event.ok + event.failed;
      return {
        ...state,
        phase: "done",
        labelling: { done: total, total },
        dataset: event.dataset,
        done: { ok: event.ok, failed: event.failed, dataset: event.dataset },
      };
    }
    default:
      return state;
  }
}

function addIssue(state: TagState, kind: TagIssueKind, message: string, line: number): TagState {
  return { ...state, issues: [...state.issues, { kind, message, line }] };
}

export function reduceTagEvents(events: JobEvent[]): TagState {
  return events.reduce(reduceTag, initialTagState);
}

export interface ProgressValue {
  label: string;
  value: number;
  max: number;
}

/** The progress bar to show: generation n/total, then labelling done/total. */
export function tagProgress(state: TagState): ProgressValue | null {
  if (state.labelling) {
    return { label: "Labelling states", value: state.labelling.done, max: state.labelling.total };
  }
  if (state.generated) {
    return { label: "Generating states", value: state.generated.n, max: state.generated.total };
  }
  return null;
}

// ---------- tag: the user-facing journey ----------

export type TagPhaseId = "generate" | "label" | "done";

export interface TagJourneyPhase {
  id: TagPhaseId;
  label: string;
  description: string;
  state: "done" | "active" | "pending" | "failed";
  detail?: string;
}

const TAG_PHASES: { id: TagPhaseId; label: string; description: string }[] = [
  { id: "generate", label: "Writing examples", description: "The teacher writes new example messages." },
  { id: "label", label: "Answering questions", description: "The teacher answers your questions for each example." },
  { id: "done", label: "Done", description: "The answers are saved as labelled rows." },
];

/**
 * The ordered phases of a labelling job (generate, label, done). Generation is left out
 * when the job only labels stored examples (`generates` says so before any event arrives).
 */
export function tagPhases(state: TagState, status?: JobStatus, generates?: boolean): TagJourneyPhase[] {
  const generating =
    state.generated !== null || state.phase === "generating" || (generates ?? state.phase === "idle");
  const phases = TAG_PHASES.filter((phase) => phase.id !== "generate" || generating);
  const finished = status === "succeeded" || state.done !== null;
  const stopped = status === "failed" || status === "cancelled";
  const currentId: TagPhaseId =
    state.phase === "labelling" ? "label" : state.phase === "generating" || state.phase === "idle" ? phases[0].id : "done";
  const current = finished ? phases.length : phases.findIndex((phase) => phase.id === currentId);
  return phases.map((phase, i) => {
    const phaseState = i < current ? "done" : i > current ? "pending" : stopped ? "failed" : "active";
    let detail: string | undefined;
    if (phase.id === "generate" && state.generated && phaseState !== "done") {
      detail = `${state.generated.n} of ${state.generated.total} examples`;
    }
    if (phase.id === "label" && state.labelling && phaseState !== "done") {
      detail = `${state.labelling.done} of ${state.labelling.total} examples`;
    }
    return { ...phase, state: phaseState, ...(detail ? { detail } : {}) };
  });
}

/** 0..1 over the whole job: generation weighs 30% when it runs; held at 0.99 until done. */
export function tagOverall(state: TagState): number {
  if (state.done) return 1;
  const share = (part: { value: number; max: number } | null) =>
    part && part.max > 0 ? Math.min(1, part.value / part.max) : 0;
  const generated = state.generated ? { value: state.generated.n, max: state.generated.total } : null;
  const labelled = state.labelling ? { value: state.labelling.done, max: state.labelling.total } : null;
  const ratio = generated ? 0.3 * share(generated) + 0.7 * share(labelled) : share(labelled);
  return Math.min(0.99, ratio);
}

// ---------- train ----------

export interface StepPoint {
  /** Global step across epochs, used as the x axis. */
  x: number;
  epoch: number;
  step: number;
  loss: number;
}

export interface EpochPoint {
  epoch: number;
  loss: number | null;
  accuracy: number | null;
  ece: number | null;
}

export interface TrainState {
  device: { device: string; train: number; validation: number } | null;
  dropped: number;
  stepsPerEpoch: number | null;
  steps: StepPoint[];
  epochs: EpochPoint[];
  bestEpoch: number | null;
  savedPath: string | null;
  calibration: { temperature: number; before: Metrics | null; after: Metrics | null } | null;
  finalPath: string | null;
  warnings: string[];
}

export const initialTrainState: TrainState = {
  device: null,
  dropped: 0,
  stepsPerEpoch: null,
  steps: [],
  epochs: [],
  bestEpoch: null,
  savedPath: null,
  calibration: null,
  finalPath: null,
  warnings: [],
};

export function reduceTrain(state: TrainState, event: JobEvent): TrainState {
  switch (event.type) {
    case "device":
      return {
        ...state,
        device: { device: event.device, train: event.train, validation: event.validation },
      };
    case "dropped":
      return { ...state, dropped: event.n };
    case "step": {
      const point = {
        x: (event.epoch - 1) * event.total + event.step,
        epoch: event.epoch,
        step: event.step,
        loss: event.loss,
      };
      return { ...state, stepsPerEpoch: event.total, steps: [...state.steps, point] };
    }
    case "epoch": {
      const point = {
        epoch: event.epoch,
        loss: event.loss,
        accuracy: event.accuracy,
        ece: event.ece,
      };
      return { ...state, epochs: [...state.epochs.filter((e) => e.epoch !== event.epoch), point] };
    }
    case "saved": {
      const last = state.epochs[state.epochs.length - 1];
      return { ...state, savedPath: event.path, bestEpoch: last ? last.epoch : state.bestEpoch };
    }
    case "calibration":
      return {
        ...state,
        calibration: { temperature: event.temperature, before: event.before, after: event.after },
      };
    case "final":
      return { ...state, finalPath: event.path };
    case "warning":
      return { ...state, warnings: [...state.warnings, event.message] };
    default:
      return state;
  }
}

export function reduceTrainEvents(events: JobEvent[]): TrainState {
  return events.reduce(reduceTrain, initialTrainState);
}

/**
 * The epoch a training run is on, from its progress so far: the epoch of the last step,
 * or the one after the last validated epoch (never past the planned total).
 */
export function currentEpoch(state: TrainState, total: number): { current: number; total: number } | null {
  const lastStep = state.steps[state.steps.length - 1]?.epoch ?? 0;
  const lastValidated = state.epochs[state.epochs.length - 1]?.epoch ?? 0;
  const current = Math.min(Math.max(lastStep, lastValidated ? lastValidated + 1 : 0), total);
  return current > 0 ? { current, total } : null;
}

// ---------- train: the user-facing journey ----------

export type TrainingPhaseId = "prepare" | "train" | "validate" | "calibrate" | "ready";
export type TrainingPhaseState = "done" | "active" | "pending" | "failed";

export interface TrainingPhase {
  id: TrainingPhaseId;
  label: string;
  description: string;
  state: TrainingPhaseState;
  /** Short progress note for the phase ("Round 2 of 3"), when there is one. */
  detail?: string;
}

const PHASES: { id: TrainingPhaseId; label: string; description: string }[] = [
  { id: "prepare", label: "Preparing data", description: "Loading the dataset and the base model." },
  { id: "train", label: "Training", description: "The model learns from your examples, round by round." },
  { id: "validate", label: "Checking quality", description: "After each round it is tested on held-out examples." },
  { id: "calibrate", label: "Calibrating", description: "Tuning how confident its answers are." },
  { id: "ready", label: "Ready", description: "The trained model is saved and ready to use." },
];

/** Index of the phase a run is in, from its events so far (PHASES.length when finished). */
function phaseIndex(state: TrainState, epochsPlanned: number | undefined): number {
  if (state.finalPath) return PHASES.length;
  if (state.calibration) return 4;
  if (epochsPlanned && state.epochs.length >= epochsPlanned) return 3;
  const lastStep = state.steps[state.steps.length - 1];
  if (lastStep) {
    const roundEnded = state.stepsPerEpoch !== null && lastStep.step >= state.stepsPerEpoch;
    const checked = state.epochs.some((e) => e.epoch === lastStep.epoch);
    return roundEnded && !checked ? 2 : 1;
  }
  if (state.epochs.length > 0) return 1;
  return state.device ? 1 : 0;
}

/**
 * The ordered phases of a training run (prepare, train, validate, calibrate, ready), each
 * done, active, pending, or failed when the job failed or was cancelled while in it.
 */
export function trainingPhases(
  state: TrainState,
  epochsPlanned?: number,
  status?: JobStatus,
): TrainingPhase[] {
  const current = status === "succeeded" ? PHASES.length : phaseIndex(state, epochsPlanned);
  const stopped = status === "failed" || status === "cancelled";
  const round = currentEpoch(state, epochsPlanned ?? Number.MAX_SAFE_INTEGER);
  return PHASES.map((phase, i) => {
    const phaseState: TrainingPhaseState =
      i < current ? "done" : i > current ? "pending" : stopped ? "failed" : "active";
    let detail: string | undefined;
    if (phase.id === "train" && round && phaseState !== "done") {
      detail = epochsPlanned ? `Round ${round.current} of ${epochsPlanned}` : `Round ${round.current}`;
    }
    if (phase.id === "validate" && epochsPlanned && state.epochs.length > 0 && phaseState !== "done") {
      detail = `${state.epochs.length} of ${epochsPlanned} rounds checked`;
    }
    return { ...phase, state: phaseState, ...(detail ? { detail } : {}) };
  });
}

export interface OverallProgress {
  /** 0..1 over every planned training step; held at 0.99 until the final model is saved. */
  ratio: number;
  round: number;
  totalRounds: number;
}

/**
 * How far a whole training run is: steps done over steps planned, and the current round.
 * A finished run reports the last round it completed, which may be fewer than planned.
 */
export function overallProgress(
  state: TrainState,
  epochsPlanned?: number,
  status?: JobStatus,
): OverallProgress {
  const lastStep = state.steps[state.steps.length - 1];
  const seen = Math.max(lastStep?.epoch ?? 0, state.epochs[state.epochs.length - 1]?.epoch ?? 0);
  const totalRounds = epochsPlanned ?? Math.max(seen, 1);
  if (state.finalPath || status === "succeeded") {
    return { ratio: 1, round: Math.min(Math.max(seen, 1), totalRounds), totalRounds };
  }
  const round = currentEpoch(state, totalRounds)?.current ?? 0;
  if (!lastStep || !state.stepsPerEpoch) return { ratio: 0, round, totalRounds };
  const ratio = Math.min(0.99, lastStep.x / (state.stepsPerEpoch * totalRounds));
  return { ratio, round, totalRounds };
}

/**
 * Milliseconds left at the rate measured between two observations of the overall ratio,
 * or null when there is not enough progress (or time) to measure a rate.
 */
export function estimateRemainingMs(
  start: { at: number; ratio: number },
  now: { at: number; ratio: number },
): number | null {
  const progressed = now.ratio - start.ratio;
  const elapsed = now.at - start.at;
  if (progressed <= 0 || elapsed <= 0 || now.ratio >= 1) return null;
  return Math.round(((1 - now.ratio) * elapsed) / progressed);
}

export type LossTrend = "improving" | "flat" | "worse";

const trendOf = (first: number, last: number): LossTrend => {
  const change = (last - first) / Math.max(Math.abs(first), 1e-9);
  return change < -0.02 ? "improving" : change > 0.02 ? "worse" : "flat";
};

/**
 * Whether the errors are getting smaller: the validation loss of the last two rounds when
 * there are two, otherwise the first and last training step losses. Null below two points.
 */
export function lossTrend(state: TrainState): LossTrend | null {
  const checked = state.epochs.filter((e) => e.loss !== null);
  if (checked.length >= 2) {
    return trendOf(checked[checked.length - 2].loss as number, checked[checked.length - 1].loss as number);
  }
  if (state.steps.length >= 2) {
    return trendOf(state.steps[0].loss, state.steps[state.steps.length - 1].loss);
  }
  return null;
}

/** The model a training job writes: the last segment of its --output folder. */
export function trainedModelName(argv: string[], params: Record<string, ParamValue>): string | null {
  const flag = argv.find((arg) => arg.startsWith("--output="))?.slice("--output=".length);
  const output = flag || (params.output ? String(params.output) : "");
  const name = output.replace(/\\/g, "/").split("/").filter(Boolean).pop();
  return name ?? null;
}

/** A readable name for a training run: "support_v1 · default" (model · dataset). */
export function trainingRunLabel(job: { argv: string[]; params: Record<string, ParamValue> }): string {
  const model = trainedModelName(job.argv, job.params);
  const dataset = job.params.dataset ? String(job.params.dataset) : "";
  if (!model) return "Training run";
  return dataset ? `${model} · ${dataset}` : model;
}
