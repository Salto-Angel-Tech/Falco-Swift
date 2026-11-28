import { DEFAULT_PROJECT } from "@/api/client";
import type { Project } from "@/api/types";

/** The project id worth showing next to its name, or null when it only repeats the name. */
export function projectIdHint(project: Pick<Project, "id" | "name">): string | null {
  return project.id.toLowerCase() === project.name.trim().toLowerCase() ? null : project.id;
}

/**
 * The projects offered in the picker. The built-in default project always exists (the
 * backend and CLI fall back to it), but once the user has projects of their own it is
 * hidden so it does not show up as an empty extra tenant.
 */
export function visibleProjects(projects: Project[]): Project[] {
  const own = projects.filter((p) => p.id !== DEFAULT_PROJECT);
  return own.length ? own : projects;
}

/** The project the app opens when the current one is unknown or hidden: the oldest visible one. */
export function homeProject(projects: Project[]): string {
  const [first] = [...visibleProjects(projects)].sort((a, b) => a.created_at.localeCompare(b.created_at));
  return first?.id ?? DEFAULT_PROJECT;
}
