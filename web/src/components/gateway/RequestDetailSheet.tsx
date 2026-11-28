import { CircleCheck, CircleX, Cog, Inbox } from "lucide-react";
import type { GatewayRequest } from "@/api/gatewayTypes";
import { CodeFigure } from "@/components/brand/CodeFigure";
import { StatusBadge } from "@/components/common/StatusBadge";
import { PhaseTimeline } from "@/components/jobs/PhaseTimeline";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatLatency, formatStamp, requestPhases } from "@/lib/gateway";

const ICONS = { received: Inbox, running: Cog, succeeded: CircleCheck, failed: CircleX };

interface RequestDetailSheetProps {
  request: GatewayRequest | null;
  onClose: () => void;
}

/** Presentational: one request in a side drawer: timeline, previews and error. */
export function RequestDetailSheet({ request, onClose }: RequestDetailSheetProps) {
  return (
    <Sheet open={request !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        {request && (
          <>
            <SheetHeader>
              <SheetTitle className="flex flex-wrap items-center gap-2">
                <span className="font-mono">{request.endpoint_slug}</span>
                <StatusBadge status={request.status} />
              </SheetTitle>
              <SheetDescription className="font-mono text-caption break-all">{request.id}</SheetDescription>
            </SheetHeader>
            <div className="flex flex-col gap-5 px-4 pb-6">
              <PhaseTimeline
                label="Request phases"
                icons={ICONS}
                phases={requestPhases(request).map((phase) => ({
                  id: phase.label.toLowerCase(),
                  label: phase.label,
                  description: formatStamp(phase.at),
                  state: phase.state,
                }))}
              />
              <dl className="grid grid-cols-2 gap-3">
                {[
                  ["HTTP status", request.http_status ?? "—"],
                  ["Latency", formatLatency(request.latency_ms)],
                  ["Key", request.token_id ? (request.token_name ?? "deleted key") : "Studio"],
                  ["Mode", request.is_async ? "async" : "sync"],
                ].map(([label, value]) => (
                  <div key={label} className="flex flex-col-reverse rounded-md bg-surface-low px-3 py-2">
                    <dt className="label-caps text-text-3">{label}</dt>
                    <dd className="font-mono text-body text-foreground">{value}</dd>
                  </div>
                ))}
              </dl>
              {request.error && (
                <p role="alert" className="rounded-xl bg-error-surface p-3 text-body break-words text-error-text">
                  {request.error}
                </p>
              )}
              {request.input_preview || request.output_preview ? (
                <>
                  {request.input_preview && (
                    <CodeFigure caption="Request" label="Request preview" preClassName="whitespace-pre-wrap break-all">
                      {request.input_preview}
                    </CodeFigure>
                  )}
                  {request.output_preview && (
                    <CodeFigure caption="Response" label="Response preview" preClassName="whitespace-pre-wrap break-all">
                      {request.output_preview}
                    </CodeFigure>
                  )}
                </>
              ) : (
                <p className="text-caption text-text-3">
                  Payloads are not logged for this endpoint. Turn on payload previews in its settings to see them.
                </p>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
