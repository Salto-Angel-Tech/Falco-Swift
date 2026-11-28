import type { EndpointKind, GatewayEndpoint } from "@/api/gatewayTypes";
import type { EndpointTargets } from "@/components/gateway/EndpointWizard";
import { useAgents, useGraphs } from "@/hooks/adk";
import { useModels } from "@/hooks/queries";

/** Paths of the API section (the nav group is labelled "API"). */
export const GATEWAY_PATH = "/gateway";
export const ENDPOINTS_PATH = `${GATEWAY_PATH}/endpoints`;
export const KEYS_PATH = `${GATEWAY_PATH}/keys`;
export const REQUESTS_PATH = `${GATEWAY_PATH}/requests`;

export function endpointPath(id: string): string {
  return `${ENDPOINTS_PATH}/${encodeURIComponent(id)}`;
}

/** Container helper: the models, agents and graphs of the project an endpoint can expose. */
export function useEndpointTargets(): { targets: EndpointTargets; loading: boolean; error: unknown } {
  const models = useModels();
  const agents = useAgents();
  const graphs = useGraphs();
  const targets: EndpointTargets = {
    model: (models.data ?? []).map((model) => ({
      id: model.name,
      label: model.name,
      detail: model.active ? "Active model" : (model.base ?? undefined),
    })),
    agent: (agents.data ?? []).map((agent) => ({ id: agent.id, label: agent.name, detail: agent.description })),
    graph: (graphs.data ?? []).map((graph) => ({
      id: graph.id,
      label: graph.name,
      detail: `${graph.nodes.length} nodes`,
    })),
  };
  return {
    targets,
    loading: models.isPending || agents.isPending || graphs.isPending,
    error: models.error ?? agents.error ?? graphs.error,
  };
}

/** The display name of an endpoint's target, falling back to its id. */
export function targetLabel(targets: EndpointTargets, endpoint: Pick<GatewayEndpoint, "kind" | "target_id">): string {
  return targets[endpoint.kind as EndpointKind].find((t) => t.id === endpoint.target_id)?.label ?? endpoint.target_id;
}
