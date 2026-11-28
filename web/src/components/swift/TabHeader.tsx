import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

interface TabHeaderProps {
  title: string;
  description?: ReactNode;
  /** Right-aligned controls or status pills. */
  actions?: ReactNode;
  /** A link back to the tab a detail page belongs to. */
  back?: { to: string; label: string };
}

/**
 * Presentational: the heading of one Falco-Swift tab or detail page. The section's page
 * header holds the h1, so this one is an h2.
 */
export function TabHeader({ title, description, actions, back }: TabHeaderProps) {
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
        <h2 className="truncate text-headline-sm">{title}</h2>
        {description && <p className="mt-1 max-w-[72ch] text-body text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
