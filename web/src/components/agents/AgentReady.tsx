import { ArrowRight, Check, PartyPopper, X } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type AgentTab = "key" | "knowledge";

interface AgentReadyProps {
  name: string;
  hasKey: boolean;
  /** Documents in its knowledge base, when known. */
  documents?: number;
  /** The server variable read when no key is stored. */
  keyEnv?: string | null;
  onOpen: (tab: AgentTab) => void;
  onDismiss: () => void;
}

interface Item {
  title: string;
  body: ReactNode;
  done: boolean;
  action: ReactNode;
}

/** Presentational: shown right after creating an agent, a checklist of what to do next. */
export function AgentReady({ name, hasKey, documents, keyEnv, onOpen, onDismiss }: AgentReadyProps) {
  const docs = documents ?? 0;
  const items: Item[] = [
    {
      title: "Add an API key",
      body: hasKey ? (
        "A key is stored for this agent."
      ) : (
        <>
          Store the provider key here{keyEnv ? (
            <>
              , or set <code className="font-mono text-primary">{keyEnv}</code> on the server
            </>
          ) : null}
          .
        </>
      ),
      done: hasKey,
      action: (
        <Button variant="secondary" onClick={() => onOpen("key")}>
          {hasKey ? "Manage key" : "Store a key"}
        </Button>
      ),
    },
    {
      title: "Add documents",
      body:
        docs > 0
          ? `${docs} ${docs === 1 ? "document" : "documents"} in its knowledge base.`
          : "Upload the texts it should answer from: FAQs, policies, manuals.",
      done: docs > 0,
      action: (
        <Button variant="secondary" onClick={() => onOpen("knowledge")}>
          Upload documents
        </Button>
      ),
    },
    {
      title: "Use it in a graph",
      body: "A graph routes each message to the agent that fits it best.",
      done: false,
      action: (
        <Button asChild>
          <Link to="/graphs/new">
            Create a graph
            <ArrowRight />
          </Link>
        </Button>
      ),
    },
  ];

  return (
    <section aria-labelledby="agent-ready" className="flex flex-col gap-4 rounded-xl bg-brand-tint p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <PartyPopper aria-hidden="true" className="mt-1 size-6 shrink-0 text-primary" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 id="agent-ready" className="text-headline-sm font-semibold text-foreground">
            Your agent {name} is ready
          </h2>
          <p className="text-body text-muted-foreground">Three more steps and it can answer real messages.</p>
        </div>
        <Button variant="ghost" size="icon" onClick={onDismiss} aria-label="Dismiss" className="size-11 shrink-0">
          <X />
        </Button>
      </div>
      <ol className="flex flex-col gap-3">
        {items.map((item, i) => (
          <li
            key={item.title}
            className="flex flex-col gap-3 rounded-xl bg-surface-low p-3 ring-1 ring-border/60 sm:flex-row sm:items-center"
          >
            <span
              aria-hidden="true"
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-full font-mono text-caption font-semibold",
                item.done ? "bg-primary text-primary-foreground" : "bg-surface-high text-foreground",
              )}
            >
              {item.done ? <Check className="size-4" /> : i + 1}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <p className="text-body font-semibold text-foreground">
                {item.title}
                {item.done && <span className="sr-only">(done)</span>}
              </p>
              <p className="text-caption text-muted-foreground">{item.body}</p>
            </div>
            <div className="shrink-0">{item.action}</div>
          </li>
        ))}
      </ol>
    </section>
  );
}
