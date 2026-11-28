"""FalcoADK HTTP API: an APIRouter mounted by `falco serve` (/v1/adk) and the studio (/api/adk).

Inbound auth: when FALCO_GATEWAY_TOKEN is set every endpoint needs
``Authorization: Bearer <token>``; when it is unset the API is open (local use only).
API keys are write-only: responses only say ``has_api_key``.
"""

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import asdict
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from falco.adk.adapters.providers import EMBEDDING_PROVIDERS, default_key_env
from falco.adk.domain import (
    DEFAULT_MAX_OPTIONS,
    NODE_KINDS,
    Agent,
    Conflict,
    Graph,
    InvalidRequest,
    ModelUnavailable,
    NotFound,
    ProviderError,
    SecretsUnavailable,
)
from falco.adk.service import FalcoADK
from falco.auth import require_gateway_token
from falco.labelling.tag import DEFAULT_MODELS
from falco.labelling.teachers import OPENAI_PRESETS, PROVIDERS

# ---------- request bodies ----------


class AgentBody(BaseModel):
    name: str
    description: str = Field(description="routing description: the option Falco chooses")
    provider: str
    model: str
    system_prompt: str = ""
    base_url: str | None = None
    api_key_env: str | None = None
    embedding_provider: str = "local"
    embedding_model: str | None = None
    top_k: int = 4


class ApiKeyBody(BaseModel):
    api_key: str


class DocumentBody(BaseModel):
    name: str
    text: str


class SearchBody(BaseModel):
    query: str
    top_k: int | None = None


class Position(BaseModel):
    x: float = 0.0
    y: float = 0.0


class NodeBody(BaseModel):
    id: str
    kind: str
    config: dict = Field(default_factory=dict)
    position: Position = Field(default_factory=Position)


class EdgeBody(BaseModel):
    id: str | None = None
    source: str
    target: str


class GraphBody(BaseModel):
    name: str
    nodes: list[NodeBody] = Field(default_factory=list)
    edges: list[EdgeBody] = Field(default_factory=list)

    def spec(self) -> dict:
        return {
            "nodes": [node.model_dump() for node in self.nodes],
            "edges": [edge.model_dump() for edge in self.edges],
        }


class QueryBody(BaseModel):
    query: str


class InvokeBody(BaseModel):
    query: str
    max_tokens: int = 1024


# ---------- auth and errors ----------


@contextmanager
def domain_errors() -> Iterator[None]:
    """Translate FalcoADK domain errors into HTTP statuses."""
    statuses = (
        (NotFound, 404),
        (InvalidRequest, 400),
        ((Conflict, ModelUnavailable), 409),
        (ProviderError, 502),
        (SecretsUnavailable, 503),
    )
    try:
        yield
    except (
        NotFound,
        InvalidRequest,
        Conflict,
        ModelUnavailable,
        ProviderError,
        SecretsUnavailable,
    ) as error:
        status = next(code for kinds, code in statuses if isinstance(error, kinds))
        raise HTTPException(status_code=status, detail=str(error)) from error


def agent_out(adk: FalcoADK, agent: Agent) -> dict:
    return {**asdict(agent), "has_api_key": adk.has_api_key(agent.id)}


def graph_out(graph: Graph, warnings: list[str] | None = None) -> dict:
    """A graph as JSON; one graph also carries its non-blocking warnings (not the list)."""
    out = {
        "id": graph.id,
        "name": graph.name,
        **graph.to_spec(),
        "created_at": graph.created_at,
        "updated_at": graph.updated_at,
    }
    if warnings is not None:
        out["warnings"] = warnings
    return out


def providers_out() -> dict:
    chat = []
    for provider in PROVIDERS:
        preset = OPENAI_PRESETS.get(provider)
        chat.append(
            {
                "id": provider,
                "default_model": DEFAULT_MODELS.get(provider),
                "key_env": default_key_env(provider),
                "base_url": preset.base_url if preset else None,
                "supports_embeddings": provider in EMBEDDING_PROVIDERS,
            }
        )
    embedding = [
        {"id": name, "default_model": model, "requires_api_key": name != "local"}
        for name, model in EMBEDDING_PROVIDERS.items()
    ]
    return {
        "chat": chat,
        "embedding": embedding,
        "node_kinds": list(NODE_KINDS),
        "max_router_options": DEFAULT_MAX_OPTIONS,
    }


# ---------- router ----------


def current_adk(request: Request) -> FalcoADK:
    """The service for this request, from the getter its router stored (see create_adk_router)."""
    with domain_errors():
        return request.state.falco_adk_getter(request)


Adk = Annotated[FalcoADK, Depends(current_adk)]


def create_adk_router(get_adk: Callable[[Request], FalcoADK]) -> APIRouter:
    """All FalcoADK endpoints; ``get_adk(request)`` supplies the service for each request."""

    def bind_service(request: Request) -> None:
        # Router dependencies run before endpoint ones, so current_adk always finds it. Storing
        # the getter (not the service) keeps endpoints that need no service, like /providers, cheap.
        request.state.falco_adk_getter = get_adk

    router = APIRouter(
        tags=["adk"],
        dependencies=[Depends(require_gateway_token), Depends(bind_service)],
    )

    @router.get("/providers")
    def providers():
        return providers_out()

    # ----- agents -----

    @router.get("/agents")
    def list_agents(adk: Adk):
        with domain_errors():
            return [agent_out(adk, agent) for agent in adk.list_agents()]

    @router.post("/agents", status_code=201)
    def create_agent(body: AgentBody, adk: Adk):
        with domain_errors():
            return agent_out(adk, adk.create_agent(body.model_dump()))

    @router.get("/agents/{agent_id}")
    def get_agent(agent_id: str, adk: Adk):
        with domain_errors():
            return agent_out(adk, adk.get_agent(agent_id))

    @router.put("/agents/{agent_id}")
    def update_agent(agent_id: str, body: AgentBody, adk: Adk):
        with domain_errors():
            return agent_out(adk, adk.update_agent(agent_id, body.model_dump()))

    @router.delete("/agents/{agent_id}", status_code=204)
    def delete_agent(agent_id: str, adk: Adk):
        with domain_errors():
            adk.delete_agent(agent_id)
        return Response(status_code=204)

    @router.put("/agents/{agent_id}/api-key")
    def set_api_key(agent_id: str, body: ApiKeyBody, adk: Adk):
        with domain_errors():
            adk.set_api_key(agent_id, body.api_key)
            return {"has_api_key": adk.has_api_key(agent_id)}

    @router.delete("/agents/{agent_id}/api-key")
    def clear_api_key(agent_id: str, adk: Adk):
        with domain_errors():
            adk.clear_api_key(agent_id)
            return {"has_api_key": adk.has_api_key(agent_id)}

    # ----- knowledge -----

    @router.get("/agents/{agent_id}/documents")
    def list_documents(agent_id: str, adk: Adk):
        with domain_errors():
            return [asdict(document) for document in adk.list_documents(agent_id)]

    @router.post("/agents/{agent_id}/documents", status_code=201)
    def add_document(agent_id: str, body: DocumentBody, adk: Adk):
        with domain_errors():
            return asdict(adk.ingest(agent_id, body.name, body.text))

    @router.delete("/agents/{agent_id}/documents/{document_id}", status_code=204)
    def delete_document(agent_id: str, document_id: str, adk: Adk):
        with domain_errors():
            adk.delete_document(agent_id, document_id)
        return Response(status_code=204)

    @router.post("/agents/{agent_id}/search")
    def search(agent_id: str, body: SearchBody, adk: Adk):
        with domain_errors():
            results = adk.search(agent_id, body.query, body.top_k)
            return {"results": [asdict(source) for source in results]}

    # ----- graphs -----

    @router.get("/graphs")
    def list_graphs(adk: Adk):
        with domain_errors():
            return [graph_out(graph) for graph in adk.list_graphs()]

    @router.post("/graphs", status_code=201)
    def create_graph(body: GraphBody, adk: Adk):
        with domain_errors():
            graph = adk.create_graph(body.name, body.spec())
            return graph_out(graph, adk.warnings_of(graph))

    @router.post("/graphs/validate")
    def validate_graph(body: GraphBody, adk: Adk):
        with domain_errors():
            errors = adk.validate_graph(body.spec())
            warnings = [] if errors else adk.graph_warnings(body.spec())
            return {"valid": not errors, "errors": errors, "warnings": warnings}

    @router.get("/graphs/{graph_id}")
    def get_graph(graph_id: str, adk: Adk):
        with domain_errors():
            graph = adk.get_graph(graph_id)
            return graph_out(graph, adk.warnings_of(graph))

    @router.put("/graphs/{graph_id}")
    def update_graph(graph_id: str, body: GraphBody, adk: Adk):
        with domain_errors():
            graph = adk.update_graph(graph_id, body.name, body.spec())
            return graph_out(graph, adk.warnings_of(graph))

    @router.delete("/graphs/{graph_id}", status_code=204)
    def delete_graph(graph_id: str, adk: Adk):
        with domain_errors():
            adk.delete_graph(graph_id)
        return Response(status_code=204)

    @router.post("/graphs/{graph_id}/route")
    def route(graph_id: str, body: QueryBody, adk: Adk):
        with domain_errors():
            return asdict(adk.route(graph_id, body.query))

    @router.post("/graphs/{graph_id}/invoke")
    def invoke(graph_id: str, body: InvokeBody, adk: Adk):
        with domain_errors():
            return asdict(adk.invoke(graph_id, body.query, body.max_tokens))

    return router
