import { Boxes, CircleCheck, FlaskConical, LayoutGrid, MessageSquare, Settings, Upload, type LucideIcon } from "lucide-react";
import { Link, NavLink, Outlet, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { errorMessage } from "@/api/client";
import type { ModelEntry } from "@/api/types";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { TrainRunningWarning } from "@/components/jobs/TrainRunningWarning";
import { MODELS_PATH, modelDetailPath, type ModelTab } from "@/components/layout/nav";
import { ModelWorkspaceProvider, type ModelActions } from "@/components/models/ModelWorkspaceContext";
import { TabHeader } from "@/components/swift/TabHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useConfirm } from "@/hooks/confirm";
import { useDeleteModel, useLoadModel, useModels } from "@/hooks/queries";
import { cn } from "@/lib/utils";

/** Models under models/<project>/ can be deleted; legacy folders at the root cannot. */
const PROJECT_MODELS = "models/";

/** The model a route name stands for; a project model wins over a legacy root folder. */
function findModel(models: ModelEntry[], name: string): ModelEntry | undefined {
  const matches = models.filter((model) => model.name === name);
  return matches.find((model) => model.folder.startsWith(PROJECT_MODELS)) ?? matches[0];
}

const SECTIONS: { tab?: ModelTab; label: string; icon: LucideIcon }[] = [
  { label: "Summary", icon: LayoutGrid },
  { tab: "chat", label: "Chat", icon: MessageSquare },
  { tab: "tests", label: "Tests", icon: FlaskConical },
  { tab: "settings", label: "Settings", icon: Settings },
];

/** Presentational: the underlined tab bar of a model page; each tab is a route. */
function ModelSections({ name }: { name: string }) {
  return (
    <nav aria-label="Model sections" className="-mx-1 overflow-x-auto px-1">
      <ul className="m-0 flex w-max min-w-full list-none gap-1 border-b border-border/60 p-0">
        {SECTIONS.map(({ tab, label, icon: Icon }) => (
          <li key={label}>
            <NavLink
              to={modelDetailPath(name, tab)}
              end
              className={({ isActive }) =>
                cn(
                  "-mb-px inline-flex min-h-11 items-center gap-2 rounded-t-md border-b-2 px-3 text-body whitespace-nowrap transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  isActive
                    ? "border-foreground font-semibold text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )
              }
            >
              <Icon aria-hidden="true" className="size-4" />
              {label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * Container: one trained model. The header (name, folder, Load) and the tab bar stay put
 * while the Summary, Chat, Tests and Settings tabs (nested routes) change below; the
 * workspace keeps their shared state across tabs.
 */
export function ModelLayout() {
  const name = useParams().name ?? "";
  const navigate = useNavigate();
  const models = useModels();
  const load = useLoadModel();
  const remove = useDeleteModel();
  const confirm = useConfirm();
  const model = models.data ? findModel(models.data, name) : undefined;
  const back = { to: MODELS_PATH, label: "Models" };

  if (models.isPending) return <Skeleton className="h-64 rounded-xl" />;
  if (!model) {
    return (
      <div className="flex flex-col gap-6">
        <TabHeader back={back} title={name} />
        <ErrorAlert error={models.error} />
        {!models.error && (
          <EmptyState
            icon={Boxes}
            action={
              <Button asChild>
                <Link to={MODELS_PATH}>See every model</Link>
              </Button>
            }
          >
            There is no model called {name} in this project.
          </EmptyState>
        )}
      </div>
    );
  }

  const isProjectModel = model.folder.startsWith(PROJECT_MODELS);

  const onLoad = () =>
    load.mutate(model.folder, {
      onSuccess: (info) => toast.success(`Loaded ${info.folder}`, { description: `on ${info.device}` }),
      onError: (error) => toast.error(`Could not load ${model.folder}`, { description: errorMessage(error) }),
    });

  const onDelete = async () => {
    const confirmed = await confirm({
      title: "Delete model?",
      description: `Delete model "${model.name}"? Its folder ${model.folder} is removed for good.`,
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!confirmed) return;
    remove.mutate(model.name, {
      onSuccess: () => {
        toast.success(`Deleted model ${model.name}`);
        navigate(MODELS_PATH);
      },
      onError: (error) => toast.error("Could not delete the model", { description: errorMessage(error) }),
    });
  };

  const actions: ModelActions = {
    onLoad,
    ensureLoaded: () => (model.active ? Promise.resolve() : load.mutateAsync(model.folder)),
    onDelete: () => void onDelete(),
    isProjectModel,
    canDelete: isProjectModel && !model.active,
    loading: load.isPending && load.variables === model.folder,
    loadPending: load.isPending,
    deleting: remove.isPending,
  };

  return (
    <div className="flex flex-col gap-5">
      <TabHeader
        back={back}
        title={model.name}
        description={<span className="font-mono text-code-sm">{model.folder}</span>}
        actions={
          model.active ? (
            <Badge variant="success">
              <CircleCheck aria-hidden="true" />
              Active
            </Badge>
          ) : (
            <Button className="h-10 px-4" onClick={onLoad} disabled={!model.complete || load.isPending}>
              <Upload />
              {actions.loading ? "Loading..." : "Load"}
            </Button>
          )
        }
      />
      <ModelSections name={model.name} />
      <TrainRunningWarning />
      <ErrorAlert error={load.error ?? remove.error} />
      <ModelWorkspaceProvider key={model.folder} model={model} actions={actions}>
        <Outlet />
      </ModelWorkspaceProvider>
    </div>
  );
}
