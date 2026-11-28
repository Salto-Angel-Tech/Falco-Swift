import {
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type Edge,
  type EdgeChange,
  type NodeChange,
} from "@xyflow/react";
import { CircleCheck, CircleX, Plus, Save, Trash2, Undo2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/api/client";
import type { AdkAgent, AdkGraphBody, AdkNodeConfig, AdkNodeKind, AdkRoute, AdkValidation } from "@/api/types";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { SectionCard } from "@/components/common/SectionCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useValidateGraph } from "@/hooks/adk";
import {
  KIND_LABEL,
  canConnect,
  edgeId,
  fromFlow,
  isFallbackEdge,
  isRouterOption,
  newNode,
  nodeIssues,
  nodeLabel,
  precheckGraph,
  routeHighlight,
  validationSummary,
  toFlow,
  type AgentsById,
  type FlowEdge,
  type FlowNode,
} from "@/lib/adkGraph";
import { GraphCanvas } from "./GraphCanvas";
import { GraphDisplayContext } from "./GraphDisplayContext";
import { GraphTestPanel } from "./GraphTestPanel";
import { NodeInspector } from "./NodeInspector";
import { KIND_ICON } from "./nodes";

const VALIDATE_DELAY_MS = 600;
const ADDABLE: AdkNodeKind[] = ["input", "router", "agent", "fallback"];

/** Node changes that only reflect UI state (selection, measured size) do not dirty the graph. */
const EDITS = new Set<NodeChange["type"] | EdgeChange["type"]>(["position", "remove", "add", "replace"]);

interface GraphEditorProps {
  /** The saved graph, or a draft for a new one (no id yet). */
  initial: AdkGraphBody & { id?: string };
  agents: AdkAgent[];
  maxOptions: number;
  saving: boolean;
  saveError: unknown;
  onSave: (body: AdkGraphBody, done: () => void) => void;
  onDelete?: () => void;
}

/** Container: edit one graph on the canvas, validate it as it changes, save and test it. */
export function GraphEditor({ initial, agents, maxOptions, saving, saveError, onSave, onDelete }: GraphEditorProps) {
  const start = useMemo(() => toFlow(initial), [initial]);
  const [name, setName] = useState(initial.name);
  const [nodes, setNodes] = useState<FlowNode[]>(start.nodes);
  const [edges, setEdges] = useState<FlowEdge[]>(start.edges);
  const [dirty, setDirty] = useState(!initial.id);
  const [server, setServer] = useState<AdkValidation | null>(null);
  const [route, setRoute] = useState<AdkRoute | null>(null);
  const { mutateAsync: validate } = useValidateGraph();

  const agentsById = useMemo<AgentsById>(
    () => Object.fromEntries(agents.map((agent) => [agent.id, { name: agent.name, description: agent.description }])),
    [agents],
  );
  const body = useMemo(() => fromFlow(name.trim(), nodes, edges), [name, nodes, edges]);
  // Positions do not affect validity: re-validate only when the structure or config changes.
  const structure = useMemo(
    () => JSON.stringify({ ...body, nodes: body.nodes.map(({ position: _p, ...rest }) => rest) }),
    [body],
  );
  const precheck = useMemo(() => precheckGraph(body, { agents: agentsById, maxOptions }), [body, agentsById, maxOptions]);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      validate(JSON.parse(structure) as AdkGraphBody)
        .then((result) => !cancelled && setServer(result))
        .catch((error: unknown) => !cancelled && setServer({ valid: false, errors: [errorMessage(error)] }));
    }, VALIDATE_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [structure, validate]);

  const edit = useCallback(() => {
    setDirty(true);
    setRoute(null);
  }, []);

  const onNodesChange = useCallback((changes: NodeChange<FlowNode>[]) => {
    setNodes((current) => applyNodeChanges(changes, current));
    if (changes.some((change) => EDITS.has(change.type))) edit();
  }, [edit]);

  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    setEdges((current) => applyEdgeChanges(changes, current));
    if (changes.some((change) => EDITS.has(change.type))) edit();
  }, [edit]);

  const isValidConnection = useCallback(
    (connection: Connection | Edge) => canConnect(connection, nodes, edges) === null,
    [nodes, edges],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      const reason = canConnect(connection, nodes, edges);
      if (reason) {
        toast.error(reason);
        return;
      }
      setEdges((current) => addEdge({ ...connection, id: edgeId(connection.source, connection.target) }, current));
      edit();
    },
    [nodes, edges, edit],
  );

  const addNode = (kind: AdkNodeKind) => {
    const rightmost = nodes.reduce((max, node) => Math.max(max, node.position.x), -260);
    const created = newNode(kind, nodes, { x: rightmost + 260, y: 40 + (nodes.length % 4) * 110 });
    setNodes((current) => [...current.map((node) => ({ ...node, selected: false })), { ...created, selected: true }]);
    setEdges((current) => current.map((edge) => ({ ...edge, selected: false })));
    edit();
  };

  const changeConfig = (id: string, config: AdkNodeConfig) => {
    setNodes((current) => current.map((node) => (node.id === id ? { ...node, data: { config } } : node)));
    edit();
  };

  const deleteNode = (id: string) => {
    setNodes((current) => current.filter((node) => node.id !== id));
    setEdges((current) => current.filter((edge) => edge.source !== id && edge.target !== id));
    edit();
  };

  const deleteEdge = (id: string) => {
    setEdges((current) => current.filter((edge) => edge.id !== id));
    edit();
  };

  const revert = () => {
    setName(initial.name);
    setNodes(start.nodes);
    setEdges(start.edges);
    setDirty(!initial.id);
    setRoute(null);
  };

  const save = () => {
    if (!body.name) {
      toast.error("Give the graph a name first");
      return;
    }
    onSave(body, () => setDirty(false));
  };

  const selectedNode = nodes.find((node) => node.selected);
  const selectedEdge = selectedNode ? undefined : edges.find((edge) => edge.selected);
  const byId = (id: string) => nodes.find((node) => node.id === id);
  const label = (id: string) => nodeLabel(byId(id), agentsById, id);
  const highlight = useMemo(() => (route ? routeHighlight(route, nodes, edges) : null), [route, nodes, edges]);
  const display = useMemo(
    () => ({ agents: agentsById, highlighted: highlight?.nodes ?? null }),
    [agentsById, highlight],
  );
  const { errors, warnings, valid } = validationSummary(precheck, server);
  const hasInput = nodes.some((node) => node.type === "input");

  return (
    <GraphDisplayContext.Provider value={display}>
      <div className="flex min-w-0 flex-col gap-4">
        <SectionCard contentClassName="gap-3">
          <div className="flex flex-col gap-3 md:flex-row md:items-center">
            <Input
              aria-label="Graph name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setDirty(true);
              }}
              placeholder="support-router"
              className="font-mono md:max-w-xs"
            />
            <div className="flex flex-wrap items-center gap-2">
              {dirty && <Badge variant="warning">unsaved changes</Badge>}
              {valid && (
                <Badge variant="success">
                  <CircleCheck aria-hidden="true" />
                  valid
                </Badge>
              )}
              {!valid && errors.length > 0 && (
                <Badge variant="danger">
                  <CircleX aria-hidden="true" />
                  {errors.length} {errors.length === 1 ? "issue" : "issues"}
                </Badge>
              )}
              {warnings.length > 0 && (
                <Badge variant="warning">
                  {warnings.length} {warnings.length === 1 ? "warning" : "warnings"}
                </Badge>
              )}
            </div>
            <div className="flex flex-wrap gap-2 md:ml-auto">
              {dirty && initial.id && (
                <Button variant="ghost" onClick={revert}>
                  <Undo2 />
                  Revert
                </Button>
              )}
              {onDelete && (
                <Button variant="destructive" onClick={onDelete}>
                  <Trash2 />
                  Delete
                </Button>
              )}
              <Button onClick={save} disabled={saving || !dirty}>
                <Save />
                {saving ? "Saving..." : initial.id ? "Save graph" : "Create graph"}
              </Button>
            </div>
          </div>
          <div role="toolbar" aria-label="Add nodes" className="flex flex-wrap items-center gap-2">
            <span className="label-caps text-text-3">Add</span>
            {ADDABLE.map((kind) => {
              const Icon = KIND_ICON[kind];
              return (
                <Button
                  key={kind}
                  variant="secondary"
                  size="sm"
                  onClick={() => addNode(kind)}
                  disabled={kind === "input" && hasInput}
                >
                  <Plus />
                  <Icon />
                  {KIND_LABEL[kind]}
                </Button>
              );
            })}
            <span className="text-caption text-text-3">
              Drag from a node's right handle to another node to connect. Delete with Backspace.
            </span>
          </div>
          <ErrorAlert error={saveError} title="Save failed" />
        </SectionCard>

        <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-12">
          <div className="h-[calc(100svh-16rem)] min-h-[460px] min-w-0 overflow-hidden rounded-xl border border-(--glass-border) bg-(--glass-bg-subtle) lg:col-span-8">
            <GraphCanvas
              nodes={nodes}
              edges={edges}
              activeEdges={highlight?.edges ?? null}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              isValidConnection={isValidConnection}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-4 lg:col-span-4">
            <NodeInspector
              agents={agents}
              node={selectedNode}
              isRouterOption={selectedNode ? isRouterOption(selectedNode.id, nodes, edges) : false}
              issues={selectedNode ? nodeIssues([...errors, ...warnings], selectedNode.id) : undefined}
              edge={selectedEdge}
              edgeLabels={
                selectedEdge
                  ? {
                      source: label(selectedEdge.source),
                      target: label(selectedEdge.target),
                      fallback: isFallbackEdge(selectedEdge, nodes),
                    }
                  : undefined
              }
              onConfigChange={changeConfig}
              onDeleteNode={deleteNode}
              onDeleteEdge={deleteEdge}
            />
            <SectionCard title="Validation" icon={valid ? CircleCheck : CircleX}>
              {errors.length > 0 ? (
                <ul className="m-0 flex list-disc flex-col gap-1.5 pl-5 text-body text-error-text">
                  {errors.map((error) => (
                    <li key={error} className="break-words">
                      {error}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-body text-text-3">
                  {valid ? "The graph follows every rule." : "Checking the graph..."}
                </p>
              )}
              {warnings.length > 0 && (
                <ul className="m-0 flex list-disc flex-col gap-1.5 pl-5 text-body text-warning-text">
                  {warnings.map((warning) => (
                    <li key={warning} className="break-words">
                      {warning}
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          </div>
        </div>

        {initial.id ? (
          <GraphTestPanel graphId={initial.id} dirty={dirty} label={label} onRoute={setRoute} />
        ) : (
          <SectionCard title="Test">
            <p className="text-body text-text-3">Create the graph to test it with real queries.</p>
          </SectionCard>
        )}
      </div>
    </GraphDisplayContext.Provider>
  );
}
