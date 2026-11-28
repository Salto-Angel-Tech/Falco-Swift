import { ArrowRight, FlaskConical, MessageSquare, Settings, Upload, type LucideIcon } from "lucide-react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { StatGrid } from "@/components/common/StatGrid";
import { legacyModelTab, modelDetailPath, type ModelTab } from "@/components/layout/nav";
import { useModelWorkspace } from "@/components/models/ModelWorkspaceContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { fixed, formatDate, percent } from "@/lib/format";

const NEXT_STEPS: { tab: ModelTab; title: string; text: string; icon: LucideIcon }[] = [
  {
    tab: "chat",
    title: "Chat",
    text: "Send a message and read the model's calibrated answers.",
    icon: MessageSquare,
  },
  {
    tab: "tests",
    title: "Tests",
    text: "Run saved reference cases and check every answer.",
    icon: FlaskConical,
  },
  {
    tab: "settings",
    title: "Settings",
    text: "Pick the questions it answers, see its config or delete it.",
    icon: Settings,
  },
];

/**
 * Container: the index tab of a model page: its status, key metrics and what to do next.
 * Old "?tab=evaluate" / "?tab=playground" links land on the matching tab.
 */
export function ModelSummaryPage() {
  const { model, actions } = useModelWorkspace();
  const [params] = useSearchParams();
  const legacy = legacyModelTab(params.get("tab"));
  if (legacy) return <Navigate to={modelDetailPath(model.name, legacy)} replace />;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={model.active ? "success" : "muted"}>{model.active ? "Active" : "Not loaded"}</Badge>
        <Badge variant={model.complete ? "muted" : "warning"}>{model.complete ? "Complete" : "Incomplete"}</Badge>
        <span className="font-mono text-caption text-text-3">updated {formatDate(model.mtime)}</span>
        {!model.active && (
          <Button
            className="ml-auto h-10 px-4"
            onClick={actions.onLoad}
            disabled={!model.complete || actions.loadPending}
          >
            <Upload />
            {actions.loading ? "Loading..." : "Load model"}
          </Button>
        )}
      </div>

      <section aria-labelledby="model-metrics" className="flex flex-col gap-3">
        <h3 id="model-metrics" className="text-headline-sm">
          Key metrics
        </h3>
        <StatGrid
          stats={[
            { label: "val accuracy", value: percent(model.metrics?.accuracy) },
            { label: "ece", value: fixed(model.metrics?.ece, 3) },
            { label: "val loss", value: fixed(model.metrics?.loss, 3) },
            { label: "epochs", value: model.metrics?.epochs ?? "–" },
          ]}
        />
      </section>

      <section aria-labelledby="model-next" className="flex flex-col gap-3">
        <h3 id="model-next" className="text-headline-sm">
          What can I do?
        </h3>
        <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 md:grid-cols-3">
          {NEXT_STEPS.map(({ tab, title, text, icon: Icon }) => (
            <li key={tab}>
              <Link
                to={modelDetailPath(model.name, tab)}
                className="group flex h-full min-h-24 flex-col gap-2 rounded-xl bg-surface-low p-4 ring-1 ring-border/60 transition-colors outline-none hover:bg-surface-container focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <span className="flex items-center gap-2 text-headline-sm text-foreground">
                  <Icon aria-hidden="true" className="size-[18px] text-muted-foreground" />
                  {title}
                  <ArrowRight
                    aria-hidden="true"
                    className="ml-auto size-4 text-text-3 transition-transform group-hover:translate-x-0.5"
                  />
                </span>
                <span className="text-body text-muted-foreground">{text}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
