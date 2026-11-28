import { KeyRound, Plus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import type { ApiKey } from "@/api/gatewayTypes";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { PageHeader } from "@/components/common/PageHeader";
import { SectionCard } from "@/components/common/SectionCard";
import { ApiKeySecret } from "@/components/gateway/ApiKeySecret";
import { ApiKeysList } from "@/components/gateway/ApiKeysList";
import { ApiKeyWizard } from "@/components/gateway/ApiKeyWizard";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useConfirm } from "@/hooks/confirm";
import { useApiKeys, useCreateApiKey, useEndpoints, useRevokeApiKey } from "@/hooks/gateway";

/** Container: issue, list and revoke the project's API keys. */
export function ApiKeysPage() {
  const keys = useApiKeys();
  const endpoints = useEndpoints();
  const create = useCreateApiKey();
  const revoke = useRevokeApiKey();
  const confirm = useConfirm();
  const [creating, setCreating] = useState(false);
  const slugs = Object.fromEntries((endpoints.data ?? []).map((e) => [e.id, e.slug]));
  const now = new Date().toISOString();

  const onRevoke = async (key: ApiKey) => {
    const confirmed = await confirm({
      title: `Revoke “${key.name}”?`,
      description: "Every call with this key will answer 401 from now on. This cannot be undone.",
      confirmLabel: "Revoke key",
      destructive: true,
    });
    if (confirmed) revoke.mutate(key.id, { onSuccess: () => toast.success("Key revoked") });
  };

  const done = () => {
    create.reset(); // forget the secret
    setCreating(false);
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="API"
        title="API keys"
        description="Keys let other applications call your endpoints. Each belongs to this project and never reaches another one."
        actions={
          !creating && !create.data ? (
            <Button onClick={() => setCreating(true)}>
              <Plus />
              New API key
            </Button>
          ) : null
        }
      />

      {create.data ? (
        <ApiKeySecret apiKey={create.data} onDone={done} />
      ) : (
        creating && (
          <div className="flex flex-col gap-2">
            <div className="flex justify-end">
              <Button variant="ghost" size="sm" onClick={() => setCreating(false)}>
                <X />
                Cancel
              </Button>
            </div>
            <ApiKeyWizard
              endpoints={(endpoints.data ?? []).map((e) => ({ id: e.id, slug: e.slug }))}
              onSubmit={(body) => create.mutate(body)}
              submitting={create.isPending}
              error={create.error}
            />
          </div>
        )
      )}

      <ErrorAlert error={keys.error ?? revoke.error} title="API keys" />
      {keys.isPending ? (
        <Skeleton className="h-40 w-full rounded-xl" />
      ) : (keys.data ?? []).length === 0 ? (
        !creating &&
        !create.data && (
          <EmptyState icon={KeyRound} action={<Button onClick={() => setCreating(true)}>New API key</Button>}>
            No keys yet. Create one for each app or partner that calls your endpoints.
          </EmptyState>
        )
      ) : (
        <SectionCard title="Keys" icon={KeyRound} contentClassName="p-0">
          <ApiKeysList
            keys={keys.data ?? []}
            slugs={slugs}
            now={now}
            onRevoke={onRevoke}
            revoking={revoke.isPending}
          />
        </SectionCard>
      )}
    </div>
  );
}
