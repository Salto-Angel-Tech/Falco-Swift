import { Activity, Code2, Pause, Play, Settings2, Trash2, FlaskConical } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import type { GatewayRequest } from "@/api/gatewayTypes";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { PageHeader } from "@/components/common/PageHeader";
import { SectionCard } from "@/components/common/SectionCard";
import { EndpointSnippets } from "@/components/gateway/EndpointSnippets";
import { RequestDetailSheet } from "@/components/gateway/RequestDetailSheet";
import { RequestsTable } from "@/components/gateway/RequestsTable";
import { TryEndpointPanel } from "@/components/gateway/TryEndpointPanel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useConfirm } from "@/hooks/confirm";
import {
  useDeleteEndpoint,
  useEndpoint,
  useGatewayInfo,
  useRequestStream,
  useRequests,
  useTryEndpoint,
  useUpdateEndpoint,
} from "@/hooks/gateway";
import { ENDPOINTS_PATH, targetLabel, useEndpointTargets } from "./useEndpointTargets";

const RECENT = 20;

/** Container: one endpoint: status, code to call it, a "Try it" panel and its recent requests. */
export function EndpointDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const endpoint = useEndpoint(id);
  const info = useGatewayInfo();
  const { targets } = useEndpointTargets();
  const update = useUpdateEndpoint();
  const remove = useDeleteEndpoint();
  const tryIt = useTryEndpoint(id);
  const filters = { endpoint: id, limit: RECENT };
  const requests = useRequests(filters);
  const live = useRequestStream(filters);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected: GatewayRequest | null = requests.data?.find((r) => r.id === selectedId) ?? null;

  if (endpoint.isPending) return <Skeleton className="h-96 w-full rounded-xl" />;
  if (endpoint.error || !endpoint.data) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Endpoint" back={{ to: ENDPOINTS_PATH, label: "Endpoints" }} />
        <ErrorAlert error={endpoint.error ?? new Error("unknown endpoint")} title="Could not load the endpoint" />
      </div>
    );
  }
  const data = endpoint.data;

  const toggle = () =>
    update.mutate(
      { id, body: { enabled: !data.enabled } },
      { onSuccess: (next) => toast.success(next.enabled ? "Endpoint enabled" : "Endpoint disabled") },
    );

  const onDelete = async () => {
    const confirmed = await confirm({
      title: `Delete ${data.slug}?`,
      description: "Applications calling it will get 404. Its request history stays in the log.",
      confirmLabel: "Delete endpoint",
      destructive: true,
    });
    if (!confirmed) return;
    remove.mutate(id, { onSuccess: () => navigate(ENDPOINTS_PATH) });
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="API"
        title={data.slug}
        description={`${data.kind} · ${targetLabel(targets, data)} · ${data.mode}`}
        back={{ to: ENDPOINTS_PATH, label: "Endpoints" }}
        actions={
          <>
            <Badge variant={data.enabled ? "success" : "muted"}>{data.enabled ? "Live" : "Disabled"}</Badge>
            <Button variant="outline" onClick={toggle} disabled={update.isPending}>
              {data.enabled ? <Pause /> : <Play />}
              {data.enabled ? "Disable" : "Enable"}
            </Button>
            <Button variant="outline" onClick={onDelete} disabled={remove.isPending}>
              <Trash2 />
              Delete
            </Button>
          </>
        }
      />
      <ErrorAlert error={update.error ?? remove.error} />

      <div className="grid min-w-0 gap-6 xl:grid-cols-2">
        <SectionCard
          title="Call it"
          icon={Code2}
          description={`POST ${info.data?.public_url ?? "http://127.0.0.1:8000"}/v1/endpoints/${data.slug}`}
        >
          <EndpointSnippets baseUrl={info.data?.public_url ?? "http://127.0.0.1:8000"} slug={data.slug} mode={data.mode} />
          {info.data?.rate_limit_per_minute && (
            <p className="text-caption text-text-3">
              Each key may send {info.data.rate_limit_per_minute} requests per minute; more answer 429.
            </p>
          )}
        </SectionCard>

        <SectionCard title="Try it" icon={FlaskConical} description="Runs the endpoint from the studio, without a key.">
          <TryEndpointPanel
            mode={data.mode}
            onTry={(payload) => tryIt.mutate(payload)}
            result={tryIt.data}
            error={tryIt.error}
            running={tryIt.isPending}
          />
        </SectionCard>
      </div>

      <SectionCard title="Settings" icon={Settings2}>
        <label className="flex max-w-prose cursor-pointer items-start gap-3 rounded-xl bg-surface-low p-3 ring-1 ring-border/60">
          <input
            type="checkbox"
            checked={data.log_payloads}
            disabled={update.isPending}
            onChange={(e) => update.mutate({ id, body: { log_payloads: e.target.checked } })}
            className="mt-1 size-4 shrink-0 accent-primary"
          />
          <span className="flex min-w-0 flex-col gap-1">
            <span className="text-body font-semibold text-foreground">Log payload previews</span>
            <span className="text-caption text-muted-foreground">
              Keep the first 2 KB of each request and response in the log. Payloads may hold personal data.
            </span>
          </span>
        </label>
        {data.kind === "model" && (
          <p className="text-caption text-text-3">
            Question set: <span className="font-mono">{data.config.question_set ?? "none (callers send questions)"}</span>
          </p>
        )}
      </SectionCard>

      <SectionCard
        title="Recent requests"
        icon={Activity}
        actions={<Badge variant={live ? "success" : "muted"}>{live ? "Live" : "Offline"}</Badge>}
        contentClassName="p-0"
      >
        <ErrorAlert error={requests.error} title="Could not load requests" />
        <RequestsTable
          rows={requests.data ?? []}
          onSelect={(row) => setSelectedId(row.id)}
          hideEndpoint
          empty="No calls yet. Try it above or call it with a key."
        />
      </SectionCard>
      <RequestDetailSheet request={selected} onClose={() => setSelectedId(null)} />
    </div>
  );
}
