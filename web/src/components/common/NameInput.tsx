import { useId, type ComponentProps } from "react";
import { Input } from "@/components/ui/input";

/** Dataset names: the backend accepts A-Z a-z 0-9 _ - only. */
export const NAME_PATTERN = /^[A-Za-z0-9_-]+$/;

export function nameError(value: string): string | null {
  return value && !NAME_PATTERN.test(value) ? "Use only A-Z a-z 0-9 _ -" : null;
}

interface NameInputProps extends Omit<ComponentProps<typeof Input>, "list" | "type"> {
  /** Existing names offered as suggestions; any new valid name can still be typed. */
  suggestions?: string[];
}

/** A text input that suggests existing dataset names (select one or type a new one). */
export function NameInput({ suggestions = [], className, ...props }: NameInputProps) {
  const listId = useId();
  return (
    <>
      <Input
        {...props}
        type="text"
        list={listId}
        autoComplete="off"
        spellCheck={false}
        className={className ?? "font-mono"}
      />
      <datalist id={listId}>
        {suggestions.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
    </>
  );
}
