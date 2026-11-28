import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import type { ModelKind } from "../api/types";

const TEN_MINUTES = 10 * 60 * 1000;

export const modelCatalogKey = (kind: ModelKind, provider?: string | null) =>
  ["model-catalog", kind, kind === "encoder" ? null : provider || null] as const;

/**
 * The models a select offers for `kind` (and `provider`, except for encoders). Chat and
 * embedding catalogs wait until a provider is set. `refresh` bypasses the server's cache.
 */
export function useModelCatalog(kind: ModelKind, provider?: string | null) {
  const client = useQueryClient();
  const key = modelCatalogKey(kind, provider);
  const target = kind === "encoder" ? undefined : provider || undefined;
  const query = useQuery({
    queryKey: key,
    queryFn: () => api.modelCatalog(kind, target),
    staleTime: TEN_MINUTES,
    enabled: kind === "encoder" || !!provider,
  });
  const refresher = useMutation({
    mutationFn: () => api.modelCatalog(kind, target, true),
    onSuccess: (data) => client.setQueryData(key, data),
  });
  return {
    data: query.data,
    isLoading: query.isLoading,
    error: query.error ?? refresher.error,
    refresh: () => refresher.mutate(),
    refreshing: refresher.isPending,
  };
}
