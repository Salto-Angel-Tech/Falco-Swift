import { MessageSquareText } from "lucide-react";
import type { AdkDecision, AdkInvokeResult, AdkRoute } from "@/api/types";
import { BarRow } from "@/components/common/BarRow";
import { SearchResults } from "@/components/agents/DocumentList";
import { Badge } from "@/components/ui/badge";
import { percent } from "@/lib/format";
import { rankDistribution } from "@/lib/predictions";

interface RouteResultViewProps {
  route: AdkRoute;
  /** Human label for a node id (agent name, router description...). */
  label: (nodeId: string) => string;
  /** Present after an invoke: the agent's answer, its sources and latency. */
  result?: AdkInvokeResult;
}

function DecisionView({ decision, label }: { decision: AdkDecision; label: (nodeId: string) => string }) {
  const name = label(decision.router_node_id);
  return (
    <section aria-label={`Router ${name}`} className="flex min-w-0 flex-col gap-3 rounded-md bg-surface-low p-3">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="label-caps shrink-0 text-text-3">Router</span>
          <span className="truncate font-mono text-code-base font-semibold text-foreground">{name}</span>
        </span>
        <span className="flex flex-wrap items-center gap-1.5">
          <Badge variant="muted">conf. {percent(decision.confidence)}</Badge>
          <Badge variant="muted">top {percent(decision.top_probability)}</Badge>
          {decision.fell_back && <Badge variant="warning">fell back</Badge>}
          {decision.low_confidence && <Badge variant="danger">low confidence</Badge>}
        </span>
      </header>
      <div className="flex flex-col gap-2">
        {rankDistribution(decision.distribution).map(([nodeId, value]) => (
          <BarRow
            key={nodeId}
            label={label(nodeId)}
            value={value}
            selected={nodeId === decision.chosen_node_id}
          />
        ))}
      </div>
      <p className="text-caption text-muted-foreground">
        Chose <span className="font-semibold text-foreground">{label(decision.chosen_node_id)}</span>
      </p>
    </section>
  );
}

/** Presentational: how a query was routed, plus the answer when it was invoked. */
export function RouteResultView({ route, label, result }: RouteResultViewProps) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {route.decisions.map((decision) => (
        <DecisionView key={decision.router_node_id} decision={decision} label={label} />
      ))}
      <p className="flex flex-wrap items-center gap-2 text-body">
        <span>
          Ended on <span className="font-semibold text-primary">{label(route.node_id)}</span>
        </span>
        <Badge variant="muted">{route.kind}</Badge>
        {route.fell_back && <Badge variant="warning">fell back</Badge>}
        {result && (
          <Badge variant="muted" title="Total invoke latency">
            {Math.round(result.latency_ms)} ms
          </Badge>
        )}
      </p>
      {result && (
        <>
          <div className="flex flex-col gap-2 rounded-md bg-brand-tint/60 p-3">
            <span className="flex items-center gap-1.5 label-caps text-primary">
              <MessageSquareText aria-hidden="true" className="size-3.5" />
              Answer
            </span>
            <p className="text-body break-words whitespace-pre-wrap text-foreground">{result.answer}</p>
          </div>
          {result.sources.length > 0 && (
            <div className="flex flex-col gap-2">
              <span className="label-caps text-text-3">Sources</span>
              <SearchResults results={result.sources} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
