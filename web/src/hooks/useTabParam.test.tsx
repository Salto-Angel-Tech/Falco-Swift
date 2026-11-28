import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { useTabParam } from "./useTabParam";

const TABS = ["playground", "evaluate"] as const;

function setup(url: string) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>
  );
  return renderHook(
    () => ({ tab: useTabParam(TABS, "playground"), location: useLocation() }),
    { wrapper },
  );
}

describe("useTabParam", () => {
  it("opens the tab named in ?tab=", () => {
    const { result } = setup("/swift/models/m1?tab=evaluate");

    expect(result.current.tab[0]).toBe("evaluate");
  });

  it("falls back to the default tab when ?tab= is missing or unknown", () => {
    expect(setup("/swift/models/m1").result.current.tab[0]).toBe("playground");
    expect(setup("/swift/models/m1?tab=nope").result.current.tab[0]).toBe("playground");
  });

  it("writes the chosen tab to the URL, keeping the other params", () => {
    const { result } = setup("/swift/models/m1?keep=1");

    act(() => result.current.tab[1]("evaluate"));

    expect(result.current.tab[0]).toBe("evaluate");
    const params = new URLSearchParams(result.current.location.search);
    expect(params.get("tab")).toBe("evaluate");
    expect(params.get("keep")).toBe("1");
  });

  it("drops ?tab= when going back to the default tab", () => {
    const { result } = setup("/swift/models/m1?tab=evaluate");

    act(() => result.current.tab[1]("playground"));

    expect(result.current.location.search).toBe("");
  });
});
