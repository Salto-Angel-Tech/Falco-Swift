import { useMemo } from "react";
import type { AdkGraphBody } from "@/api/types";
import { toFlow, type AgentsById } from "@/lib/adkGraph";
import { GraphCanvas } from "./GraphCanvas";
import { GraphDisplayContext } from "./GraphDisplayContext";

interface GraphPreviewProps {
  body: AdkGraphBody;
  agents: AgentsById;
}

/** Presentational: a read-only canvas of a graph that is not saved yet. */
export function GraphPreview({ body, agents }: GraphPreviewProps) {
  const flow = useMemo(() => toFlow(body), [body]);
  const display = useMemo(() => ({ agents, highlighted: null }), [agents]);
  return (
    <GraphDisplayContext.Provider value={display}>
      <figure
        aria-label={`Preview of the graph ${body.name}`}
        className="h-80 min-w-0 overflow-hidden m-0 rounded-xl border border-(--glass-border) bg-(--glass-bg-subtle) sm:h-96"
      >
        <GraphCanvas nodes={flow.nodes} edges={flow.edges} activeEdges={null} readOnly />
      </figure>
    </GraphDisplayContext.Provider>
  );
}
