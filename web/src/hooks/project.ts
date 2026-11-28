import { createContext, useContext } from "react";
import { DEFAULT_PROJECT } from "@/api/client";

export const PROJECT_STORAGE_KEY = "falco.studio.project";
export const PROJECT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const SLUG_MAX_LENGTH = 40;

/**
 * The id the server derives from a project name ("Acme Corp" -> "acme-corp"); mirrors
 * slugify in falco/storage/projects.py. Only a preview: the server adds -2, -3... on
 * collision and its answer is the final id.
 */
export function projectSlug(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0080-\uffff]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/-+$/, "");
  return slug || "project";
}

export interface ProjectContextValue {
  /** The project every page works in. */
  project: string;
  /** Switch project: every page reloads its data from the new one. */
  setProject: (id: string) => void;
}

export const ProjectContext = createContext<ProjectContextValue | null>(null);

export function useProject(): ProjectContextValue {
  const value = useContext(ProjectContext);
  if (!value) throw new Error("useProject must be used inside <ProjectProvider>");
  return value;
}

/** The project picked last time in this browser; storage may be unavailable. */
export function readStoredProject(): string {
  try {
    const stored = localStorage.getItem(PROJECT_STORAGE_KEY);
    return stored && PROJECT_ID_PATTERN.test(stored) ? stored : DEFAULT_PROJECT;
  } catch {
    return DEFAULT_PROJECT;
  }
}

export function storeProject(id: string): void {
  try {
    localStorage.setItem(PROJECT_STORAGE_KEY, id);
  } catch {
    // Only a convenience: the project still switches for this session.
  }
}
