"""`falco serve` mounts the public gateway for every project.

The legacy routes (/v1/adk, /v1/decide) are only mounted when FALCO_GATEWAY_TOKEN is set,
so without it nothing unauthenticated is served.
"""

import logging
import sys
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

pytest.importorskip("torch")  # the API imports the model module

import falco.inference.api as api  # noqa: E402
from falco import cli  # noqa: E402


class FakeClassifier:
    def __init__(self, folder):
        self.folder = folder
        self.device = "cpu"
        self.max_len = 384
        self.model = SimpleNamespace(temperature=1.5)

    def prediction(self, state, questions):
        return {name: {"type": "noul", "noul": 0.75} for name in questions}


@pytest.fixture
def serve_env(monkeypatch, db):
    monkeypatch.delenv("FALCO_GATEWAY_TOKEN", raising=False)
    monkeypatch.delenv("FALCO_PROJECT", raising=False)
    monkeypatch.delenv("FALCO_SERVE_ALL_PROJECTS", raising=False)
    monkeypatch.setenv("FALCO_DB", str(db))
    monkeypatch.setattr(api, "Classifier", FakeClassifier)
    return db


def test_serve_answers_a_gateway_call_with_a_model_endpoint(serve_env, acme, model_endpoint):
    model_endpoint(acme)
    _, raw = acme.create_token({"name": "ci"})

    with TestClient(api.create_app()) as client:
        response = client.post(
            "/v1/endpoints/sentiment",
            json={"state": "I am furious"},
            headers={"Authorization": f"Bearer {raw}"},
        )

    assert response.status_code == 200, response.text
    assert response.json()["result"] == {"angry": {"type": "noul", "noul": 0.75}}


TOKEN_HEADER = {"Authorization": "Bearer s3cret"}
DECIDE_BODY = {"state": "x", "questions": {"a": {"type": "noul", "instructions": "a"}}}


def test_without_the_token_the_legacy_routes_are_not_mounted(serve_env):
    with TestClient(api.create_app()) as client:
        responses = {
            "adk": client.get("/v1/adk/agents"),
            "adk_providers": client.get("/v1/adk/providers"),
            "decide": client.post("/v1/decide", json=DECIDE_BODY),
            "openapi": client.get("/openapi.json"),
            "docs": client.get("/docs"),
            "redoc": client.get("/redoc"),
        }
        public_docs = client.get("/v1/docs")

    assert {name: r.status_code for name, r in responses.items()} == dict.fromkeys(responses, 404)
    assert public_docs.status_code == 200


def test_without_the_token_the_default_model_is_not_loaded(serve_env, monkeypatch):
    def broken(folder):
        raise AssertionError("the default model only serves the legacy /v1/decide")

    monkeypatch.setattr(api, "Classifier", broken)

    with TestClient(api.create_app()) as client:
        health = client.get("/health")

    assert health.json() == {"status": "ok"}


def test_without_the_token_health_hides_the_model_details(serve_env):
    with TestClient(api.create_app()) as client:
        assert client.get("/health").json() == {"status": "ok"}


def test_the_gateway_works_without_the_token(serve_env, acme, model_endpoint):
    model_endpoint(acme)
    _, raw = acme.create_token({"name": "ci"})

    with TestClient(api.create_app()) as client:
        response = client.post(
            "/v1/endpoints/sentiment",
            json={"state": "I am furious"},
            headers={"Authorization": f"Bearer {raw}"},
        )
        without_key = client.post("/v1/endpoints/sentiment", json={"state": "x"})

    assert response.status_code == 200, response.text
    assert without_key.status_code == 401


def test_with_the_token_the_legacy_routes_are_mounted_and_protected(serve_env, monkeypatch):
    monkeypatch.setenv("FALCO_GATEWAY_TOKEN", "s3cret")

    with TestClient(api.create_app()) as client:
        anonymous = client.post("/v1/decide", json=DECIDE_BODY)
        decide = client.post("/v1/decide", json=DECIDE_BODY, headers=TOKEN_HEADER)
        adk_anonymous = client.get("/v1/adk/agents")
        adk = client.get("/v1/adk/agents", headers=TOKEN_HEADER)

    assert anonymous.status_code == 401
    assert decide.status_code == 200
    assert adk_anonymous.status_code == 401
    assert adk.status_code == 200


def test_a_gateway_key_does_not_open_the_legacy_routes(serve_env, monkeypatch, acme):
    monkeypatch.setenv("FALCO_GATEWAY_TOKEN", "s3cret")
    _, raw = acme.create_token({"name": "ci"})

    with TestClient(api.create_app()) as client:
        response = client.get("/v1/adk/agents", headers={"Authorization": f"Bearer {raw}"})

    assert response.status_code == 401


@pytest.mark.parametrize(
    ("token", "expected"),
    [
        (None, "legacy /v1/adk and /v1/decide: disabled (set FALCO_GATEWAY_TOKEN to enable)"),
        ("s3cret", "legacy /v1/adk and /v1/decide: enabled (need FALCO_GATEWAY_TOKEN)"),
    ],
)
def test_startup_logs_which_surfaces_are_mounted(serve_env, monkeypatch, caplog, token, expected):
    if token:
        monkeypatch.setenv("FALCO_GATEWAY_TOKEN", token)
    caplog.set_level(logging.INFO)

    with TestClient(api.create_app()):
        pass

    [line] = [r.getMessage() for r in caplog.records if "legacy /v1/adk" in r.getMessage()]
    assert expected in line
    assert "public gateway /v1/endpoints: enabled" in line


def test_the_public_docs_list_only_the_gateway_routes(serve_env):
    with TestClient(api.create_app()) as client:
        schema = client.get("/v1/openapi.json").json()
        docs = client.get("/v1/docs")

    paths = set(schema["paths"])
    assert paths == {"/v1/endpoints", "/v1/endpoints/{slug}", "/v1/requests/{request_id}"}
    assert docs.status_code == 200 and "swagger" in docs.text.lower()


def test_all_projects_mode_starts_without_a_default_model(serve_env, monkeypatch):
    def broken(folder):
        raise OSError("missing")

    monkeypatch.setattr(api, "Classifier", broken)
    monkeypatch.setenv("FALCO_SERVE_ALL_PROJECTS", "1")
    monkeypatch.setenv("FALCO_GATEWAY_TOKEN", "s3cret")

    with TestClient(api.create_app()) as client:
        health = client.get("/health")
        decide = client.post("/v1/decide", json=DECIDE_BODY, headers=TOKEN_HEADER)

    assert health.status_code == 200
    assert decide.status_code == 503


@pytest.fixture
def uvicorn_calls(monkeypatch):
    # serve() writes these; setenv first so monkeypatch restores them even when unset
    for name in ("FALCO_SERVE_ALL_PROJECTS", "FALCO_PROJECT"):
        monkeypatch.setenv(name, "")
        monkeypatch.delenv(name)
    calls = []
    monkeypatch.setitem(
        sys.modules, "uvicorn", SimpleNamespace(run=lambda *a, **k: calls.append(k))
    )
    return calls


def test_serve_without_a_project_serves_all_projects(monkeypatch, uvicorn_calls):
    cli.main(["serve"])

    assert uvicorn_calls
    import os

    assert os.environ.get("FALCO_SERVE_ALL_PROJECTS") == "1"


def test_serve_with_a_project_keeps_single_project_mode(monkeypatch, uvicorn_calls):
    cli.main(["serve", "--project", "acme"])

    import os

    assert os.environ.get("FALCO_SERVE_ALL_PROJECTS") is None
    assert os.environ["FALCO_PROJECT"] == "acme"
