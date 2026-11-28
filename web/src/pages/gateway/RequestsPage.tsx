import { Activity, ChartColumn } from "lucide-react";
import { useState } from "react";
import type { GatewayRequest, RequestStatus } from "@/api/gatewayTypes";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { Field } from "@/components/common/Field";
import { PageHeader } from "@/components/common/PageHeader";
import { SectionCard } from "@/components/common/SectionCard";
import { RequestDetailSheet } from "@/components/gateway/RequestDetailSheet";
import { RequestStatsPanel } from "@/components/gateway/RequestStatsPanel";
import { RequestsTable } from "@/components/gateway/RequestsTable";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useEndpoints, useRequestStats, useRequestStream, useRequests } from "@/hooks/gateway";
import { REQUEST_STATUSES } from "@/lib/gateway";

const SELECT =
  "h-9 rounded-md bg-surface-low px-3 text-body text-foreground ring-1 ring-border/60 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";
const LIMIT = 100;

/** Container: the live request log of the project, with filters, 24 h stats and details. */
export function RequestsPage() {
  const [endpoint, setEndpoint] = useState("");
  const [status, setStatus] = useState<RequestStatus | "">("");
  const filters = { endpoint: endpoint || undefined, status: status || undefined, limit: LIMIT };
  const requests = useRequests(filters);
  const live = useRequestStream(filters);
  const stats = useRequestStats();
  const endpoints = useEndpoints();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const rows = requests.data ?? [];
  const selected: GatewayRequest | null = rows.find((r) => r.id === selectedId) ?? null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="API"
        title="Requests"
        description="Every call to your endpoints, updated live: who called, how long it took and how it ended."
        actions={<Badge variant={live ? "success" : "muted"}>{live ? "Live" : "Offline"}</Badge>}
      />

      <SectionCard title="Last 24 hours" icon={ChartColumn}>
        <ErrorAlert error={stats.error} title="Could not load stats" />
        {stats.data ? <RequestStatsPanel stats={stats.data} /> : !stats.error && <Skeleton className="h-40 w-full" />}
      </SectionCard>

      <SectionCard
        title="Log"
        icon={Activity}
        contentClassName="p-0"
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Endpoint" className="w-40">
              <select value={endpoint} onChange={(e) => setEndpoint(e.target.value)} className={SELECT}>
                <option value="">All endpoints</option>
                {(endpoints.data ?? []).map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.slug}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Status" className="w-36">
              <select value={status} onChange={(e) => setStatus(e.target.value as RequestStatus | "")} className={SELECT}>
                <option value="">Any status</option>
                {REQUEST_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        }
      >
        <ErrorAlert error={requests.error} title="Could not load requests" />
        {requests.isPending ? (
          <Skeleton className="m-4 h-40" />
        ) : (
          <RequestsTable
            rows={rows}
            onSelect={(row) => setSelectedId(row.id)}
            empty={
              endpoint || status
                ? "No request matches these filters."
                : "No requests yet. They appear here live as soon as a client calls an endpoint."
            }
          />
        )}
      </SectionCard>
      <RequestDetailSheet request={selected} onClose={() => setSelectedId(null)} />
    </div>
  );
}
