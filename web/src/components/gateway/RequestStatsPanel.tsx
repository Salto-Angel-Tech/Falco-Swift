import type { RequestStats } from "@/api/gatewayTypes";
import { StatGrid } from "@/components/common/StatGrid";
import { formatLatency } from "@/lib/gateway";

/** Presentational: 24 h tiles and one stacked bar per hour (succeeded over failed). */
export function RequestStatsPanel({ stats }: { stats: RequestStats }) {
  const peak = Math.max(1, ...stats.buckets.map((b) => b.succeeded + b.failed));
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <StatGrid
        stats={[
          { label: "Requests 24 h", value: stats.total },
          {
            label: "Success rate",
            value: stats.success_rate === null ? "—" : `${Math.round(stats.success_rate * 100)}%`,
          },
          { label: "p95 latency", value: stats.p95_latency_ms === null ? "—" : formatLatency(stats.p95_latency_ms) },
          { label: "In flight", value: stats.counts.queued + stats.counts.running },
        ]}
      />
      <figure className="m-0 flex min-w-0 flex-col gap-2">
        <ol aria-label="Requests per hour, last 24 hours" className="m-0 flex h-24 list-none items-end gap-0.5 p-0 sm:gap-1">
          {stats.buckets.map((bucket) => {
            const total = bucket.succeeded + bucket.failed;
            const hour = new Date(bucket.start);
            const label = `${Number.isNaN(hour.getTime()) ? bucket.start : hour.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}: ${bucket.succeeded} succeeded, ${bucket.failed} failed`;
            return (
              <li key={bucket.start} aria-label={label} title={label} className="flex h-full min-w-0 flex-1 flex-col justify-end">
                <span
                  className="block w-full rounded-t-sm bg-destructive/80"
                  style={{ height: `${(bucket.failed / peak) * 100}%` }}
                />
                <span
                  className="block w-full bg-primary/80 first:rounded-t-sm"
                  style={{ height: `${(bucket.succeeded / peak) * 100}%` }}
                />
                {total === 0 && <span className="block h-0.5 w-full rounded-full bg-surface-highest" />}
              </li>
            );
          })}
        </ol>
        <figcaption className="flex flex-wrap items-center gap-4 text-caption text-text-3">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="size-2.5 rounded-sm bg-primary/80" />
            Succeeded
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="size-2.5 rounded-sm bg-destructive/80" />
            Failed
          </span>
          <span className="ml-auto">p50 {formatLatency(stats.p50_latency_ms)}</span>
        </figcaption>
      </figure>
    </div>
  );
}
