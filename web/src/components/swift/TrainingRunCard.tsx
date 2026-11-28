import { TrendingUp } from "lucide-react";
import { m } from "motion/react";
import { Link } from "react-router-dom";
import type { Job } from "@/api/types";
import { StatusBadge } from "@/components/common/StatusBadge";
import { isActive } from "@/hooks/queries";
import { formatDate, formatDuration } from "@/lib/format";
import { fadeUp, SPRING } from "@/lib/motion";

export interface EpochProgress {
  current: number;
  total: number;
}

interface TrainingRunCardProps {
  job: Job;
  /** The epoch a running job is on, when its events are known. */
  epoch?: EpochProgress | null;
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <span className="flex min-w-0 items-baseline gap-2">
      <span className="w-16 shrink-0 label-caps text-text-3">{label}</span>
      <span className="min-w-0 truncate font-mono text-code-sm text-foreground" title={value}>
        {value}
      </span>
    </span>
  );
}

const param = (job: Job, key: string) => {
  const value = job.params?.[key];
  return value === null || value === undefined || value === "" ? "–" : String(value);
};

/** Presentational: one training run in the grid; the whole card opens the run's page. */
export function TrainingRunCard({ job, epoch }: TrainingRunCardProps) {
  const running = isActive(job);
  return (
    <m.li variants={fadeUp} exit="exit" className="min-w-0">
      <m.div className="h-full" whileHover={{ y: -2 }} transition={SPRING}>
        <Link
          to={`/swift/training/${encodeURIComponent(job.id)}`}
          className="flex h-full min-w-0 flex-col gap-3 glass-subtle rounded-xl border p-4 outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="flex min-w-0 items-start gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-brand-tint text-primary">
              <TrendingUp aria-hidden="true" className="size-4" />
            </span>
            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2 pt-1">
              <StatusBadge status={job.status} />
              {running && epoch && (
                <span className="font-mono text-code-sm text-muted-foreground">
                  epoch {epoch.current}/{epoch.total}
                </span>
              )}
            </span>
          </span>
          <span className="flex min-w-0 flex-col gap-1">
            <Detail label="dataset" value={param(job, "dataset")} />
            <Detail label="output" value={param(job, "output")} />
            <Detail label="base" value={param(job, "base")} />
          </span>
          <span className="mt-auto flex min-w-0 flex-wrap gap-x-2 font-mono text-code-sm text-text-3">
            <span className="truncate">{formatDate(job.started_at)}</span>
            {job.started_at && <span>{formatDuration(job.started_at, running ? null : job.ended_at)}</span>}
          </span>
        </Link>
      </m.div>
    </m.li>
  );
}
