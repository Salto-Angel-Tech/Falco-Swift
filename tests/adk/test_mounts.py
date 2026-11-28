"""The ADK router mounted in the studio (/api/adk) and in `falco serve` (/v1/adk)."""

import subprocess
import sys
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

AGENT = {"name": "a", "description": "things", "provider": "openai", "model": "m"}


def test_the_studio_and_the_adk_import_without_torch():
    code = (
        "import sys, falco.studio.app, falco.adk.api; sys.exit(1 if 'torch' in sys.modules else 0)"
    )

    assert subprocess.run([sys.executable, "-c", code], check=False).returncode == 0


class ChoiceClassifier:
    def __init__(self, folder=None):
        self.device, self.max_len = "cpu", 384
        self.model = SimpleNamespace(temperature=1.0)

    def prediction(self, state, questions):
        options = questions["route"]["options"]
        probability = {option: (1.0 if i == 0 else 0.0) for i, option in enumerate(options)}
        return {"route": {"type": "choice", "probability": probability, "confidence": 1.0}}


def two_agent_graph(client, base):
    ids = [
        client.post(f"{base}/agents", json={**AGENT, "name": n, "description": n}).json()["id"]
        for n in ("first", "second")
    ]
    body = {
        "name": "g",
        "nodes": [
            {"id": "in", "kind": "input"},
            {"id": "r", "kind": "router", "config": {"instructions": "pick"}},
            {"id": "n0", "kind": "agent", "config": {"agent_id": ids[0]}},
            {"id": "n1", "kind": "agent", "config": {"agent_id": ids[1]}},
        ],
        "edges": [
            {"source": "in", "target": "r"},
            {"source": "r", "target": "n0"},
            {"source": "r", "target": "n1"},
        ],
    }
    graph = client.post(f"{base}/graphs", json=body)
    assert graph.status_code == 201, graph.text
    return graph.json()["id"]


def test_studio_mounts_the_adk_under_api_adk(tmp_path, monkeypatch):
    import falco.studio.app as studio

    monkeypatch.delenv("FALCO_DB", raising=False)
    monkeypatch.delenv("FALCO_GATEWAY_TOKEN", raising=False)
    monkeypatch.setattr(studio, "load_classifier", ChoiceClassifier)
    root = tmp_path / "root"
    (root / "model_x").mkdir(parents=True)
    app = studio.create_app(root=root, state_dir=tmp_path / "state", web_dist=None)

    with TestClient(app) as client:
        graph_id = two_agent_graph(client, "/api/adk")
        no_model = client.post(f"/api/adk/graphs/{graph_id}/route", json={"query": "hi"})
        assert no_model.status_code == 409
        assert "no model loaded" in no_model.json()["detail"]

        assert client.post("/api/models/load", json={"folder": "model_x"}).status_code == 200
        routed = client.post(f"/api/adk/graphs/{graph_id}/route", json={"query": "hi"})

    assert routed.status_code == 200
    assert routed.json()["node_id"] == "n0"
    assert (root / "falco.db").is_file()


def test_serve_mounts_the_adk_under_v1_adk(tmp_path, monkeypatch):
    pytest.importorskip("torch")
    import falco.inference.api as api

    monkeypatch.setenv("FALCO_DB", str(tmp_path / "serve.db"))
    monkeypatch.setenv("FALCO_GATEWAY_TOKEN", "s3cret")  # /v1/adk is only mounted with it
    monkeypatch.setattr(api, "Classifier", ChoiceClassifier)

    with TestClient(api.create_app(), headers={"Authorization": "Bearer s3cret"}) as client:
        graph_id = two_agent_graph(client, "/v1/adk")
        routed = client.post(f"/v1/adk/graphs/{graph_id}/route", json={"query": "hi"})

    assert routed.status_code == 200
    assert routed.json()["agent_id"]
    assert (tmp_path / "serve.db").is_file()
