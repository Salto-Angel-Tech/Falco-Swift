import { type FormEvent, useState } from "react";
import type { ProjectBody } from "@/api/types";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StepIntro } from "@/components/common/wizard/StepIntro";
import { projectSlug } from "@/hooks/project";

interface CreateProjectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (body: ProjectBody) => void;
  pending?: boolean;
  /** Error from the last attempt. */
  error?: string | null;
}

/** Presentational: the form to create a project; the server derives its id from the name. */
export function CreateProjectDialog({
  open,
  onOpenChange,
  onCreate,
  pending = false,
  error = null,
}: CreateProjectDialogProps) {
  const [name, setName] = useState("");
  const trimmed = name.trim();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!trimmed) return;
    onCreate({ name: trimmed });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
            <DialogDescription>
              Projects are fully isolated: datasets, agents, graphs, jobs and models never cross
              between them.
            </DialogDescription>
          </DialogHeader>
          <StepIntro
            example={
              <span>
                Make one project per client or product, e.g. “Acme Corp” or “Support bot”. You can switch
                between projects at any time.
              </span>
            }
          />
          <div className="space-y-1.5">
            <Label htmlFor="project-name">Name</Label>
            <Input
              id="project-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Acme Corp"
              autoFocus
            />
            {trimmed && (
              <p className="text-caption text-muted-foreground">
                Id:{" "}
                <span data-testid="project-id-preview" className="font-mono text-code-sm text-foreground">
                  {projectSlug(trimmed)}
                </span>{" "}
                (a number is added if it is taken)
              </p>
            )}
          </div>
          {error && <p className="text-caption text-error-text">{error}</p>}
          <DialogFooter>
            <Button type="submit" disabled={!trimmed || pending}>
              Create project
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
