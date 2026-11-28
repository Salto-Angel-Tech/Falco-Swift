import { QueryClientProvider } from "@tanstack/react-query";
import { Fragment, type ReactNode, useCallback, useMemo, useState } from "react";
import { setApiProject } from "@/api/client";
import { ProjectContext, readStoredProject, storeProject } from "@/hooks/project";
import { makeQueryClient } from "@/lib/queryClient";

/**
 * Holds the current project. Switching gives the app a fresh query client and remounts
 * it, so nothing loaded for one project (cache, forms, open jobs) leaks into another.
 */
export function ProjectProvider({ children }: { children: ReactNode }) {
  const [project, setProjectState] = useState(() => {
    const stored = readStoredProject();
    setApiProject(stored);
    return stored;
  });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new cache per project
  const client = useMemo(() => makeQueryClient(), [project]);

  const setProject = useCallback((id: string) => {
    setApiProject(id);
    storeProject(id);
    setProjectState(id);
  }, []);
  const value = useMemo(() => ({ project, setProject }), [project, setProject]);

  return (
    <ProjectContext.Provider value={value}>
      <QueryClientProvider client={client}>
        <Fragment key={project}>{children}</Fragment>
      </QueryClientProvider>
    </ProjectContext.Provider>
  );
}
