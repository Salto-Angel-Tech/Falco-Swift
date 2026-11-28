import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { m } from "motion/react";
import { CardContent, CardDescription, CardTitle, cardClassName } from "@/components/ui/card";
import { fadeUp } from "@/lib/motion";
import { cn } from "@/lib/utils";

interface SectionCardProps {
  title?: ReactNode;
  description?: ReactNode;
  /** Optional 18px icon shown before the title in the header strip. */
  icon?: LucideIcon;
  actions?: ReactNode;
  /** Optional footer strip (buttons, captions). */
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  footerClassName?: string;
}

/**
 * A console panel: tinted header strip, padded body and optional footer strip.
 * Fades up with its page, so a page's panels reveal one after another.
 */
export function SectionCard({
  title,
  description,
  icon: Icon,
  actions,
  footer,
  children,
  className,
  contentClassName,
  footerClassName,
}: SectionCardProps) {
  return (
    <m.div data-slot="card" variants={fadeUp} className={cn(cardClassName, "min-w-0 gap-0 py-0", className)}>
      {(title || actions) && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-(--glass-border) bg-surface-container/40 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-start gap-2">
            {Icon && <Icon aria-hidden="true" className="mt-0.5 size-[18px] shrink-0 text-muted-foreground" />}
            <div className="min-w-0">
              {title && <CardTitle className="min-w-0 break-words">{title}</CardTitle>}
              {description && <CardDescription className="mt-0.5">{description}</CardDescription>}
            </div>
          </div>
          {actions && <div className="flex flex-wrap items-center justify-end gap-2">{actions}</div>}
        </div>
      )}
      <CardContent className={cn("flex min-w-0 flex-col gap-4 p-4", contentClassName)}>
        {children}
      </CardContent>
      {footer && (
        <div
          className={cn(
            "flex min-w-0 flex-wrap items-center gap-3 border-t border-(--glass-border) bg-surface-low/40 px-4 py-3",
            footerClassName,
          )}
        >
          {footer}
        </div>
      )}
    </m.div>
  );
}
