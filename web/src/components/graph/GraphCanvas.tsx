import "@xyflow/react/dist/style.css";
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  type Connection,
  type Edge,
  type IsValidConnection,
  type OnConnect,
  type OnEdgesChange,
  type OnNodesChange,
} from "@xyflow/react";
import { useMemo } from "react";
import { isFallbackEdge, type FlowEdge, type FlowNode } from "@/lib/adkGraph";
import { nodeTypes } from "./nodes";

interface GraphCanvasProps {
  nodes: FlowNode[];
  edges: FlowEdge[];
  /** Edge ids on the last routed path, animated and highlighted. */
  activeEdges: Set<string> | null;
  onNodesChange?: OnNodesChange<FlowNode>;
  onEdgesChange?: OnEdgesChange;
  onConnect?: OnConnect;
  isValidConnection?: (connection: Connection | Edge) => boolean;
  /** A preview: nothing can be moved, connected, selected or deleted. */
  readOnly?: boolean;
}

/**
 * Presentational: the React Flow canvas. Fallback edges are dashed; the routed path animates.
 * Read-only mode shows a graph without letting it change (the setup wizard's preview).
 */
export function GraphCanvas({
  nodes,
  edges,
  activeEdges,
  onNodesChange,
  onEdgesChange,
  onConnect,
  isValidConnection,
  readOnly = false,
}: GraphCanvasProps) {
  const decorated = useMemo(
    () =>
      edges.map((edge) => {
        const fallback = isFallbackEdge(edge, nodes);
        const active = activeEdges?.has(edge.id) ?? false;
        const classes = [fallback && "adk-edge-fallback", active && "adk-edge-active", activeEdges && !active && "adk-edge-dim"];
        return {
          ...edge,
          animated: active,
          label: fallback ? "fallback" : undefined,
          className: classes.filter(Boolean).join(" ") || undefined,
          markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
        };
      }),
    [edges, nodes, activeEdges],
  );

  return (
    <ReactFlow<FlowNode>
      className="adk-flow"
      nodes={nodes}
      edges={decorated}
      nodeTypes={nodeTypes}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onConnect={onConnect}
      isValidConnection={isValidConnection as IsValidConnection}
      deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]}
      nodesDraggable={!readOnly}
      nodesConnectable={!readOnly}
      elementsSelectable={!readOnly}
      fitView
      fitViewOptions={{ padding: 0.2, maxZoom: 1.1 }}
      minZoom={0.2}
      proOptions={{ hideAttribution: true }}
    >
      <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
      <Controls showInteractive={false} />
      {!readOnly && <MiniMap pannable zoomable className="hidden md:block" ariaLabel="Graph minimap" />}
    </ReactFlow>
  );
}
