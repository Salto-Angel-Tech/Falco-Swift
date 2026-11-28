import { CircleAlert, FlaskConical, Play, Route } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "@/api/client";
import type { AdkInvokeResult, AdkRoute } from "@/api/types";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { SectionCard } from "@/components/common/SectionCard";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useInvokeGraph, useRouteGraph } from "@/hooks/adk";
import { RouteResultView } from "./RouteResultView";

type Outcome = { route: AdkRoute; result?: AdkInvokeResult };

interface GraphTestPanelProps {
  graphId: string;
  /** True when the canvas has unsaved edits (tests run the saved graph). */
  dirty: boolean;
  label: (nodeId: string) => string;
  /** Called with the routed path to highlight on the canvas, or null to clear it. */
  onRoute: (route: AdkRoute | null) => void;
}

/** Inline alert for a test failure; a 409 means no Falco model is loaded in the studio. */
export function TestError({ error }: { error: unknown }) {
  if (error instanceof ApiError && error.status === 409) {
    return (
      <Alert variant="warning">
        <CircleAlert />
        <AlertDescription>
          <span>
            {error.message}. Routing needs a loaded Falco model:{" "}
            <Link to="/swift/models" className="font-semibold text-primary underline-offset-4 hover:underline">
              load one on the Models page
            </Link>
            .
          </span>
        </AlertDescription>
      </Alert>
    );
  }
  return <ErrorAlert error={error} />;
}

/** Container: try the saved graph with a query, routing only or invoking the chosen agent. */
export function GraphTestPanel({ graphId, dirty, label, onRoute }: GraphTestPanelProps) {
  const route = useRouteGraph(graphId);
  const invoke = useInvokeGraph(graphId);
  const [query, setQuery] = useState("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const pending = route.isPending || invoke.isPending;
  const error = route.error ?? invoke.error;
  const canRun = !pending && !!query.trim();

  const reset = () => {
    route.reset();
    invoke.reset();
    setOutcome(null);
    onRoute(null);
  };

  const runRoute = () => {
    if (!canRun) return;
    reset();
    route.mutate(query.trim(), {
      onSuccess: (data) => {
        setOutcome({ route: data });
        onRoute(data);
      },
    });
  };

  const runInvoke = () => {
    if (!canRun) return;
    reset();
    invoke.mutate(query.trim(), {
      onSuccess: (data) => {
        setOutcome({ route: data.route, result: data });
        onRoute(data.route);
      },
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      runRoute();
    }
  };

  return (
    <SectionCard
      title="Test"
      icon={FlaskConical}
      description="Route a query through the saved graph, or invoke the agent it lands on."
    >
      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-3">
          <Label htmlFor="graph-test-query" className="text-[13px] font-medium text-muted-foreground">
            Query
          </Label>
          <Textarea
            id="graph-test-query"
            rows={4}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="I was charged twice this month, can I get a refund?"
            className="font-mono text-code-base md:text-code-base"
          />
          {dirty && (
            <Alert variant="info">
              <CircleAlert />
              <AlertDescription>Tests run the saved graph: save your changes to try them.</AlertDescription>
            </Alert>
          )}
          <div className="flex flex-wrap gap-2">
            <Button onClick={runRoute} disabled={!canRun}>
              <Route />
              {route.isPending ? "Routing..." : "Route only"}
            </Button>
            <Button variant="secondary" onClick={runInvoke} disabled={!canRun}>
              <Play />
              {invoke.isPending ? "Invoking..." : "Invoke"}
            </Button>
            {outcome && (
              <Button variant="ghost" onClick={reset}>
                Clear
              </Button>
            )}
          </div>
          {error && <TestError error={error} />}
        </div>
        <div className="min-w-0">
          {outcome ? (
            <RouteResultView route={outcome.route} result={outcome.result} label={label} />
          ) : (
            <div className="grid min-h-40 place-items-center rounded-md bg-surface-low px-6 text-center text-body text-text-3">
              {pending ? "Running..." : "Route a query to see each router's decision here."}
            </div>
          )}
        </div>
      </div>
    </SectionCard>
  );
}
