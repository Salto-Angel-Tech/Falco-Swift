import { Bot, BrainCircuit, Plug, Plus, Workflow, type LucideIcon } from "lucide-react";
import { m } from "motion/react";
import { Link } from "react-router-dom";
import type { EndpointKind, GatewayEndpoint } from "@/api/gatewayTypes";
import { EmptyState } from "@/components/common/EmptyState";
import { EntityGrid } from "@/components/common/EntityGrid";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { PageHeader } from "@/components/common/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useEndpoints } from "@/hooks/gateway";
import { fadeUp, SPRING } from "@/lib/motion";
import { ENDPOINTS_PATH, endpointPath, targetLabel, useEndpointTargets } from "./useEndpointTargets";

const KIND_ICONS: Record<EndpointKind, LucideIcon> = { model: BrainCircuit, agent: Bot, graph: Workflow };

/** Container: every published endpoint of the project. */
export function EndpointsPage() {
  const endpoints = useEndpoints();
  const { targets } = useEndpointTargets();
  const list = endpoints.data ?? [];

  const newEndpoint = (
    <Button asChild>
      <Link to={`${ENDPOINTS_PATH}/new`}>
        <Plus />
        New endpoint
      </Link>
    </Button>
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="API"
        title="Endpoints"
        description="Models, agents and graphs published for other applications. Each one is an HTTPS URL that answers callers with an API key."
        actions={newEndpoint}
      />
      <ErrorAlert error={endpoints.error} title="Could not load endpoints" />
      {!endpoints.error && (
        <EntityGrid
          label="Endpoints"
          loading={endpoints.isPending}
          empty={
            <EmptyState icon={Plug} action={newEndpoint}>
              Nothing is published yet. Publish a model, agent or graph so other apps can call it.
            </EmptyState>
          }
        >
          {list.map((endpoint) => (
            <EndpointCard key={endpoint.id} endpoint={endpoint} target={targetLabel(targets, endpoint)} />
          ))}
        </EntityGrid>
      )}
    </div>
  );
}

function EndpointCard({ endpoint, target }: { endpoint: GatewayEndpoint; target: string }) {
  const Icon = KIND_ICONS[endpoint.kind];
  return (
    <m.li variants={fadeUp} exit="exit" className="min-w-0">
      <m.div className="h-full" whileHover={{ y: -2 }} transition={SPRING}>
        <Link
          to={endpointPath(endpoint.id)}
          className="flex h-full min-w-0 flex-col gap-3 glass-subtle rounded-xl border p-4 outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="flex min-w-0 items-start gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-brand-tint text-primary">
              <Icon aria-hidden="true" className="size-4" />
            </span>
            <span className="min-w-0 flex-1 truncate pt-1 font-mono text-headline-sm text-foreground">{endpoint.slug}</span>
            <Badge variant={endpoint.enabled ? "success" : "muted"} className="mt-1">
              {endpoint.enabled ? "Live" : "Disabled"}
            </Badge>
          </span>
          <span className="truncate text-body text-muted-foreground">
            {endpoint.kind} · {target}
          </span>
          <span className="mt-auto truncate font-mono text-code-sm text-text-3">
            POST /v1/endpoints/{endpoint.slug} · {endpoint.mode}
          </span>
        </Link>
      </m.div>
    </m.li>
  );
}
