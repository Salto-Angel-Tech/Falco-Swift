import { ChevronRight } from "lucide-react";

const TERMS: { term: string; meaning: string }[] = [
  { term: "state", meaning: "The input Falco decides on: a message, a ticket, any JSON." },
  { term: "question", meaning: "A decision with fixed answers that the model learns to make." },
  { term: "teacher", meaning: "The LLM that labels example states with answers to your questions." },
  { term: "dataset", meaning: "States labelled by the teacher, used to train a model." },
  { term: "case", meaning: "A saved state with expected answers, used to evaluate a model." },
  { term: "agent", meaning: "An LLM with its own knowledge base and API key that answers requests." },
  { term: "router", meaning: "The step where Falco's decision picks which agent answers." },
  { term: "graph", meaning: "The routing map from Falco's decisions to agents." },
];

/** Presentational: one-line definitions of Falco's vocabulary, collapsed by default. */
export function Glossary() {
  return (
    <details className="glass-subtle group rounded-xl border">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-5 py-4 text-headline-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden="true"
          className="size-4 text-text-3 transition-transform duration-200 ease-brand group-open:rotate-90"
        />
        Glossary
      </summary>
      <dl className="grid grid-cols-1 gap-x-8 gap-y-3 px-5 pb-5 sm:grid-cols-2">
        {TERMS.map(({ term, meaning }) => (
          <div key={term} className="min-w-0">
            <dt className="font-mono text-code-sm font-semibold text-primary">{term}</dt>
            <dd className="mt-0.5 text-caption text-muted-foreground">{meaning}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
