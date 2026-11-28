import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import type { AdkAgentBody, AdkGraphBody } from "../api/types";

export const adkKeys = {
  providers: ["adk", "providers"] as const,
  agents: ["adk", "agents"] as const,
  documents: (agentId: string) => ["adk", "agents", agentId, "documents"] as const,
  graphs: ["adk", "graphs"] as const,
  graph: (id: string) => ["adk", "graphs", id] as const,
};

export function useAdkProviders() {
  return useQuery({ queryKey: adkKeys.providers, queryFn: api.adk.providers, staleTime: Infinity });
}

/** Pass enabled: false to read the cached list without fetching it (e.g. the header). */
export function useAgents({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: adkKeys.agents, queryFn: api.adk.agents, enabled });
}

export function useCreateAgent() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: AdkAgentBody) => api.adk.createAgent(body),
    onSuccess: () => client.invalidateQueries({ queryKey: adkKeys.agents }),
  });
}

export function useUpdateAgent() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: AdkAgentBody }) => api.adk.updateAgent(id, body),
    onSuccess: () => client.invalidateQueries({ queryKey: adkKeys.agents }),
  });
}

export function useDeleteAgent() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.adk.deleteAgent(id),
    onSuccess: () => client.invalidateQueries({ queryKey: adkKeys.agents }),
  });
}

export function useSetAgentKey(agentId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (apiKey: string) => api.adk.setAgentKey(agentId, apiKey),
    onSuccess: () => client.invalidateQueries({ queryKey: adkKeys.agents }),
  });
}

export function useClearAgentKey(agentId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.adk.clearAgentKey(agentId),
    onSuccess: () => client.invalidateQueries({ queryKey: adkKeys.agents }),
  });
}

export function useAgentDocuments(agentId: string | null) {
  return useQuery({
    queryKey: adkKeys.documents(agentId ?? ""),
    queryFn: () => api.adk.documents(agentId as string),
    enabled: !!agentId,
  });
}

export function useAddDocument(agentId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: { name: string; text: string }) => api.adk.addDocument(agentId, body),
    onSuccess: () => client.invalidateQueries({ queryKey: adkKeys.documents(agentId) }),
  });
}

export function useDeleteDocument(agentId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (documentId: string) => api.adk.deleteDocument(agentId, documentId),
    onSuccess: () => client.invalidateQueries({ queryKey: adkKeys.documents(agentId) }),
  });
}

export function useSearchAgent(agentId: string) {
  return useMutation({
    mutationFn: ({ query, topK }: { query: string; topK?: number }) => api.adk.search(agentId, query, topK),
  });
}

export function useGraphs() {
  return useQuery({ queryKey: adkKeys.graphs, queryFn: api.adk.graphs });
}

export function useGraph(id: string | null) {
  return useQuery({
    queryKey: adkKeys.graph(id ?? ""),
    queryFn: () => api.adk.graph(id as string),
    enabled: !!id,
    retry: false,
  });
}

export function useCreateGraph() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: AdkGraphBody) => api.adk.createGraph(body),
    onSuccess: (graph) => {
      client.setQueryData(adkKeys.graph(graph.id), graph);
      client.invalidateQueries({ queryKey: adkKeys.graphs, exact: true });
    },
  });
}

export function useUpdateGraph() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: AdkGraphBody }) => api.adk.updateGraph(id, body),
    onSuccess: (graph) => {
      client.setQueryData(adkKeys.graph(graph.id), graph);
      client.invalidateQueries({ queryKey: adkKeys.graphs, exact: true });
    },
  });
}

export function useDeleteGraph() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.adk.deleteGraph(id),
    onSuccess: (_data, id) => {
      client.removeQueries({ queryKey: adkKeys.graph(id) });
      client.invalidateQueries({ queryKey: adkKeys.graphs, exact: true });
    },
  });
}

export function useValidateGraph() {
  return useMutation({ mutationFn: (body: AdkGraphBody) => api.adk.validateGraph(body) });
}

export function useRouteGraph(graphId: string) {
  return useMutation({ mutationFn: (query: string) => api.adk.route(graphId, query) });
}

export function useInvokeGraph(graphId: string) {
  return useMutation({ mutationFn: (query: string) => api.adk.invoke(graphId, query) });
}
