import {
  ArrowUp,
  Braces,
  Check,
  CircleAlert,
  Copy,
  Eraser,
  LoaderCircle,
  MessageSquarePlus,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { errorMessage } from "@/api/client";
import { CodeFigure } from "@/components/brand/CodeFigure";
import { modelDetailPath } from "@/components/layout/nav";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCases } from "@/hooks/queries";
import { fixed, stateToInput } from "@/lib/format";
import { parseQuestionsMap } from "@/lib/predictions";
import { useModelWorkspace, type ChatTurn } from "./ModelWorkspaceContext";
import { PredictionView } from "./PredictionView";

/** Example states offered on an empty conversation. */
const EXAMPLES = [
  "I was charged twice this month and nobody answers my emails.",
  "How do I change the email address on my account?",
  "The app crashes every time I upload a photo.",
];

/** Tallest the composer grows before it scrolls, in px. */
const COMPOSER_MAX_HEIGHT = 240;

function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <p className="m-0 max-w-[85%] rounded-2xl rounded-br-md bg-surface-container px-4 py-2.5 text-body break-words whitespace-pre-wrap text-foreground">
        {text}
      </p>
    </div>
  );
}

function ModelReply({ turn, onViewJson }: { turn: ChatTurn; onViewJson: () => void }) {
  if (turn.status === "pending") {
    return (
      <div className="flex items-center gap-2 px-1 text-body text-muted-foreground">
        <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
        Thinking...
      </div>
    );
  }
  if (turn.status === "error") {
    return (
      <Alert variant="destructive" className="max-w-[85%]">
        <CircleAlert />
        <AlertDescription>{turn.error}</AlertDescription>
      </Alert>
    );
  }
  const meta = [
    turn.latencyMs !== undefined ? `${Math.round(turn.latencyMs)} ms` : null,
    turn.device ?? null,
    turn.temperature !== undefined ? `T=${fixed(turn.temperature, 3)}` : null,
  ].filter(Boolean);
  return (
    <div className="flex flex-col gap-3 rounded-xl bg-surface-low p-4 ring-1 ring-border/60">
      {turn.decision && <PredictionView decision={turn.decision} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-code-sm text-text-3">{meta.join(" · ")}</span>
        <Button variant="ghost" className="h-10 px-3" onClick={onViewJson}>
          <Braces />
          View JSON
        </Button>
      </div>
    </div>
  );
}

function JsonDialog({ turn, onClose }: { turn: ChatTurn | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const json = turn?.decision ? JSON.stringify(turn.decision, null, 2) : "";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(json);
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1500);
    } catch (error) {
      toast.error("Could not copy", { description: errorMessage(error) });
    }
  };

  return (
    <Dialog open={turn !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="text-headline-sm">Response JSON</DialogTitle>
          <DialogDescription>The raw answer of POST /api/decide for this message.</DialogDescription>
        </DialogHeader>
        <CodeFigure
          caption="Response · POST /api/decide"
          preClassName="max-h-[60dvh]"
          label="Decide response JSON"
          meta={
            <Button variant="ghost" size="sm" className="h-8 text-code-foreground/80" onClick={copy}>
              {copied ? <Check /> : <Copy />}
              {copied ? "Copied!" : "Copy"}
            </Button>
          }
        >
          {json}
        </CodeFigure>
      </DialogContent>
    </Dialog>
  );
}

function Suggestion({ label, onPick }: { label: string; onPick: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      className="min-h-10 max-w-full truncate rounded-full bg-surface-low px-4 py-2 text-left text-body text-foreground ring-1 ring-border/60 transition-colors outline-none hover:bg-surface-container focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      {label}
    </button>
  );
}

/**
 * Container: a conversation with the model. Each message is a state; the model answers
 * the chat's questions about it. History lives in the model workspace, so it survives
 * switching tabs.
 */
export function ModelChat() {
  const { model, actions, chat, tests } = useModelWorkspace();
  const cases = useCases(tests.caseSet);
  const [jsonTurn, setJsonTurn] = useState<ChatTurn | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const questions = useMemo(() => parseQuestionsMap(chat.questionsText), [chat.questionsText]);
  const questionCount = questions ? Object.keys(questions).length : 0;
  const disabled = !model.active;
  const canSend = !disabled && !chat.sending && !!chat.draft.trim();
  const savedCases = (cases.data ?? []).filter((item) => !item.error);

  // Grows with its text up to COMPOSER_MAX_HEIGHT, then scrolls.
  useLayoutEffect(() => {
    const element = composer.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, COMPOSER_MAX_HEIGHT)}px`;
  }, [chat.draft]);

  useEffect(() => {
    if (chat.turns.length) end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [chat.turns]);

  const submit = () => {
    if (!canSend) return;
    const text = chat.draft;
    chat.setDraft("");
    void chat.send(text);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  const fill = (text: string) => {
    chat.setDraft(text);
    composer.current?.focus();
  };

  const loadCase = (name: string) => {
    const found = cases.data?.find((item) => item.name === name);
    if (found) fill(stateToInput(found.state));
  };

  return (
    <section aria-label={`Chat with ${model.name}`} className="flex min-h-[calc(100dvh-14rem)] flex-col">
      <div className="mx-auto flex w-full max-w-[760px] flex-1 flex-col gap-6 pb-6">
        {disabled && (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-xl bg-surface-low px-6 py-10 text-center">
            <p className="max-w-[48ch] text-body text-muted-foreground">
              The chat answers with the loaded model. Load {model.name} to chat with it.
            </p>
            <Button
              className="h-10 px-4"
              onClick={actions.onLoad}
              disabled={!model.complete || actions.loadPending}
            >
              <Upload />
              {actions.loading ? "Loading..." : "Load"}
            </Button>
          </div>
        )}

        {!disabled && chat.turns.length === 0 && (
          <div className="flex flex-1 flex-col justify-center gap-5 py-8">
            <div>
              <h3 className="text-headline-md">Try {model.name}</h3>
              <p className="mt-1 text-body text-muted-foreground">
                Write a state as plain text or JSON and the model answers its questions about it.
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <span className="label-caps text-text-3">Examples</span>
              <div className="flex flex-wrap gap-2">
                {EXAMPLES.map((example) => (
                  <Suggestion key={example} label={example} onPick={() => fill(example)} />
                ))}
              </div>
            </div>
            {savedCases.length > 0 && (
              <div className="flex flex-col gap-2">
                <span className="label-caps text-text-3">Saved cases</span>
                <div className="flex flex-wrap gap-2">
                  {savedCases.slice(0, 8).map((item) => (
                    <Suggestion key={item.name} label={item.name} onPick={() => fill(stateToInput(item.state))} />
                  ))}
                </div>
              </div>
            )}
            <span className="flex items-center gap-1.5 text-caption text-muted-foreground">
              <ShieldCheck aria-hidden="true" className="size-4" />
              Local classifier · zero external calls
            </span>
          </div>
        )}

        <div role="log" aria-label="Conversation" aria-live="polite" className="flex flex-col gap-5">
          {chat.turns.map((turn) => (
            <div key={turn.id} className="flex flex-col gap-3">
              <UserBubble text={turn.state} />
              <ModelReply turn={turn} onViewJson={() => setJsonTurn(turn)} />
            </div>
          ))}
          <div ref={end} />
        </div>
      </div>

      <div className="sticky bottom-0 z-10 -mx-1 bg-transparent px-1 pb-4">
        <form
          className="glass-strong mx-auto flex w-full max-w-[760px] flex-col gap-2 rounded-2xl border p-3"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div className="flex items-end gap-2">
            <textarea
              ref={composer}
              aria-label="Message"
              rows={2}
              value={chat.draft}
              disabled={disabled}
              onChange={(event) => chat.setDraft(event.target.value)}
              onKeyDown={onKeyDown}
              placeholder={disabled ? `Load ${model.name} to chat` : "Message the model (Enter sends, Shift+Enter adds a line)"}
              className="max-h-60 min-h-14 flex-1 resize-none overflow-y-auto rounded-md bg-transparent px-2 py-2 text-[15px] leading-6 text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60"
            />
            <Button type="submit" size="icon" aria-label="Send" className="size-10 shrink-0 rounded-full" disabled={!canSend}>
              {chat.sending ? <LoaderCircle className="animate-spin" /> : <ArrowUp />}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {savedCases.length > 0 && (
              <Select value="" onValueChange={loadCase} disabled={disabled}>
                <SelectTrigger aria-label="Load a saved case" className="h-10 text-caption">
                  <SelectValue placeholder="Load case" />
                </SelectTrigger>
                <SelectContent>
                  {savedCases.map((item) => (
                    <SelectItem key={item.name} value={item.name}>
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Button
              type="button"
              variant="ghost"
              className="h-10 px-3"
              disabled={!chat.draft}
              onClick={() => chat.setDraft("")}
            >
              <Eraser />
              Clear
            </Button>
            {chat.turns.length > 0 && (
              <Button type="button" variant="ghost" className="h-10 px-3" onClick={chat.clear} disabled={chat.sending}>
                <MessageSquarePlus />
                New chat
              </Button>
            )}
            <p className="m-0 ml-auto text-caption text-muted-foreground">
              Answers {questionCount} {questionCount === 1 ? "question" : "questions"} from set{" "}
              <span className="font-mono text-foreground">{chat.questionSet}</span> ·{" "}
              <Link
                to={modelDetailPath(model.name, "settings")}
                className="inline-flex min-h-10 items-center rounded-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                Change
              </Link>
            </p>
          </div>
        </form>
      </div>

      <JsonDialog turn={jsonTurn} onClose={() => setJsonTurn(null)} />
    </section>
  );
}
