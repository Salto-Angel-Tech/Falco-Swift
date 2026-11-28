import { Ban, CircleCheck, CircleX, Clock, LoaderCircle, type LucideIcon } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import type { JobStatus } from "@/api/types";
import { Badge } from "@/components/ui/badge";
import { pop, presence } from "@/lib/motion";

const VARIANTS = {
  queued: "info",
  running: "info",
  succeeded: "success",
  failed: "danger",
  cancelled: "warning",
} as const satisfies Record<JobStatus, string>;

const ICONS: Record<JobStatus, LucideIcon> = {
  queued: Clock,
  running: LoaderCircle,
  succeeded: CircleCheck,
  failed: CircleX,
  cancelled: Ban,
};

/** A soft breathing loop that marks work in progress. */
const BREATHE = { opacity: [1, 0.7, 1], transition: { duration: 1.6, repeat: Infinity } };

/** Job status pill. A new status pops in over the old one; "running" gently breathes. */
export function StatusBadge({ status }: { status: JobStatus }) {
  const Icon = ICONS[status];
  const reduce = useReducedMotion();
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <m.span key={status} variants={pop} {...presence} className="inline-flex">
        <m.span
          className="inline-flex"
          animate={status === "running" && !reduce ? BREATHE : { opacity: 1 }}
        >
          <Badge variant={VARIANTS[status]}>
            <Icon aria-hidden="true" className={status === "running" ? "animate-spin" : undefined} />
            {status}
          </Badge>
        </m.span>
      </m.span>
    </AnimatePresence>
  );
}
