import { ChevronDown } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useState, type ReactNode } from "react";
import { Collapse } from "@/components/motion/primitives";
import { cn } from "@/lib/utils";

interface AdvancedProps {
  /** Toggle text, e.g. "Advanced settings". */
  label?: string;
  /** One line telling beginners they can skip it. */
  hint?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}

/** Presentational: optional settings hidden behind a toggle (progressive disclosure). */
export function Advanced({ label = "Advanced settings", hint, defaultOpen = false, children }: AdvancedProps) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-0.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="flex min-h-11 w-fit cursor-pointer items-center gap-2 rounded-md text-body font-medium text-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <ChevronDown
            aria-hidden="true"
            className={cn("size-4 transition-transform duration-200", open && "rotate-180")}
          />
          {label}
        </button>
        {hint && !open && <p className="text-caption text-text-3">{hint}</p>}
      </div>
      <AnimatePresence initial={false}>{open && <Collapse>{children}</Collapse>}</AnimatePresence>
    </div>
  );
}
