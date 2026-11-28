import type { ApiKey } from "@/api/gatewayTypes";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatStamp, scopeLabel } from "@/lib/gateway";

export interface ApiKeysListProps {
  keys: ApiKey[];
  /** Endpoint id → slug, to name scoped keys. */
  slugs: Record<string, string>;
  /** ISO timestamp compared with expires_at (passed in so the list stays pure). */
  now: string;
  onRevoke: (key: ApiKey) => void;
  revoking?: boolean;
}

type KeyState = { label: string; variant: "success" | "muted" | "warning" };

export function keyState(key: ApiKey, now: string): KeyState {
  if (key.revoked_at) return { label: "Revoked", variant: "muted" };
  if (key.expires_at && key.expires_at <= now) return { label: "Expired", variant: "warning" };
  return { label: "Active", variant: "success" };
}

const masked = (key: ApiKey) => `flk_${key.prefix}_…`;

/**
 * Presentational: the project's API keys. Stacked cards on small screens, a table from md
 * up; a live key always shows its Revoke button.
 */
export function ApiKeysList({ keys, slugs, now, onRevoke, revoking = false }: ApiKeysListProps) {
  const revokeButton = (key: ApiKey) =>
    !key.revoked_at && (
      <Button
        variant="outline"
        size="sm"
        onClick={() => onRevoke(key)}
        disabled={revoking}
        aria-label={`Revoke ${key.name}`}
      >
        Revoke
      </Button>
    );

  return (
    <>
      <ul aria-label="API keys" className="m-0 flex list-none flex-col divide-y p-0 md:hidden">
        {keys.map((key) => {
          const state = keyState(key, now);
          return (
            <li key={key.id} className="flex flex-col gap-2 px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate font-semibold">{key.name}</span>
                  <span className="font-mono text-caption text-muted-foreground">{masked(key)}</span>
                </div>
                <Badge variant={state.variant}>{state.label}</Badge>
              </div>
              <span className="text-caption">{scopeLabel(key.scopes, slugs)}</span>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-col text-caption text-muted-foreground">
                  <span>Last used: {key.last_used_at ? formatStamp(key.last_used_at) : "never"}</span>
                  {key.expires_at && <span>Expires {formatStamp(key.expires_at)}</span>}
                </div>
                {revokeButton(key)}
              </div>
            </li>
          );
        })}
      </ul>

      <div className="hidden md:block">
        <Table className="min-w-[720px]">
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Key</TableHead>
              <TableHead>Access</TableHead>
              <TableHead>Last used</TableHead>
              <TableHead>Expires</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-24">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {keys.map((key) => {
              const state = keyState(key, now);
              return (
                <TableRow key={key.id}>
                  <TableCell className="font-semibold">{key.name}</TableCell>
                  <TableCell className="font-mono text-caption text-muted-foreground">{masked(key)}</TableCell>
                  <TableCell className="max-w-48 truncate text-caption">{scopeLabel(key.scopes, slugs)}</TableCell>
                  <TableCell className="text-caption whitespace-nowrap text-muted-foreground">
                    {key.last_used_at ? formatStamp(key.last_used_at) : "Never"}
                  </TableCell>
                  <TableCell className="text-caption whitespace-nowrap text-muted-foreground">
                    {key.expires_at ? formatStamp(key.expires_at) : "Never"}
                  </TableCell>
                  <TableCell>
                    <Badge variant={state.variant}>{state.label}</Badge>
                  </TableCell>
                  <TableCell>{revokeButton(key)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
