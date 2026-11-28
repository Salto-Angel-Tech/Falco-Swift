import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";

/**
 * The active tab, kept in the URL as `?tab=` so links can open a page on a given tab and
 * Back returns to the previous one. Unknown values fall back to `fallback`, which is left
 * out of the URL.
 */
export function useTabParam<T extends string>(
  tabs: readonly T[],
  fallback: T,
): [T, (tab: string) => void] {
  const [params, setParams] = useSearchParams();
  const raw = params.get("tab");
  const tab = tabs.find((candidate) => candidate === raw) ?? fallback;

  const setTab = useCallback(
    (next: string) =>
      setParams((current) => {
        const updated = new URLSearchParams(current);
        if (next === fallback || !tabs.includes(next as T)) updated.delete("tab");
        else updated.set("tab", next);
        return updated;
      }),
    [fallback, setParams, tabs],
  );

  return [tab, setTab];
}
