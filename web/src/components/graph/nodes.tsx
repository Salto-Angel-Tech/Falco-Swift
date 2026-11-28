import { Handle, Position, type NodeProps, type NodeTypes } from "@xyflow/react";
import { Bot, LifeBuoy, LogIn, Split, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { AdkNodeKind } from "@/api/types";
import { KIND_LABEL, type FlowNode } from "@/lib/adkGraph";
import { percent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useGraphDisplay } from "./GraphDisplayContext";

export const KIND_ICON: Record<AdkNodeKind, LucideIcon> = {
  input: LogIn,
  router: Split,
  agent: Bot,
  fallback: LifeBuoy,
};

const KIND_TONE: Record<AdkNodeKind, string> = {
  input: "bg-surface-container text-muted-foreground",
  router: "bg-secondary-container text-on-secondary-container",
  agent: "bg-brand-tint text-primary",
  fallback: "bg-warning-surface text-warning-text",
};

const HANDLE = "size-2.5! border-2! border-card! bg-primary!";

function NodeShell({
  id,
  kind,
  selected,
  title,
  children,
  target = true,
  source = true,
}: {
  id: string;
  kind: AdkNodeKind;
  selected: boolean;
  title: ReactNode;
  children?: ReactNode;
  target?: boolean;
  source?: boolean;
}) {
  const { highlighted } = useGraphDisplay();
  const onPath = highlighted?.has(id) ?? false;
  const Icon = KIND_ICON[kind];
  return (
    <div
      data-kind={kind}
      className={cn(
        "glass-fill flex w-56 flex-col gap-1.5 rounded-lg px-3 py-2.5 text-left ring-1 ring-(--glass-border) transition-[box-shadow,opacity]",
        selected && "ring-2 ring-ring",
        onPath && "ring-2 ring-foreground/60 shadow-md",
        highlighted && !onPath && "opacity-55",
      )}
    >
      {target && <Handle type="target" position={Position.Left} className={HANDLE} />}
      <div className="flex min-w-0 items-center gap-2">
        <span className={cn("grid size-6 shrink-0 place-items-center rounded-sm", KIND_TONE[kind])}>
          <Icon aria-hidden="true" className="size-3.5" />
        </span>
        <span className="label-caps text-text-3">{KIND_LABEL[kind]}</span>
        <span className="ml-auto truncate font-mono text-[10px] text-text-3">{id}</span>
      </div>
      <div className="min-w-0 truncate text-body font-semibold text-foreground">{title}</div>
      {children}
      {source && <Handle type="source" position={Position.Right} className={HANDLE} />}
    </div>
  );
}

function Hint({ children, warn = false }: { children: ReactNode; warn?: boolean }) {
  return (
    <p className={cn("line-clamp-2 text-caption", warn ? "text-warning-text" : "text-muted-foreground")}>{children}</p>
  );
}

function InputNode({ id, selected }: NodeProps<FlowNode>) {
  return (
    <NodeShell id={id} kind="input" selected={selected} title="User query" target={false}>
      <Hint>Every query enters here.</Hint>
    </NodeShell>
  );
}

function RouterNode({ id, data, selected }: NodeProps<FlowNode>) {
  const { config } = data;
  return (
    <NodeShell id={id} kind="router" selected={selected} title={config.description?.trim() || "Router"}>
      <Hint warn={!config.instructions?.trim()}>{config.instructions?.trim() || "No instructions yet"}</Hint>
      {!!config.threshold && (
        <span className="font-mono text-[10px] text-text-3">threshold {percent(config.threshold, 0)}</span>
      )}
    </NodeShell>
  );
}

function AgentNode({ id, data, selected }: NodeProps<FlowNode>) {
  const { agents } = useGraphDisplay();
  const agentId = data.config.agent_id;
  const agent = agentId ? agents[agentId] : undefined;
  return (
    <NodeShell id={id} kind="agent" selected={selected} title={agent?.name ?? "Pick an agent"} source={false}>
      <Hint warn={!agent}>{agent?.description ?? (agentId ? `Unknown agent ${agentId}` : "No agent selected")}</Hint>
    </NodeShell>
  );
}

function FallbackNode({ id, data, selected }: NodeProps<FlowNode>) {
  const { agents } = useGraphDisplay();
  const { message, agent_id: agentId } = data.config;
  const agent = agentId ? agents[agentId] : undefined;
  return (
    <NodeShell id={id} kind="fallback" selected={selected} title={agent ? `Fallback · ${agent.name}` : "Fallback"} source={false}>
      <Hint warn={!message?.trim() && !agentId}>{message?.trim() || (agent ? "Answered by the agent" : "No message yet")}</Hint>
    </NodeShell>
  );
}

export const nodeTypes: NodeTypes = {
  input: InputNode,
  router: RouterNode,
  agent: AgentNode,
  fallback: FallbackNode,
};
