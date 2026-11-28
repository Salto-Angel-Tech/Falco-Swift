import { useQuery } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, getApiProject, setApiProject } from "@/api/client";
import { PROJECT_STORAGE_KEY, useProject } from "@/hooks/project";
import { ProjectProvider } from "./ProjectProvider";

function respond(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

/** Shows the question sets of the current project, as any page would. */
function Probe({ onReady }: { onReady: (setProject: (id: string) => void) => void }) {
  const { project, setProject } = useProject();
  const names = useQuery({ queryKey: ["datasets"], queryFn: api.datasets });
  onReady(setProject);
  return (
    <p>
      {project}: {names.data ? names.data.questions.join(",") : "loading"}
    </p>
  );
}

describe("ProjectProvider", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    setApiProject("default");
  });

  it("starts in the project stored last time", () => {
    localStorage.setItem(PROJECT_STORAGE_KEY, "acme");
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));

    render(
      <ProjectProvider>
        <Probe onReady={() => {}} />
      </ProjectProvider>,
    );

    expect(screen.getByText("acme: loading")).toBeInTheDocument();
    expect(getApiProject()).toBe("acme");
  });

  it("ignores a stored value that is not a valid project id", () => {
    localStorage.setItem(PROJECT_STORAGE_KEY, "../x");

    render(
      <ProjectProvider>
        <Probe onReady={() => {}} />
      </ProjectProvider>,
    );

    expect(getApiProject()).toBe("default");
  });

  it("switching project reloads the data from the new one and never shows the old cache", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
      respond({
        questions: String(url).includes("/projects/acme/") ? ["acme_set"] : ["default_set"],
        data: [],
        states: [],
        cases: [],
      }),
    );
    let switchTo: (id: string) => void = () => {};
    render(
      <ProjectProvider>
        <Probe onReady={(fn) => (switchTo = fn)} />
      </ProjectProvider>,
    );
    await screen.findByText("default: default_set");

    act(() => switchTo("acme"));

    expect(screen.queryByText(/default_set/)).toBeNull();
    await waitFor(() => expect(screen.getByText("acme: acme_set")).toBeInTheDocument());
    expect(localStorage.getItem(PROJECT_STORAGE_KEY)).toBe("acme");
  });
});
