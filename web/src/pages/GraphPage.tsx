import { Workflow } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { ApiError, errorMessage } from "@/api/client";
import type { AdkGraphBody } from "@/api/types";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { PageHeader } from "@/components/common/PageHeader";
import { GraphEditor } from "@/components/graph/GraphEditor";
import { GraphWizard } from "@/components/graph/GraphWizard";
import { NEW_SEGMENT as NEW } from "@/components/layout/nav";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useAdkProviders,
  useAgents,
  useCreateGraph,
  useDeleteGraph,
  useGraph,
  useUpdateGraph,
} from "@/hooks/adk";
import { useConfirm } from "@/hooks/confirm";
import { DEFAULT_MAX_ROUTER_OPTIONS } from "@/lib/adkGraph";

/** Container: /graphs/new sets a graph up with a short wizard; /graphs/:id edits it on the canvas. */
export function GraphPage() {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const agents = useAgents();
  const providers = useAdkProviders();
  const saved = id && id !== NEW ? id : null;
  const graph = useGraph(saved);
  const create = useCreateGraph();
  const update = useUpdateGraph();
  const remove = useDeleteGraph();
  const confirm = useConfirm();

  const missing = graph.error instanceof ApiError && graph.error.status === 404;
  const ready = agents.isSuccess && (!saved || graph.isSuccess);

  const onSave = (body: AdkGraphBody, done: () => void) => {
    if (!saved) return;
    update.mutate(
      { id: saved, body },
      {
        onSuccess: (result) => {
          done();
          toast.success(`Saved graph ${result.name}`);
        },
      },
    );
  };

  const onCreate = (body: AdkGraphBody) =>
    create.mutate(body, {
      onSuccess: (result) => {
        toast.success(`Created graph ${result.name}`, { description: "Fine-tune it on the canvas or test it." });
        navigate(`/graphs/${encodeURIComponent(result.id)}`, { replace: true });
      },
    });

  const onDelete = async () => {
    if (!saved || !graph.data) return;
    const confirmed = await confirm({
      title: "Delete graph?",
      description: `Delete graph "${graph.data.name}"?`,
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!confirmed) return;
    remove.mutate(saved, {
      onSuccess: () => {
        toast.success(`Deleted graph ${graph.data?.name ?? ""}`);
        navigate("/graphs", { replace: true });
      },
      onError: (error) => toast.error("Could not delete the graph", { description: errorMessage(error) }),
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        back={{ to: "/graphs", label: "Graphs" }}
        eyebrow="FalcoADK"
        title={saved ? (graph.data?.name ?? "Graph") : "New graph"}
        description={
          saved
            ? "Wire routers, agents and fallbacks: Falco picks an option at each router, then the chosen agent answers."
            : "Set up a router in four short steps: name it, pick the agents, choose how strict it is, and check the result."
        }
      />
      <ErrorAlert error={agents.error} title="Could not load agents" />
      {missing ? (
        <EmptyState
          icon={Workflow}
          action={
            <Button variant="secondary" asChild>
              <Link to="/graphs" replace>
                Back to graphs
              </Link>
            </Button>
          }
        >
          This graph does not exist anymore.
        </EmptyState>
      ) : (
        <>
          <ErrorAlert error={graph.error} title="Could not load the graph" />
          {ready && !saved ? (
            <GraphWizard
              agents={agents.data ?? []}
              maxOptions={providers.data?.max_router_options ?? DEFAULT_MAX_ROUTER_OPTIONS}
              onCreate={onCreate}
              creating={create.isPending}
              error={create.error}
            />
          ) : ready && graph.data ? (
            <GraphEditor
              key={graph.data.id}
              initial={graph.data}
              agents={agents.data ?? []}
              maxOptions={providers.data?.max_router_options ?? DEFAULT_MAX_ROUTER_OPTIONS}
              saving={update.isPending}
              saveError={update.error}
              onSave={onSave}
              onDelete={onDelete}
            />
          ) : (
            !graph.error && !agents.error && <Skeleton className="h-[480px] w-full" />
          )}
        </>
      )}
    </div>
  );
}
