import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/api/client";
import type { Decision, EvaluateEntry, ModelEntry, QuestionsMap } from "@/api/types";
import { DEFAULT_NAME, useActiveModel, useDecide, useEvaluate, useQuestions } from "@/hooks/queries";
import { parseStateInput } from "@/lib/format";

/** One exchange of the chat: the state the user sent and the model's answer to it. */
export interface ChatTurn {
  id: number;
  /** The state as the user typed it. */
  state: string;
  status: "pending" | "done" | "error";
  decision?: Decision;
  error?: string;
  latencyMs?: number;
  device?: string;
  temperature?: number;
}

/** The latest run of one case, with the time it ran (epoch milliseconds). */
export interface CaseResult extends EvaluateEntry {
  ranAt: number;
}

/** What the model page can do with its model; owned by the layout. */
export interface ModelActions {
  onLoad: () => void;
  /** Loads the model when another one is active; resolves once it is the active one. */
  ensureLoaded: () => Promise<unknown>;
  onDelete: () => void;
  /** The model lives under models/<project>/ (legacy root folders cannot be deleted). */
  isProjectModel: boolean;
  /** A project model that is not the active one. */
  canDelete: boolean;
  /** This model is being loaded right now. */
  loading: boolean;
  /** Any model is being loaded (the Load buttons are disabled meanwhile). */
  loadPending: boolean;
  deleting: boolean;
}

export interface ChatWorkspace {
  turns: ChatTurn[];
  sending: boolean;
  /** The text in the composer, kept here so it survives switching tabs. */
  draft: string;
  setDraft: (text: string) => void;
  send: (state: string) => Promise<void>;
  /** Starts a new conversation. */
  clear: () => void;
  /** The question set the chat questions were taken from. */
  questionSet: string;
  setQuestionSet: (name: string) => void;
  /** The questions JSON the chat sends with every state (editable in Settings). */
  questionsText: string;
  setQuestionsText: (text: string) => void;
}

export interface TestsWorkspace {
  caseSet: string;
  /** Opens another case set; results of the previous one are dropped. */
  openCaseSet: (name: string) => void;
  /** As typed: may be invalid (check it with nameError before running). */
  questionSet: string;
  setQuestionSet: (name: string) => void;
  /** Latest result per case name. */
  results: Record<string, CaseResult>;
  running: ReadonlySet<string>;
  /** Runs cases against this model (loading it first); null when the run failed. */
  run: (caseNames: string[]) => Promise<CaseResult[] | null>;
  forget: (caseName: string) => void;
}

export interface ModelWorkspace {
  model: ModelEntry;
  actions: ModelActions;
  chat: ChatWorkspace;
  tests: TestsWorkspace;
}

const ModelWorkspaceContext = createContext<ModelWorkspace | null>(null);

/** The workspace of the model page the component is rendered in. */
export function useModelWorkspace(): ModelWorkspace {
  const workspace = useContext(ModelWorkspaceContext);
  if (!workspace) throw new Error("useModelWorkspace must be used inside a ModelWorkspaceProvider");
  return workspace;
}

function parseQuestions(text: string): QuestionsMap {
  const parsed = JSON.parse(text) as unknown;
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("questions must be a JSON object");
  }
  return parsed as QuestionsMap;
}

function useChatWorkspace(): ChatWorkspace {
  const [questionSet, setQuestionSetState] = useState(DEFAULT_NAME);
  const questions = useQuestions(questionSet);
  const active = useActiveModel();
  const decide = useDecide();
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [draft, setDraft] = useState("");
  // null until edited: the text then follows the question set as it loads or changes.
  const [editedText, setEditedText] = useState<string | null>(null);
  const nextId = useRef(1);
  const fetchedText = questions.data ? JSON.stringify(questions.data.questions, null, 2) : "";
  const questionsText = editedText ?? fetchedText;
  const activeModel = active.data?.active;

  const update = (id: number, patch: Partial<ChatTurn>) =>
    setTurns((current) => current.map((turn) => (turn.id === id ? { ...turn, ...patch } : turn)));

  const send = async (state: string) => {
    const text = state.trim();
    if (!text) return;
    const id = nextId.current++;
    setTurns((current) => [...current, { id, state: text, status: "pending" }]);
    let parsed: QuestionsMap;
    try {
      parsed = parseQuestions(questionsText);
    } catch (error) {
      update(id, { status: "error", error: `Invalid questions JSON: ${(error as Error).message}` });
      return;
    }
    const started = performance.now();
    try {
      const decision = await decide.mutateAsync({ state: parseStateInput(text), questions: parsed });
      update(id, {
        status: "done",
        decision,
        latencyMs: performance.now() - started,
        device: activeModel?.device,
        temperature: activeModel?.temperature,
      });
    } catch (error) {
      update(id, { status: "error", error: errorMessage(error) });
    }
  };

  return {
    turns,
    sending: turns.some((turn) => turn.status === "pending"),
    draft,
    setDraft,
    send,
    clear: () => setTurns([]),
    questionSet,
    setQuestionSet: (name: string) => {
      setQuestionSetState(name);
      setEditedText(null);
    },
    questionsText,
    setQuestionsText: setEditedText,
  };
}

function useTestsWorkspace(model: ModelEntry, ensureLoaded: () => Promise<unknown>): TestsWorkspace {
  const [caseSet, setCaseSet] = useState(DEFAULT_NAME);
  const [questionSet, setQuestionSetState] = useState(DEFAULT_NAME);
  const evaluate = useEvaluate();
  // Results belong to one case set + question set; changing either clears them.
  const [results, setResults] = useState<Record<string, CaseResult>>({});
  const [running, setRunning] = useState<ReadonlySet<string>>(new Set());

  const setRunningFor = useCallback(
    (caseNames: string[], on: boolean) =>
      setRunning((current) => {
        const next = new Set(current);
        for (const name of caseNames) {
          if (on) next.add(name);
          else next.delete(name);
        }
        return next;
      }),
    [],
  );

  const run = async (caseNames: string[]): Promise<CaseResult[] | null> => {
    if (!caseNames.length) return null;
    setRunningFor(caseNames, true);
    try {
      await ensureLoaded();
    } catch (error) {
      toast.error(`Could not load ${model.folder}`, { description: errorMessage(error) });
      setRunningFor(caseNames, false);
      return null;
    }
    try {
      const entries = await evaluate.mutateAsync({
        casesSet: caseSet,
        questionSet: questionSet.trim() || DEFAULT_NAME,
        caseNames,
      });
      const ranAt = Date.now();
      const ran = entries.map((entry) => ({ ...entry, ranAt }));
      setResults((current) => ({ ...current, ...Object.fromEntries(ran.map((entry) => [entry.name, entry])) }));
      return ran;
    } catch (error) {
      toast.error("Evaluation failed", { description: errorMessage(error) });
      return null;
    } finally {
      setRunningFor(caseNames, false);
    }
  };

  return {
    caseSet,
    openCaseSet: (name: string) => {
      setCaseSet(name);
      setResults({});
    },
    questionSet,
    setQuestionSet: (name: string) => {
      setQuestionSetState(name);
      setResults({});
    },
    results,
    running,
    run,
    forget: (caseName: string) => setResults(({ [caseName]: _removed, ...rest }) => rest),
  };
}

/**
 * Container: the state the tabs of one model page share (chat history, the questions the
 * chat sends, the case set the tests run and their results), so switching tabs keeps it.
 * Runs live here too: a chat answer or a test run that finishes on another tab still lands.
 */
export function ModelWorkspaceProvider({
  model,
  actions,
  children,
}: {
  model: ModelEntry;
  actions: ModelActions;
  children: ReactNode;
}) {
  const chat = useChatWorkspace();
  const tests = useTestsWorkspace(model, actions.ensureLoaded);
  return <ModelWorkspaceContext.Provider value={{ model, actions, chat, tests }}>{children}</ModelWorkspaceContext.Provider>;
}
