import { describe, expect, it } from "vitest";
import type { Project } from "@/api/types";
import { homeProject, projectIdHint, visibleProjects } from "./projects";

describe("projectIdHint", () => {
  it("hides the id when it only repeats the name", () => {
    expect(projectIdHint({ id: "default", name: "Default" })).toBeNull();
    expect(projectIdHint({ id: "acme", name: "acme" })).toBeNull();
  });

  it("returns the id when it differs from the name", () => {
    expect(projectIdHint({ id: "acme-corp", name: "Acme Corp" })).toBe("acme-corp");
    expect(projectIdHint({ id: "p-2", name: "Default" })).toBe("p-2");
  });
});

const project = (id: string, name: string, created_at = ""): Project => ({ id, name, settings: {}, created_at });
const DEFAULT = project("default", "Default", "2026-11-27T02:48:26Z");
const DEMO = project("demo", "Customer support", "2026-11-27T06:41:32Z");
const ACME = project("acme", "Acme", "2026-11-28T00:00:00Z");

describe("visibleProjects", () => {
  it("hides the built-in default project once there is any other project", () => {
    expect(visibleProjects([DEFAULT, DEMO]).map((p) => p.id)).toEqual(["demo"]);
    expect(visibleProjects([DEFAULT, DEMO, ACME]).map((p) => p.id)).toEqual(["demo", "acme"]);
  });

  it("keeps the default project when it is the only one", () => {
    expect(visibleProjects([DEFAULT]).map((p) => p.id)).toEqual(["default"]);
  });
});

describe("homeProject", () => {
  it("opens the oldest visible project", () => {
    expect(homeProject([ACME, DEFAULT, DEMO])).toBe("demo");
  });

  it("falls back to the default project when nothing else exists", () => {
    expect(homeProject([DEFAULT])).toBe("default");
    expect(homeProject([])).toBe("default");
  });
});
