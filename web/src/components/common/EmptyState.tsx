import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

interface EmptyStateProps {
  icon: LucideIcon;
  /** What is missing and why it matters. */
  children: ReactNode;
  /** Call to action, e.g. a "New agent" button. */
  action?: ReactNode;
}

/** Presentational: an icon, a short message and an optional call to action. */
export function EmptyState({ icon: Icon, children, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl bg-surface-low px-6 py-10 text-center">
      <Icon aria-hidden="true" className="size-8 text-text-3" />
      <p className="max-w-[48ch] text-body text-muted-foreground">{children}</p>
      {action}
    </div>
  );
}
