import { ChevronDown, ChevronRight } from "lucide-react";
import { Fragment } from "react";
import { Eyebrow } from "@/components/brand/Eyebrow";
import { cn } from "@/lib/utils";

interface FlowNode {
  label: string;
  detail: string;
}

const REQUEST_FLOW: FlowNode[] = [
  { label: "Request", detail: "A user message or event arrives." },
  { label: "Falco decides", detail: "The model answers your questions in milliseconds." },
  { label: "Agent (RAG + LLM)", detail: "The routed agent searches its knowledge base." },
  { label: "Answer", detail: "The agent replies with its own LLM and API key." },
];

const TRAINING_FLOW = ["Questions", "Teacher labels", "Train", "Model"];

/** A flow of nodes: stacked with down arrows on mobile, in a row from md up. */
function RequestFlow() {
  return (
    <ol aria-label="Request flow" className="mt-4 flex list-none flex-col items-stretch gap-2 p-0 md:flex-row md:items-stretch">
      {REQUEST_FLOW.map((node, index) => (
        <Fragment key={node.label}>
          <li
            className={cn(
              "min-w-0 flex-1 rounded-lg bg-surface-low px-4 py-3",
              index === 1 && "bg-surface-container ring-1 ring-foreground/10",
            )}
          >
            <div className={cn("text-body font-semibold", index === 1 && "text-primary")}>{node.label}</div>
            <p className="mt-0.5 text-caption text-muted-foreground">{node.detail}</p>
          </li>
          {index < REQUEST_FLOW.length - 1 && (
            <li aria-hidden="true" className="flex shrink-0 items-center justify-center text-text-3">
              <ChevronDown className="size-4 md:hidden" />
              <ChevronRight className="hidden size-4 md:block" />
            </li>
          )}
        </Fragment>
      ))}
    </ol>
  );
}

/** Presentational: how a request flows through Falco, and how the model behind it is made. */
export function HowItWorks() {
  return (
    <section aria-labelledby="how-title">
      <Eyebrow>How it works</Eyebrow>
      <h2 id="how-title" className="mt-2 text-headline-md">
        One decision, the right agent
      </h2>
      <RequestFlow />
      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="label-caps text-text-3">Behind it</span>
        <ol aria-label="Training flow" className="flex list-none flex-wrap items-center gap-1.5 p-0">
          {TRAINING_FLOW.map((label, index) => (
            <li key={label} className="flex items-center gap-1.5">
              <span className="rounded-sm bg-surface-container px-2 py-0.5 font-mono text-code-sm text-muted-foreground">
                {label}
              </span>
              {index < TRAINING_FLOW.length - 1 && (
                <ChevronRight aria-hidden="true" className="size-3.5 text-text-3" />
              )}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
