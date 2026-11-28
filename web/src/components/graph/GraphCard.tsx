import { Workflow } from "lucide-react";
import { m } from "motion/react";
import { Link } from "react-router-dom";
import type { AdkGraph, AdkNodeKind } from "@/api/types";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/format";
import { fadeUp, SPRING } from "@/lib/motion";

/** Node kinds worth counting on a card; every graph has exactly one input. */
const COUNTED: { kind: AdkNodeKind; singular: string; plural: string }[] = [
  { kind: "router", singular: "router", plural: "routers" },
  { kind: "agent", singular: "agent", plural: "agents" },
  { kind: "fallback", singular: "fallback", plural: "fallbacks" },
];

/** The distinct agents a graph hands queries to, in node order. */
function usedAgentIds(graph: AdkGraph): string[] {
  const ids = graph.nodes.map((node) => node.config.agent_id).filter((id): id is string => !!id);
  return [...new Set(ids)];
}

interface GraphCardProps {
  graph: AdkGraph;
  /** Agent id -> name; unknown ids (e.g. deleted agents) show as the id. */
  agentNames: Record<string, string>;
}

/** Presentational: one graph in the grid; the whole card opens it in the editor. */
export function GraphCard({ graph, agentNames }: GraphCardProps) {
  const agents = usedAgentIds(graph);
  return (
    <m.li variants={fadeUp} exit="exit" className="min-w-0">
      <m.div className="h-full" whileHover={{ y: -2 }} transition={SPRING}>
        <Link
          to={`/graphs/${encodeURIComponent(graph.id)}`}
          className="flex h-full min-w-0 flex-col gap-3 glass-subtle rounded-xl border p-4 outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="flex min-w-0 items-start gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-brand-tint text-primary">
              <Workflow aria-hidden="true" className="size-4" />
            </span>
            <span className="min-w-0 flex-1 truncate pt-1 text-headline-sm text-foreground">{graph.name}</span>
          </span>
          <span className="flex flex-wrap gap-1.5">
            {COUNTED.map(({ kind, singular, plural }) => {
              const count = graph.nodes.filter((node) => node.kind === kind).length;
              return (
                <Badge key={kind} variant={count ? "info" : "muted"}>
                  {count} {count === 1 ? singular : plural}
                </Badge>
              );
            })}
          </span>
          <span className="flex min-w-0 flex-wrap gap-1.5" aria-label="Agents used">
            {agents.length === 0 ? (
              <span className="text-caption text-text-3">No agents wired yet</span>
            ) : (
              agents.map((id) => (
                <Badge key={id} variant="muted" className="max-w-full truncate">
                  {agentNames[id] ?? id}
                </Badge>
              ))
            )}
          </span>
          <span className="mt-auto text-caption text-text-3">Updated {formatDate(graph.updated_at)}</span>
        </Link>
      </m.div>
    </m.li>
  );
}
