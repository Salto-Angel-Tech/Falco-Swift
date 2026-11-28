import { act, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { MemoryRouter, Route, useNavigate } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { AnimatedRoutes, sectionKey } from "./AnimatedRoutes";

describe("sectionKey", () => {
  it.each([
    ["/", "/"],
    ["/swift", "/swift"],
    ["/swift/questions", "/swift"],
    ["/swift/models/m1", "/swift"],
    ["/jobs", "/jobs"],
    ["/jobs/abc123", "/jobs"],
    ["/agents", "/agents"],
    ["/agents/new", "/agents/*"],
    ["/agents/a1", "/agents/*"],
    ["/graphs", "/graphs"],
    ["/graphs/g1", "/graphs/*"],
  ])("maps %s to %s", (path, key) => {
    expect(sectionKey(path)).toBe(key);
  });
});

let mounts = 0;
let go: (path: string) => void = () => {};

function Jobs() {
  useEffect(() => {
    mounts += 1;
  }, []);
  return <p>jobs page</p>;
}

function Navigator() {
  const navigate = useNavigate();
  go = navigate;
  return null;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Navigator />
      <AnimatedRoutes>
        <Route path="/" element={<p>overview page</p>} />
        <Route path="/jobs" element={<Jobs />} />
        <Route path="/jobs/:jobId" element={<Jobs />} />
      </AnimatedRoutes>
    </MemoryRouter>,
  );
}

describe("AnimatedRoutes", () => {
  it("renders the page of the new route", async () => {
    renderAt("/");
    expect(screen.getByText("overview page")).toBeInTheDocument();

    act(() => go("/jobs"));

    expect(await screen.findByText("jobs page")).toBeInTheDocument();
  });

  it("keeps the same page mounted when only the job id changes", async () => {
    mounts = 0;
    renderAt("/jobs");

    act(() => go("/jobs/abc123"));
    await screen.findByText("jobs page");

    expect(mounts).toBe(1);
  });
});
