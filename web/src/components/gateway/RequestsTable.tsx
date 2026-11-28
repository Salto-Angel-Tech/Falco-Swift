import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import type { GatewayRequest } from "@/api/gatewayTypes";
import { StatusBadge } from "@/components/common/StatusBadge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatLatency, formatStamp } from "@/lib/gateway";

interface RequestsTableProps {
  rows: GatewayRequest[];
  onSelect: (row: GatewayRequest) => void;
  /** Leave the endpoint column out (an endpoint's own page). */
  hideEndpoint?: boolean;
  empty?: ReactNode;
}

/**
 * Presentational: the request log, newest first; a row opens its details. Below `sm` each
 * request is a compact stacked row instead, so no column is cut off on a phone.
 */
export function RequestsTable({
  rows,
  onSelect,
  hideEndpoint,
  empty = "No requests yet.",
}: RequestsTableProps) {
  if (rows.length === 0) {
    return (
      <p className="rounded-xl bg-surface-low px-4 py-8 text-center text-body text-muted-foreground">
        {empty}
      </p>
    );
  }
  return (
    <>
      <ul aria-label="Requests" className="flex flex-col gap-2 p-3 sm:hidden">
        {rows.map((row) => (
          <li key={row.id}>
            <button
              type="button"
              onClick={() => onSelect(row)}
              className="flex w-full min-w-0 items-center gap-3 rounded-xl bg-surface-low px-3 py-2.5 text-left ring-1 ring-border/60 hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="inline-flex items-center gap-2">
                  <StatusBadge status={row.status} />
                  {row.is_async && (
                    <span className="font-mono text-caption text-text-3">
                      async
                    </span>
                  )}
                </span>
                {!hideEndpoint && (
                  <span className="truncate font-mono text-caption">
                    {row.endpoint_slug}
                  </span>
                )}
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1 text-caption">
                <span className="font-mono">
                  {formatLatency(row.latency_ms)}
                </span>
                <span className="text-muted-foreground">
                  {formatStamp(row.created_at)}
                </span>
              </span>
              <ChevronRight
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
            </button>
          </li>
        ))}
      </ul>
      <div className="hidden sm:block">
        <Table className="min-w-[640px]">
          <TableHeader>
            <TableRow>
              <TableHead>Status</TableHead>
              {!hideEndpoint && <TableHead>Endpoint</TableHead>}
              <TableHead>Key</TableHead>
              <TableHead className="text-right">Latency</TableHead>
              <TableHead className="text-right">HTTP</TableHead>
              <TableHead>Received</TableHead>
              <TableHead className="w-10">
                <span className="sr-only">Open</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow
                key={row.id}
                className="cursor-pointer"
                onClick={() => onSelect(row)}
              >
                <TableCell>
                  <span className="inline-flex items-center gap-2">
                    <StatusBadge status={row.status} />
                    {row.is_async && (
                      <span className="font-mono text-caption text-text-3">
                        async
                      </span>
                    )}
                  </span>
                </TableCell>
                {!hideEndpoint && (
                  <TableCell className="font-mono text-caption">
                    {row.endpoint_slug}
                  </TableCell>
                )}
                <TableCell className="text-caption text-muted-foreground">
                  {row.token_id ? (row.token_name ?? "deleted key") : "Studio"}
                </TableCell>
                <TableCell className="text-right font-mono text-caption">
                  {formatLatency(row.latency_ms)}
                </TableCell>
                <TableCell className="text-right font-mono text-caption">
                  {row.http_status ?? "—"}
                </TableCell>
                <TableCell className="text-caption whitespace-nowrap text-muted-foreground">
                  {formatStamp(row.created_at)}
                </TableCell>
                <TableCell>
                  <button
                    type="button"
                    aria-label={`Open request ${row.endpoint_slug} ${row.id.slice(0, 8)}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onSelect(row);
                    }}
                    className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <ChevronRight aria-hidden="true" className="size-4" />
                  </button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
