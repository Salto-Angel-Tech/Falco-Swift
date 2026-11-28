import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, gatewayStreamUrl } from "../api/client";
import type {
  ApiKeyBody,
  GatewayEndpointBody,
  GatewayEndpointPatch,
  GatewayRequest,
  RequestFilters,
} from "../api/gatewayTypes";
import { upsertRequest } from "../lib/gateway";

export const gatewayKeys = {
  info: ["gateway", "info"] as const,
  endpoints: ["gateway", "endpoints"] as const,
  endpoint: (id: string) => ["gateway", "endpoints", id] as const,
  keys: ["gateway", "keys"] as const,
  requestsRoot: ["gateway", "requests"] as const,
  requests: (filters: RequestFilters) => ["gateway", "requests", "list", filters] as const,
  stats: ["gateway", "requests", "stats"] as const,
};

export function useGatewayInfo() {
  return useQuery({ queryKey: gatewayKeys.info, queryFn: api.gateway.info, staleTime: Infinity });
}

export function useEndpoints() {
  return useQuery({ queryKey: gatewayKeys.endpoints, queryFn: api.gateway.endpoints });
}

export function useEndpoint(id: string | null) {
  return useQuery({
    queryKey: gatewayKeys.endpoint(id ?? ""),
    queryFn: () => api.gateway.endpoint(id as string),
    enabled: !!id,
    retry: false,
  });
}

export function useCreateEndpoint() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: GatewayEndpointBody) => api.gateway.createEndpoint(body),
    onSuccess: (endpoint) => {
      client.setQueryData(gatewayKeys.endpoint(endpoint.id), endpoint);
      client.invalidateQueries({ queryKey: gatewayKeys.endpoints, exact: true });
    },
  });
}

export function useUpdateEndpoint() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: GatewayEndpointPatch }) => api.gateway.updateEndpoint(id, body),
    onSuccess: (endpoint) => {
      client.setQueryData(gatewayKeys.endpoint(endpoint.id), endpoint);
      client.invalidateQueries({ queryKey: gatewayKeys.endpoints, exact: true });
    },
  });
}

export function useDeleteEndpoint() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.gateway.deleteEndpoint(id),
    onSuccess: (_data, id) => {
      client.removeQueries({ queryKey: gatewayKeys.endpoint(id) });
      client.invalidateQueries({ queryKey: gatewayKeys.endpoints, exact: true });
    },
  });
}

export function useTryEndpoint(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: unknown) => api.gateway.tryEndpoint(id, payload),
    onSettled: () => client.invalidateQueries({ queryKey: gatewayKeys.requestsRoot }),
  });
}

export function useApiKeys() {
  return useQuery({ queryKey: gatewayKeys.keys, queryFn: api.gateway.keys });
}

/** The created key's secret lives only in the mutation result, never in the query cache. */
export function useCreateApiKey() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: ApiKeyBody) => api.gateway.createKey(body),
    onSuccess: () => client.invalidateQueries({ queryKey: gatewayKeys.keys }),
  });
}

export function useRevokeApiKey() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.gateway.revokeKey(id),
    onSuccess: () => client.invalidateQueries({ queryKey: gatewayKeys.keys }),
  });
}

/** The cache key of a request list: the same filters always give the same key. */
function listFilters({ endpoint, status, limit }: RequestFilters): RequestFilters {
  return { endpoint, status, limit };
}

export function useRequests(filters: RequestFilters = {}) {
  const normalized = listFilters(filters);
  return useQuery({
    queryKey: gatewayKeys.requests(normalized),
    queryFn: () => api.gateway.requests(normalized),
  });
}

export function useRequestStats() {
  return useQuery({ queryKey: gatewayKeys.stats, queryFn: api.gateway.stats, refetchInterval: 30_000 });
}

function matches(row: GatewayRequest, filters: RequestFilters): boolean {
  return (!filters.endpoint || row.endpoint_id === filters.endpoint) && (!filters.status || row.status === filters.status);
}

/**
 * Follow the request log over SSE: every streamed row is upserted into the cached list for
 * `filters` (when it matches them) and the stats refresh soon after. The browser reconnects
 * on its own and resumes from the last event id. Returns whether the stream is open.
 */
export function useRequestStream(filters: RequestFilters = {}): boolean {
  const client = useQueryClient();
  const [connected, setConnected] = useState(false);
  const { endpoint, status } = filters;

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const key = gatewayKeys.requests(listFilters({ endpoint, status, limit: filters.limit }));
    const source = new EventSource(gatewayStreamUrl());
    let statsTimer: ReturnType<typeof setTimeout> | null = null;
    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false);
    source.addEventListener("request", (event) => {
      let row: GatewayRequest;
      try {
        row = JSON.parse((event as MessageEvent).data as string) as GatewayRequest;
      } catch {
        return;
      }
      if (matches(row, { endpoint, status })) {
        client.setQueryData<GatewayRequest[]>(key, (rows) => upsertRequest(rows ?? [], row, filters.limit));
      }
      statsTimer ??= setTimeout(() => {
        statsTimer = null;
        client.invalidateQueries({ queryKey: gatewayKeys.stats });
      }, 1000);
    });
    return () => {
      source.close();
      if (statsTimer) clearTimeout(statsTimer);
      setConnected(false);
    };
  }, [client, endpoint, status, filters.limit]);

  return connected;
}
