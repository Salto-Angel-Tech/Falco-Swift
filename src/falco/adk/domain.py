"""FalcoADK domain: agents, knowledge, routing graphs and their rules. Pure, no I/O.

A graph is a small DAG the gateway walks for every request: one ``input`` node, then
``router`` nodes (a Falco ``choice`` question whose options are the descriptions of
their targets), ending at an ``agent`` node (a RAG agent answers) or a ``fallback``
node (a fixed message, optionally handed to an agent).
"""

from dataclasses import dataclass, field
from typing import Any

NODE_KINDS = ("input", "router", "agent", "fallback")
TERMINAL_KINDS = ("agent", "fallback")
DEFAULT_MAX_OPTIONS = 20


# ---------- errors ----------


class AdkError(Exception):
    """Base class of every FalcoADK domain error."""


class NotFound(AdkError):
    """An agent, document or graph does not exist (HTTP 404)."""


class InvalidRequest(AdkError, ValueError):
    """The caller sent something the domain rejects (HTTP 400)."""


class InvalidGraph(InvalidRequest):
    """A graph breaks one or more structural rules (HTTP 400)."""

    def __init__(self, errors: list[str]):
        self.errors = list(errors)
        super().__init__("invalid graph: " + "; ".join(self.errors))


class Conflict(AdkError):
    """The change clashes with existing data, e.g. a duplicate name (HTTP 409)."""


class ModelUnavailable(AdkError):
    """No Falco classifier is loaded, so nothing can be routed (HTTP 409)."""


class ProviderError(AdkError):
    """A chat or embedding provider failed (HTTP 502)."""


class SecretsUnavailable(AdkError):
    """Secrets cannot be stored or read: FALCO_SECRET_KEY is missing or wrong (HTTP 503)."""


# ---------- agents and knowledge ----------


@dataclass
class Agent:
    id: str
    name: str
    description: str  # the routing description: the option text Falco chooses between
    provider: str
    model: str
    system_prompt: str = ""
    base_url: str | None = None
    api_key_env: str | None = None
    embedding_provider: str = "local"
    embedding_model: str | None = None
    top_k: int = 4
    created_at: str = ""
    updated_at: str = ""


@dataclass
class KnowledgeDocument:
    id: str
    agent_id: str
    name: str
    chars: int
    chunk_count: int
    embedder: str  # "provider:model" that embedded its chunks
    created_at: str = ""


@dataclass
class KnowledgeChunk:
    id: str
    agent_id: str
    document_id: str
    text: str
    position: int
    embedding: list[float] = field(default_factory=list)
    document_name: str = ""


@dataclass
class Source:
    chunk_id: str
    document_id: str
    document_name: str
    text: str
    score: float


# ---------- graphs ----------


@dataclass
class Node:
    id: str
    kind: str
    config: dict[str, Any] = field(default_factory=dict)
    position: dict[str, float] = field(default_factory=lambda: {"x": 0.0, "y": 0.0})


@dataclass
class Edge:
    id: str
    source: str
    target: str


def _position(raw) -> dict[str, float]:
    raw = raw if isinstance(raw, dict) else {}
    try:
        return {"x": float(raw.get("x", 0) or 0), "y": float(raw.get("y", 0) or 0)}
    except (TypeError, ValueError):
        return {"x": 0.0, "y": 0.0}


def _text(value) -> str:
    return value.strip() if isinstance(value, str) else ""


@dataclass
class Graph:
    id: str
    name: str
    nodes: list[Node] = field(default_factory=list)
    edges: list[Edge] = field(default_factory=list)
    created_at: str = ""
    updated_at: str = ""

    # ----- (de)serialisation -----

    @classmethod
    def from_spec(cls, graph_id: str, name: str, spec: dict, **timestamps) -> "Graph":
        """Build a graph from its JSON spec ``{"nodes": [...], "edges": [...]}``."""
        if not isinstance(spec, dict):
            raise InvalidGraph(["the graph spec must be an object with nodes and edges"])
        nodes, edges = [], []
        for raw in spec.get("nodes") or []:
            if not isinstance(raw, dict):
                raise InvalidGraph(["every node must be an object"])
            config = raw.get("config") or {}
            if not isinstance(config, dict):
                raise InvalidGraph([f"node {raw.get('id')!r}: config must be an object"])
            nodes.append(
                Node(
                    id=str(raw.get("id") or ""),
                    kind=str(raw.get("kind") or ""),
                    config=dict(config),
                    position=_position(raw.get("position")),
                )
            )
        for raw in spec.get("edges") or []:
            if not isinstance(raw, dict):
                raise InvalidGraph(["every edge must be an object"])
            source, target = str(raw.get("source") or ""), str(raw.get("target") or "")
            edge_id = str(raw.get("id") or f"{source}->{target}")
            edges.append(Edge(id=edge_id, source=source, target=target))
        return cls(id=graph_id, name=name, nodes=nodes, edges=edges, **timestamps)

    def to_spec(self) -> dict:
        return {
            "nodes": [
                {"id": n.id, "kind": n.kind, "config": n.config, "position": n.position}
                for n in self.nodes
            ],
            "edges": [{"id": e.id, "source": e.source, "target": e.target} for e in self.edges],
        }

    # ----- navigation -----

    def node(self, node_id: str) -> Node:
        for node in self.nodes:
            if node.id == node_id:
                return node
        raise InvalidGraph([f"unknown node {node_id!r}"])

    def input_node(self) -> Node:
        inputs = [n for n in self.nodes if n.kind == "input"]
        if len(inputs) != 1:
            raise InvalidGraph(["the graph needs exactly one input node"])
        return inputs[0]

    def targets(self, node_id: str) -> list[Node]:
        return [self.node(e.target) for e in self.edges if e.source == node_id]

    def options_of(self, router_id: str) -> list[Node]:
        """The router's choices, in edge order: every target except the fallback."""
        return [n for n in self.targets(router_id) if n.kind != "fallback"]

    def fallback_of(self, router_id: str) -> Node | None:
        fallbacks = [n for n in self.targets(router_id) if n.kind == "fallback"]
        return fallbacks[0] if fallbacks else None

    def agent_ids(self) -> set[str]:
        ids = set()
        for node in self.nodes:
            agent_id = _text(node.config.get("agent_id"))
            if node.kind in TERMINAL_KINDS and agent_id:
                ids.add(agent_id)
        return ids

    # ----- validation -----

    def validate(
        self,
        agent_descriptions: dict[str, str],
        max_options: int = DEFAULT_MAX_OPTIONS,
    ) -> None:
        """Raise InvalidGraph listing every broken rule.

        ``agent_descriptions`` maps each existing agent id to its routing description.
        """
        errors: list[str] = []
        ids = [n.id for n in self.nodes]
        by_id: dict[str, Node] = {}
        for node in self.nodes:
            if not node.id:
                errors.append("every node needs an id")
            elif node.id in by_id:
                errors.append(f"duplicate node id {node.id!r}")
            by_id.setdefault(node.id, node)
            if node.kind not in NODE_KINDS:
                errors.append(f"node {node.id!r}: unknown kind {node.kind!r}, use {NODE_KINDS}")

        outgoing: dict[str, list[Node]] = {node_id: [] for node_id in ids}
        incoming: dict[str, int] = {node_id: 0 for node_id in ids}
        edge_ids, pairs = set(), set()
        for edge in self.edges:
            if edge.id in edge_ids:
                errors.append(f"duplicate edge id {edge.id!r}")
            edge_ids.add(edge.id)
            missing = [end for end in (edge.source, edge.target) if end not in by_id]
            for end in missing:
                errors.append(f"edge {edge.id!r} points at unknown node {end!r}")
            if missing:
                continue
            if edge.source == edge.target:
                errors.append(f"edge {edge.id!r} connects node {edge.source!r} to itself")
                continue
            if (edge.source, edge.target) in pairs:
                errors.append(f"duplicate edge {edge.source!r} -> {edge.target!r}")
                continue
            pairs.add((edge.source, edge.target))
            outgoing[edge.source].append(by_id[edge.target])
            incoming[edge.target] += 1

        inputs = [n for n in self.nodes if n.kind == "input"]
        if len(inputs) != 1:
            errors.append(f"the graph needs exactly one input node, found {len(inputs)}")
        for node in inputs:
            if len(outgoing.get(node.id, [])) != 1:
                errors.append("the input node must have exactly one outgoing edge")
            if incoming.get(node.id):
                errors.append("the input node cannot have incoming edges")

        for node in self.nodes:
            if node.kind == "router":
                errors.extend(
                    self._router_errors(
                        node, outgoing.get(node.id, []), agent_descriptions, max_options
                    )
                )
            elif node.kind in TERMINAL_KINDS:
                errors.extend(self._terminal_errors(node, outgoing.get(node.id, [])))
                agent_id = _text(node.config.get("agent_id"))
                if agent_id and agent_id not in agent_descriptions:
                    errors.append(f"node {node.id!r}: unknown agent {agent_id!r}")

        if self._has_cycle(outgoing):
            errors.append("the graph has a cycle: routes must always end at an agent or fallback")
        if errors:
            raise InvalidGraph(errors)

    @staticmethod
    def _terminal_errors(node: Node, targets: list[Node]) -> list[str]:
        errors = []
        if targets:
            errors.append(f"{node.kind} node {node.id!r} cannot have outgoing edges")
        agent_id = _text(node.config.get("agent_id"))
        if node.kind == "agent" and not agent_id:
            errors.append(f"agent node {node.id!r} needs an agent_id")
        if node.kind == "fallback" and not agent_id and not _text(node.config.get("message")):
            errors.append(f"fallback node {node.id!r} needs a message or an agent_id")
        return errors

    def _router_errors(
        self,
        node: Node,
        targets: list[Node],
        agent_descriptions: dict[str, str],
        max_options: int,
    ) -> list[str]:
        errors = []
        if not _text(node.config.get("instructions")):
            errors.append(f"router {node.id!r} needs instructions")
        for key in ("threshold", "min_confidence"):
            value = node.config.get(key, 0.0)
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                errors.append(f"router {node.id!r}: {key} must be a number between 0 and 1")
            elif not 0.0 <= float(value) <= 1.0:
                errors.append(f"router {node.id!r}: {key} must be between 0 and 1, got {value}")

        options = [t for t in targets if t.kind != "fallback"]
        fallbacks = [t for t in targets if t.kind == "fallback"]
        if any(t.kind == "input" for t in targets):
            errors.append(f"router {node.id!r} cannot point at the input node")
        if not options:
            errors.append(f"router {node.id!r} needs at least one outgoing edge to an agent/router")
        if len(options) > max_options:
            errors.append(
                f"router {node.id!r}: too many options: {len(options)} (max {max_options})"
            )
        if len(fallbacks) > 1:
            errors.append(f"router {node.id!r} may have at most one fallback edge")

        labels = []
        for target in options:
            label = option_label(target, agent_descriptions)
            if label is None:
                if target.kind == "router":
                    errors.append(
                        f"router {target.id!r} is an option of {node.id!r}, so it needs a "
                        "description"
                    )
                continue
            labels.append(label)
        duplicates = sorted({label for label in labels if labels.count(label) > 1})
        if duplicates:
            errors.append(f"router {node.id!r} has duplicate option descriptions: {duplicates}")
        return errors

    @staticmethod
    def _has_cycle(outgoing: dict[str, list[Node]]) -> bool:
        white, grey, black = 0, 1, 2
        color = dict.fromkeys(outgoing, white)
        for start in outgoing:
            if color[start] != white:
                continue
            stack = [(start, iter(outgoing[start]))]
            color[start] = grey
            while stack:
                node_id, children = stack[-1]
                child = next(children, None)
                if child is None:
                    color[node_id] = black
                    stack.pop()
                elif color.get(child.id) == grey:
                    return True
                elif color.get(child.id) == white:
                    color[child.id] = grey
                    stack.append((child.id, iter(outgoing[child.id])))
        return False


def option_label(node: Node, agent_descriptions: dict[str, str]) -> str | None:
    """The option text a router shows Falco for this target, or None when it has none."""
    if node.kind == "agent":
        description = agent_descriptions.get(_text(node.config.get("agent_id")))
        return description.strip() if description else None
    if node.kind == "router":
        return _text(node.config.get("description")) or None
    return None


def router_coverage_warnings(
    graph: "Graph",
    agent_descriptions: dict[str, str],
    trained: list[tuple[str, list[str]]] | None,
) -> list[str]:
    """Routers that ask the model a question it was never trained on.

    A router asks Falco its instructions with its targets' descriptions as options. The
    model only routes well when some trained choice question has those exact instructions
    and every one of those options; otherwise its answer is close to uniform. ``trained``
    is None when the trained questions are unknown, and then nothing is reported.
    """
    if trained is None:
        return []
    known = [(instructions.strip(), set(options)) for instructions, options in trained]
    warnings = []
    for router in (node for node in graph.nodes if node.kind == "router"):
        options = graph.options_of(router.id)
        if len(options) < 2:
            continue  # a single option skips the model
        labels = {option_label(node, agent_descriptions) for node in options}
        instructions = _text(router.config.get("instructions"))
        if not any(
            instructions == text and labels <= trained_options for text, trained_options in known
        ):
            warnings.append(
                f"Router {router.id} asks a question the active model was not trained on "
                "(these instructions with these options' descriptions). Add it to the dataset "
                "and retrain, or routing will be close to random."
            )
    return warnings


# ---------- routing results ----------


@dataclass
class RouteDecision:
    router_node_id: str
    chosen_node_id: str
    chosen_option: str
    distribution: dict[str, float]  # target node id -> probability
    confidence: float
    top_probability: float
    fell_back: bool = False
    low_confidence: bool = False


@dataclass
class RouteResult:
    decisions: list[RouteDecision]
    node_id: str  # the terminal node reached
    kind: str  # "agent" or "fallback"
    agent_id: str | None
    fell_back: bool


@dataclass
class InvokeResult:
    route: RouteResult
    agent_id: str | None
    answer: str
    sources: list[Source]
    latency_ms: float


@dataclass
class AskResult:
    """One agent's answer to a query, without routing (the gateway's "ask" mode)."""

    agent_id: str
    answer: str
    sources: list[Source]
    latency_ms: float
