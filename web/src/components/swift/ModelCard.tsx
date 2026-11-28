import { Boxes, CircleCheck, Upload } from "lucide-react";
import { m } from "motion/react";
import { Link } from "react-router-dom";
import type { ModelEntry } from "@/api/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { fixed, formatDate, percent } from "@/lib/format";
import { fadeUp, SPRING } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { CardStat } from "./CardStat";

interface ModelCardProps {
  model: ModelEntry;
  /** Load the model (by folder) as the project's active one. */
  onLoad: (folder: string) => void;
  /** True while this card's model is being loaded. */
  loading?: boolean;
  /** Disables the Load button, e.g. while another model is loading. */
  disabled?: boolean;
}

/** Presentational: one trained model; the body opens its page, the footer loads it. */
export function ModelCard({ model, onLoad, loading = false, disabled = false }: ModelCardProps) {
  return (
    <m.li variants={fadeUp} exit="exit" className="min-w-0">
      <m.div
        className={cn(
          "flex h-full min-w-0 flex-col gap-3 glass-subtle rounded-xl border p-4",
          model.active && "ring-1 ring-foreground/25",
        )}
        whileHover={{ y: -2 }}
        transition={SPRING}
      >
        <Link
          to={`/swift/models/${encodeURIComponent(model.name)}`}
          className="flex min-w-0 flex-1 flex-col gap-3 rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="flex min-w-0 items-start gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-brand-tint text-primary">
              <Boxes aria-hidden="true" className="size-4" />
            </span>
            <span className="min-w-0 flex-1 truncate pt-1 font-mono text-headline-sm text-foreground">
              {model.name}
            </span>
            {model.active && (
              <Badge variant="success" className="mt-1">
                <CircleCheck aria-hidden="true" />
                Active
              </Badge>
            )}
            {!model.complete && (
              <Badge variant="warning" className="mt-1">
                incomplete
              </Badge>
            )}
          </span>
          <span className="truncate font-mono text-code-sm text-muted-foreground" title="Base encoder">
            {model.base ?? "unknown base"}
          </span>
          {model.metrics && (
            <span className="grid grid-cols-2 gap-3">
              <CardStat label="val accuracy" value={percent(model.metrics.accuracy)} />
              <CardStat label="ece" value={fixed(model.metrics.ece, 3)} />
            </span>
          )}
        </Link>
        <span className="mt-auto flex min-w-0 items-center justify-between gap-2">
          <span className="truncate font-mono text-code-sm text-text-3">{formatDate(model.mtime)}</span>
          {!model.active && (
            <Button
              variant="outline"
              size="sm"
              disabled={!model.complete || disabled || loading}
              onClick={() => onLoad(model.folder)}
            >
              <Upload />
              {loading ? "Loading..." : "Load"}
            </Button>
          )}
        </span>
      </m.div>
    </m.li>
  );
}
