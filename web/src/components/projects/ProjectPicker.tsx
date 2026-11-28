import { FolderKanban, Plus } from "lucide-react";
import type { Project } from "@/api/types";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { projectIdHint } from "@/lib/projects";

export const NEW_PROJECT = "__new__";

interface ProjectPickerProps {
  projects: Project[];
  current: string;
  onSelect: (id: string) => void;
  onNew: () => void;
}

/** Presentational: picks the project every page works in. */
export function ProjectPicker({ projects, current, onSelect, onNew }: ProjectPickerProps) {
  // The current project is always selectable, even before the list arrives.
  const options = projects.some((p) => p.id === current)
    ? projects
    : [{ id: current, name: current, settings: {}, created_at: "" }, ...projects];
  const currentName = options.find((p) => p.id === current)?.name ?? current;

  return (
    <Select
      value={current}
      onValueChange={(value) => (value === NEW_PROJECT ? onNew() : onSelect(value))}
    >
      <SelectTrigger
        aria-label="Project"
        size="sm"
        title={currentName}
        className="h-8 max-w-72 gap-1.5 font-semibold"
      >
        <FolderKanban className="size-3.5 shrink-0 text-muted-foreground" />
        {/* The value slot is a flex box, so the ellipsis goes on the text inside it. */}
        <SelectValue className="min-w-0">
          <span className="truncate">{currentName}</span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((project) => {
          const idHint = projectIdHint(project);
          return (
            <SelectItem key={project.id} value={project.id} title={`Id: ${project.id}`}>
              {project.name}
              {idHint && (
                <span className="font-mono text-caption text-muted-foreground">{idHint}</span>
              )}
            </SelectItem>
          );
        })}
        <SelectSeparator />
        <SelectItem value={NEW_PROJECT}>
          <Plus className="size-3.5" />
          New project…
        </SelectItem>
      </SelectContent>
    </Select>
  );
}
