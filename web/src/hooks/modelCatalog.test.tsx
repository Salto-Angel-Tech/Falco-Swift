import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/api/client";
import type { ModelCatalog } from "@/api/types";
import { useModelCatalog } from "./modelCatalog";

const catalog = (live: boolean): ModelCatalog => ({
  kind: "chat",
  provider: "openai",
  models: [{ id: "gpt-5", label: "GPT-5", source: "catalog" }],
  default: "gpt-5",
  live,
  warning: null,
});

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("useModelCatalog", () => {
  afterEach(() => vi.restoreAllMocks());

  it("loads the catalog of a provider and refreshes it on demand", async () => {
    const spy = vi
      .spyOn(api, "modelCatalog")
      .mockResolvedValueOnce(catalog(false))
      .mockResolvedValueOnce(catalog(true));
    const { result } = renderHook(() => useModelCatalog("chat", "openai"), { wrapper });

    await waitFor(() => expect(result.current.data?.live).toBe(false));
    expect(spy).toHaveBeenCalledWith("chat", "openai");

    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.data?.live).toBe(true));
    expect(spy).toHaveBeenLastCalledWith("chat", "openai", true);
  });

  it("waits for a provider before loading chat or embedding catalogs", () => {
    const spy = vi.spyOn(api, "modelCatalog").mockResolvedValue(catalog(false));
    renderHook(() => useModelCatalog("embedding", ""), { wrapper });
    expect(spy).not.toHaveBeenCalled();
  });

  it("loads encoders without a provider", async () => {
    const spy = vi.spyOn(api, "modelCatalog").mockResolvedValue(catalog(false));
    renderHook(() => useModelCatalog("encoder"), { wrapper });
    await waitFor(() => expect(spy).toHaveBeenCalledWith("encoder", undefined));
  });
});
