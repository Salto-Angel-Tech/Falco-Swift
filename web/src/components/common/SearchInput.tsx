import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";

interface SearchInputProps {
  /** Accessible name and placeholder, e.g. "Filter agents". */
  label: string;
  value: string;
  onChange: (value: string) => void;
}

/** Presentational: a compact search box for page header actions. */
export function SearchInput({ label, value, onChange }: SearchInputProps) {
  return (
    <div className="relative w-full sm:w-56">
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-text-3"
      />
      <Input
        type="search"
        aria-label={label}
        placeholder={`${label}…`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="pl-8"
      />
    </div>
  );
}
