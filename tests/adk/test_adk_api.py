import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from falco.adk.api import create_adk_router

AGENT = {
    "name": "billing",
    "description": "billing and invoices",
    "provider": "openai",
    "model": "gpt-5",
    "system_prompt": "You are billing.",
}


@pytest.fixture
def client(adk, monkeypatch):
    monkeypatch.delenv("FALCO_GATEWAY_TOKEN", raising=False)
    app = FastAPI()
    app.include_router(create_adk_router(lambda request: adk), prefix="/adk")
    return TestClient(app)


def create_agent(client, **overrides):
    response = client.post("/adk/agents", json={**AGENT, **overrides})
    assert response.status_code == 201, response.text
    return response.json()


def graph_body(agent_ids, name="main"):
    nodes = [
        {"id": "in", "kind": "input", "position": {"x": 0, "y": 0}},
        {
            "id": "r",
            "kind": "router",
            "config": {"instructions": "which team", "threshold": 0.6},
            "position": {"x": 200, "y": 0},
        },
        {"id": "fb", "kind": "fallback", "config": {"message": "Sorry"}},
    ]
    edges = [
        {"id": "e-in", "source": "in", "target": "r"},
        {"id": "e-fb", "source": "r", "target": "fb"},
    ]
    for i, agent_id in enumerate(agent_ids):
        nodes.append({"id": f"n{i}", "kind": "agent", "config": {"agent_id": agent_id}})
        edges.append({"id": f"e{i}", "source": "r", "target": f"n{i}"})
    return {"name": name, "nodes": nodes, "edges": edges}


def test_agent_crud_never_exposes_the_api_key(client):
    agent = create_agent(client)

    assert agent["has_api_key"] is False
    assert agent["embedding_provider"] == "local"
    assert client.put(f"/adk/agents/{agent['id']}/api-key", json={"api_key": "sk-1"}).json() == {
        "has_api_key": True
    }
    fetched = client.get(f"/adk/agents/{agent['id']}").json()
    assert fetched["has_api_key"] is True
    assert "sk-1" not in client.get("/adk/agents").text
    updated = client.put(f"/adk/agents/{agent['id']}", json={**AGENT, "model": "gpt-6"}).json()
    assert updated["model"] == "gpt-6"
    assert client.delete(f"/adk/agents/{agent['id']}/api-key").json() == {"has_api_key": False}
    assert client.delete(f"/adk/agents/{agent['id']}").status_code == 204
    assert client.get(f"/adk/agents/{agent['id']}").status_code == 404


def test_errors_map_to_http_statuses(client):
    assert client.post("/adk/agents", json={**AGENT, "provider": "nope"}).status_code == 400
    create_agent(client)
    assert client.post("/adk/agents", json=AGENT).status_code == 409
    assert client.get("/adk/graphs/ghost").status_code == 404
    assert client.post("/adk/agents", json={"name": "x"}).status_code == 422


def test_storing_a_key_without_falco_secret_key_is_503(client, monkeypatch, adk):
    agent = create_agent(client)
    adk.secrets._key = None

    response = client.put(f"/adk/agents/{agent['id']}/api-key", json={"api_key": "sk"})

    assert response.status_code == 503
    assert "FALCO_SECRET_KEY" in response.json()["detail"]


def test_documents_upload_list_search_and_delete(client):
    agent = create_agent(client)
    base = f"/adk/agents/{agent['id']}/documents"

    document = client.post(base, json={"name": "policy.md", "text": "Refunds take 5 days."})

    assert document.status_code == 201
    body = document.json()
    assert body["chunk_count"] == 1 and body["embedder"] == "local:hashing-512"
    assert [d["name"] for d in client.get(base).json()] == ["policy.md"]
    results = client.post(f"/adk/agents/{agent['id']}/search", json={"query": "refund"}).json()
    assert results["results"][0]["document_name"] == "policy.md"
    assert client.delete(f"{base}/{body['id']}").status_code == 204
    assert client.delete(f"{base}/{body['id']}").status_code == 404


def test_document_size_limit(client, adk):
    agent = create_agent(client)
    adk.max_document_chars = 5

    response = client.post(
        f"/adk/agents/{agent['id']}/documents", json={"name": "a", "text": "too long"}
    )

    assert response.status_code == 400


def test_graph_crud_route_and_invoke(client, fakes):
    billing = create_agent(client)
    tech = create_agent(client, name="tech", description="technical problems")
    body = graph_body([billing["id"], tech["id"]])

    created = client.post("/adk/graphs", json=body)
    assert created.status_code == 201, created.text
    graph = created.json()
    assert graph["nodes"][1]["position"] == {"x": 200.0, "y": 0.0}
    assert [g["id"] for g in client.get("/adk/graphs").json()] == [graph["id"]]

    fakes.router.script = {"which team": {"technical problems": 0.9}}
    route = client.post(f"/adk/graphs/{graph['id']}/route", json={"query": "server down"})
    assert route.status_code == 200
    assert route.json()["node_id"] == "n1"
    assert route.json()["decisions"][0]["distribution"] == {"n0": 0.0, "n1": 0.9}

    invoked = client.post(
        f"/adk/graphs/{graph['id']}/invoke", json={"query": "server down", "max_tokens": 64}
    ).json()
    assert invoked["answer"] == "the answer"
    assert invoked["agent_id"] == tech["id"]
    assert invoked["route"]["node_id"] == "n1"

    fakes.router.script = {}
    fallback = client.post(f"/adk/graphs/{graph['id']}/invoke", json={"query": "hi"}).json()
    assert fallback["answer"] == "Sorry" and fallback["route"]["fell_back"] is True

    renamed = client.put(f"/adk/graphs/{graph['id']}", json={**body, "name": "renamed"})
    assert renamed.json()["name"] == "renamed"
    assert client.delete(f"/adk/agents/{billing['id']}").status_code == 409
    assert client.delete(f"/adk/graphs/{graph['id']}").status_code == 204


def test_invalid_graphs_are_400_and_can_be_validated_as_drafts(client):
    body = graph_body(["ghost"])

    response = client.post("/adk/graphs", json=body)
    check = client.post("/adk/graphs/validate", json=body).json()

    assert response.status_code == 400
    assert "unknown agent 'ghost'" in response.json()["detail"]
    assert check["valid"] is False
    assert any("ghost" in error for error in check["errors"])


def test_route_without_a_loaded_model_is_409(client, fakes):
    agent = create_agent(client)
    graph = client.post("/adk/graphs", json=graph_body([agent["id"], agent["id"]]))
    assert graph.status_code == 400  # duplicate descriptions
    other = create_agent(client, name="other", description="other things")
    graph = client.post("/adk/graphs", json=graph_body([agent["id"], other["id"]])).json()
    fakes.router_loaded = False

    response = client.post(f"/adk/graphs/{graph['id']}/route", json={"query": "hi"})

    assert response.status_code == 409


def test_providers_lists_chat_and_embedding_options(client):
    body = client.get("/adk/providers").json()

    assert {p["id"] for p in body["chat"]} >= {"anthropic", "openai", "gemini"}
    assert body["embedding"][0] == {
        "id": "local",
        "default_model": "hashing-512",
        "requires_api_key": False,
    }
    assert body["node_kinds"] == ["input", "router", "agent", "fallback"]


def test_gateway_token_protects_every_endpoint(client, monkeypatch):
    monkeypatch.setenv("FALCO_GATEWAY_TOKEN", "s3cret")

    assert client.get("/adk/agents").status_code == 401
    assert client.get("/adk/providers").status_code == 401
    wrong = client.get("/adk/agents", headers={"Authorization": "Bearer nope"})
    assert wrong.status_code == 401
    assert wrong.headers["www-authenticate"] == "Bearer"
    ok = client.get("/adk/agents", headers={"Authorization": "Bearer s3cret"})
    assert ok.status_code == 200


# ---------- router coverage warnings ----------


@pytest.fixture
def trained():
    return {"questions": None}


@pytest.fixture
def covered_client(tmp_path, fakes, secret_key, monkeypatch, trained):
    from falco.adk.service import build_adk

    monkeypatch.delenv("FALCO_GATEWAY_TOKEN", raising=False)
    adk = build_adk(
        tmp_path / "covered.db",
        "default",
        fakes.get_router,
        chat_factory=fakes.chat_factory,
        embedder_factory=fakes.embedder_factory,
        trained_questions=lambda: trained["questions"],
    )
    app = FastAPI()
    app.include_router(create_adk_router(lambda request: adk), prefix="/adk")
    return TestClient(app)


def two_agent_graph(client):
    billing = create_agent(client)
    tech = create_agent(client, name="tech", description="technical problems")
    return graph_body([billing["id"], tech["id"]])


def test_validate_warns_about_a_router_the_model_was_not_trained_on(covered_client, trained):
    body = two_agent_graph(covered_client)
    trained["questions"] = [("another question", ["billing and invoices", "technical problems"])]

    check = covered_client.post("/adk/graphs/validate", json=body).json()

    assert check["valid"] is True
    assert check["errors"] == []
    assert len(check["warnings"]) == 1 and check["warnings"][0].startswith("Router r asks")


def test_a_trained_router_has_no_warnings_and_saved_graphs_report_them(covered_client, trained):
    body = two_agent_graph(covered_client)
    trained["questions"] = [("which team", ["billing and invoices", "technical problems"])]

    check = covered_client.post("/adk/graphs/validate", json=body).json()
    graph = covered_client.post("/adk/graphs", json=body).json()

    assert check["warnings"] == []
    assert graph["warnings"] == []
    trained["questions"] = []
    fetched = covered_client.get(f"/adk/graphs/{graph['id']}").json()
    assert len(fetched["warnings"]) == 1


def test_unknown_trained_questions_and_invalid_drafts_give_no_warnings(covered_client, trained):
    body = two_agent_graph(covered_client)

    assert covered_client.post("/adk/graphs/validate", json=body).json()["warnings"] == []
    trained["questions"] = []
    broken = covered_client.post("/adk/graphs/validate", json=graph_body(["ghost"])).json()
    assert broken["valid"] is False and broken["warnings"] == []
