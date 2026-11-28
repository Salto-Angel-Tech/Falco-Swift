import { Check, ChevronsUpDown, RefreshCw } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { CatalogModel } from "@/api/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface ModelSelectProps {
  value: string;
  onChange: (id: string) => void;
  models: CatalogModel[];
  /** The provider's default model, tagged "default". */
  defaultId?: string | null;
  loading?: boolean;
  /** True when the list includes the provider's live listing. */
  live?: boolean;
  warning?: string | null;
  /** Shows a refresh button when set. */
  onRefresh?: () => void;
  refreshing?: boolean;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  className?: string;
}

interface Option extends CatalogModel {
  missing: boolean;
}

/**
 * Presentational: a searchable select over a model catalog. The search box only filters the
 * list, so the value is always one of the options (no free-text model ids). A value missing
 * from the catalog stays selectable, tagged "not in catalog".
 */
export function ModelSelect({
  value,
  onChange,
  models,
  defaultId,
  loading = false,
  live = false,
  warning,
  onRefresh,
  refreshing = false,
  disabled = false,
  id,
  "aria-label": ariaLabel,
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
  className,
}: ModelSelectProps) {
  const generated = useId();
  const listId = `${id ?? generated}-listbox`;
  const optionId = (index: number) => `${listId}-${index}`;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const options = useMemo<Option[]>(() => {
    const listed = models.map((model) => ({ ...model, missing: false }));
    if (value && !loading && !models.some((model) => model.id === value)) {
      listed.push({ id: value, label: value, source: "catalog", missing: true });
    }
    return listed;
  }, [models, value, loading]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return options;
    return options.filter(
      (option) => option.id.toLowerCase().includes(needle) || option.label.toLowerCase().includes(needle),
    );
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  useEffect(() => {
    if (open) searchRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (open) document.getElementById(optionId(active))?.scrollIntoView({ block: "nearest" });
    // optionId only depends on listId, which is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, active]);

  const show = () => {
    if (disabled) return;
    setQuery("");
    setActive(Math.max(0, options.findIndex((option) => option.id === value)));
    setOpen(true);
  };

  const close = (focusTrigger = true) => {
    setOpen(false);
    if (focusTrigger) triggerRef.current?.focus();
  };

  const pick = (option: Option) => {
    if (option.id !== value) onChange(option.id);
    close();
  };

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      show();
    }
  };

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const last = filtered.length - 1;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => Math.min(last, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActive(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActive(Math.max(0, last));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const option = filtered[active];
      if (option) pick(option);
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Tab") {
      close(false);
    }
  };

  const selected = options.find((option) => option.id === value);
  const placeholder = loading ? "Loading models..." : "Pick a model";

  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <div className="flex min-w-0 items-center gap-2">
        <div ref={rootRef} className="relative min-w-0 flex-1">
          <button
            ref={triggerRef}
            id={id}
            type="button"
            role="combobox"
            aria-label={ariaLabel}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            disabled={disabled}
            onClick={() => (open ? close() : show())}
            onKeyDown={onTriggerKeyDown}
            className={cn(
              "flex h-9 w-full items-center justify-between gap-2 rounded-md border border-input bg-card px-3 py-2 text-left text-body shadow-xs transition-[color,box-shadow] outline-none",
              "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
              "aria-invalid:border-destructive aria-invalid:ring-destructive/20",
            )}
          >
            <span className={cn("truncate font-mono text-code-sm", !value && "text-muted-foreground")}>
              {value || placeholder}
              {selected?.missing && <span className="ml-2 text-muted-foreground">(not in catalog)</span>}
            </span>
            <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
          </button>
          {open && (
            <div className="absolute z-50 mt-1 w-full min-w-[16rem] overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-md">
              <div className="border-b border-border p-1.5">
                <input
                  ref={searchRef}
                  type="search"
                  aria-label="Search models"
                  aria-controls={listId}
                  aria-activedescendant={filtered[active] ? optionId(active) : undefined}
                  aria-autocomplete="list"
                  placeholder="Search models..."
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setActive(0);
                  }}
                  onKeyDown={onSearchKeyDown}
                  className="h-8 w-full rounded-sm bg-transparent px-2 text-body outline-none placeholder:text-muted-foreground"
                />
              </div>
              <ul id={listId} role="listbox" aria-label={ariaLabel ?? "Models"} className="max-h-64 overflow-y-auto p-1">
                {filtered.map((option, index) => {
                  const isSelected = option.id === value;
                  return (
                    <li
                      key={option.id}
                      id={optionId(index)}
                      role="option"
                      aria-selected={isSelected}
                      data-value={option.id}
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => pick(option)}
                      className={cn(
                        "flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-body",
                        index === active && "bg-accent text-accent-foreground",
                      )}
                    >
                      <Check className={cn("size-4 shrink-0", isSelected ? "opacity-100" : "opacity-0")} />
                      <span className="truncate font-mono text-code-sm">{option.id}</span>
                      {option.label !== option.id && (
                        <span className="truncate text-caption text-muted-foreground">{option.label}</span>
                      )}
                      <span className="ml-auto flex shrink-0 gap-1">
                        {option.id === defaultId && <Badge variant="success">default</Badge>}
                        {option.missing && <Badge variant="warning">not in catalog</Badge>}
                      </span>
                    </li>
                  );
                })}
                {filtered.length === 0 && (
                  <li role="presentation" className="px-2 py-1.5 text-caption text-muted-foreground">
                    No models match.
                  </li>
                )}
              </ul>
            </div>
          )}
        </div>
        <Badge variant={live ? "info" : "muted"} title={live ? "Includes the provider's live list" : "Curated catalog"}>
          {live ? "live" : "catalog"}
        </Badge>
        {onRefresh && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Refresh models"
            disabled={disabled || refreshing}
            onClick={onRefresh}
          >
            <RefreshCw className={cn(refreshing && "animate-spin")} />
          </Button>
        )}
      </div>
      {warning && <p className="text-caption text-text-3">{warning}</p>}
    </div>
  );
}
