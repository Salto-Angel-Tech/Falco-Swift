import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

interface PageHeaderProps {
  /** Short context shown as an emerald mono badge next to the title (e.g. "Step 03 · Serve"). */
  eyebrow?: string;
  title: string;
  description?: ReactNode;
  /** Right-aligned controls or status pills. */
  actions?: ReactNode;
  /** A link back to the parent page, shown above the title (e.g. "Agents" on an agent). */
  back?: { to: string; label: string };
}

export function PageHeader({ eyebrow, title, description, actions, back }: PageHeaderProps) {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {back && (
          <Link
            to={back.to}
            className="group mb-1.5 inline-flex items-center gap-1 text-caption font-semibold text-muted-foreground transition-colors hover:text-primary focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <ArrowLeft aria-hidden="true" className="size-3.5 transition-transform duration-300 ease-brand group-hover:-translate-x-0.5" />
            {back.label}
          </Link>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-headline-md">{title}</h1>
          {eyebrow && (
            <span className="rounded-sm bg-brand-tint px-2 py-0.5 font-mono text-code-sm font-semibold text-primary">
              {eyebrow}
            </span>
          )}
        </div>
        {description && (
          <p className="mt-1 max-w-[72ch] text-body text-muted-foreground">{description}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
