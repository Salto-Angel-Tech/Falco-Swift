import type { LucideIcon } from "lucide-react";
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface Choice<V extends string = string> {
  value: V;
  title: string;
  /** One line explaining when to pick it. */
  description?: ReactNode;
  icon?: LucideIcon;
  recommended?: boolean;
  /** Small technical note under the description (e.g. "2 rounds · batch 8"). */
  detail?: ReactNode;
}

interface ChoiceCardsProps<V extends string> {
  /** Accessible name of the group. */
  label: string;
  options: Choice<V>[];
  value: V | null;
  onChange: (value: V) => void;
  /** Grid columns from `sm` up (defaults to the number of options, at most 3). */
  columns?: 1 | 2 | 3 | 4;
  disabled?: boolean;
  className?: string;
}

const COLUMNS = {
  1: "",
  2: "sm:grid-cols-2",
  3: "sm:grid-cols-3",
  4: "sm:grid-cols-2 lg:grid-cols-4",
} as const;

/**
 * Presentational: a visual radio group. Each card has an icon, a title and a one-line
 * explanation; arrow keys move the choice, like a native radio group.
 */
export function ChoiceCards<V extends string>({
  label,
  options,
  value,
  onChange,
  columns,
  disabled,
  className,
}: ChoiceCardsProps<V>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const cols = columns ?? (Math.min(Math.max(options.length, 1), 3) as 1 | 2 | 3);
  const checkedIndex = options.findIndex((o) => o.value === value);
  const focusable = checkedIndex >= 0 ? checkedIndex : 0;

  const onKeyDown = (event: KeyboardEvent, i: number) => {
    const delta =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (!delta) return;
    event.preventDefault();
    const target = (i + delta + options.length) % options.length;
    onChange(options[target].value);
    refs.current[target]?.focus();
  };

  return (
    <div role="radiogroup" aria-label={label} className={cn("grid gap-3", COLUMNS[cols], className)}>
      {options.map((option, i) => {
        const Icon = option.icon;
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={i === focusable ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              "flex min-h-11 min-w-0 cursor-pointer flex-col gap-2 rounded-xl p-4 text-left ring-1 transition-[background-color,box-shadow] duration-200 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60",
              checked ? "bg-foreground/[0.06] ring-2 ring-foreground/40" : "bg-surface-low ring-border/60 hover:bg-surface-container",
            )}
          >
            <span className="flex min-w-0 flex-wrap items-center gap-2">
              {Icon && <Icon aria-hidden="true" className="size-5 shrink-0 text-primary" />}
              <span className="text-body font-semibold text-foreground">{option.title}</span>
              {option.recommended && (
                <span className="rounded-full bg-primary/15 px-2 py-0.5 text-caption font-medium text-primary">
                  Recommended
                </span>
              )}
            </span>
            {option.description && <span className="text-caption text-muted-foreground">{option.description}</span>}
            {option.detail && <span className="font-mono text-caption text-text-3">{option.detail}</span>}
          </button>
        );
      })}
    </div>
  );
}
