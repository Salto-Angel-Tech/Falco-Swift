import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/api/client";
import type { ProjectBody } from "@/api/types";
import { CreateProjectDialog } from "@/components/projects/CreateProjectDialog";
import { ProjectPicker } from "@/components/projects/ProjectPicker";
import { useProject } from "@/hooks/project";
import { homeProject, visibleProjects } from "@/lib/projects";

/** Container: lists the projects, switches between them and creates new ones. */
export function ProjectSwitcher() {
  const { project, setProject } = useProject();
  const [creating, setCreating] = useState(false);
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.projects.list });
  const create = useMutation({
    mutationFn: (body: ProjectBody) => api.projects.create(body),
    onSuccess: (created) => {
      setCreating(false);
      setProject(created.id);
      toast.success(`Created project ${created.name}`, { description: `Id: ${created.id}` });
    },
  });

  // A project deleted elsewhere (CLI, another tab), or the hidden built-in default one,
  // falls back to the home project.
  const list = projects.data;
  const visible = list ? visibleProjects(list) : [];
  useEffect(() => {
    if (list && !visibleProjects(list).some((p) => p.id === project)) setProject(homeProject(list));
  }, [list, project, setProject]);

  return (
    <>
      <ProjectPicker
        projects={visible}
        current={project}
        onSelect={setProject}
        onNew={() => {
          create.reset();
          setCreating(true);
        }}
      />
      {creating && (
        <CreateProjectDialog
          open
          onOpenChange={setCreating}
          onCreate={(body) => create.mutate(body)}
          pending={create.isPending}
          error={create.error ? errorMessage(create.error) : null}
        />
      )}
    </>
  );
}
