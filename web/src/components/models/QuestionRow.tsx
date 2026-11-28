import type { Question } from "@/api/types";
import { cn } from "@/lib/utils";

const TYPE_LABEL: Record<Question["type"], string> = {
  noul: "Yes / No",
  choice: "Multiple choice",
  score: "Score",
};

const TYPE_PILL: Record<Question["type"], string> = {
  noul: "bg-brand-tint text-primary",
  choice: "bg-secondary-container text-on-secondary-container",
  score: "bg-tertiary-fixed text-on-tertiary-fixed",
};

const PILL = "inline-flex items-center gap-1.5 rounded-sm px-2 py-0.5 font-mono text-code-sm font-semibold";

/** Presentational: one configured question with its type and options/levels. */
export function QuestionRow({ name, question }: { name: string; question: Question }) {
  return (
    <li className="flex min-w-0 flex-col gap-1.5 rounded-md bg-surface-low p-3 transition-colors hover:bg-surface-container">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="min-w-0 font-mono text-code-base font-semibold break-all text-foreground">{name}</span>
        {question?.type in TYPE_LABEL && (
          <span className={cn(PILL, TYPE_PILL[question.type])}>{TYPE_LABEL[question.type]}</span>
        )}
      </div>
      {question?.instructions && (
        <p className="text-body break-words text-muted-foreground">{question.instructions}</p>
      )}
      {question?.type === "choice" && Array.isArray(question.options) && question.options.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {question.options.map((option, index) => (
            <span key={index} className="rounded-sm bg-surface-container px-2 py-0.5 font-mono text-code-sm text-muted-foreground">
              {option}
            </span>
          ))}
        </div>
      )}
      {question?.type === "score" && Array.isArray(question.levels) && question.levels.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {question.levels.map((level, index) => (
            <span key={index} className="flex items-center gap-1.5">
              {index > 0 && <span aria-hidden="true" className="text-code-sm text-text-3">→</span>}
              <span className="rounded-sm bg-surface-container px-2 py-0.5 font-mono text-code-sm text-muted-foreground">
                {level}
              </span>
            </span>
          ))}
        </div>
      )}
    </li>
  );
}
