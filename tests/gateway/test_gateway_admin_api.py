"""Studio admin routes of the gateway: /api/[projects/{p}/]gateway/..."""

import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import falco.studio.app as studio
from falco.gateway.service import build_authenticator, build_gateway
from falco.storage import projects
from falco.storage import repository as repo
from falco.storage.db import connect

ACME = "/api/projects/acme/gateway"
BETA = "/api/projects/beta/gateway"


class FakeClassifier:
    def __init__(self, folder):
        self.folder = folder
        self.device = "cpu"
        self.max_len = 384
        self.model = SimpleNamespace(temperature=1.5)

    def prediction(self, state, questions):
        return {name: {"type": "noul", "noul": 0.75} for name in questions}


@pytest.fixture
def root(tmp_path):
    root = tmp_path / "root"
    root.mkdir()
    with connect(root / "falco.db") as conn:
        for project in ("acme", "beta"):
            projects.create_project(conn, project)
            folder = root / "models" / project / "m1"
            folder.mkdir(parents=True)
            (folder / "config.json").write_text(json.dumps({"max_len": 384}), encoding="utf-8")
            projects.register_model(conn, project, "m1", f"models/{project}/m1")
            repo.save_question_set(
                conn, project, "default", {"angry": {"type": "noul", "instructions": "angry"}}
            )
    return root


@pytest.fixture
def client(root, tmp_path, monkeypatch):
    monkeypatch.delenv("FALCO_DB", raising=False)
    monkeypatch.setattr(studio, "load_classifier", FakeClassifier)
    app = studio.create_app(root=root, state_dir=tmp_path / "state", web_dist=None)
    with TestClient(app) as test_client:
        yield test_client


MODEL_ENDPOINT = {
    "slug": "sentiment",
    "kind": "model",
    "target_id": "m1",
    "mode": "decide",
    "config": {"question_set": "default"},
}


def create_endpoint(client, base=ACME, **overrides):
    response = client.post(f"{base}/endpoints", json={**MODEL_ENDPOINT, **overrides})
    assert response.status_code == 201, response.text
    return response.json()


# ---------- endpoints ----------


def test_endpoints_can_be_created_listed_updated_and_deleted(client):
    endpoint = create_endpoint(client)

    assert endpoint["slug"] == "sentiment" and endpoint["enabled"] is True
    assert [e["id"] for e in client.get(f"{ACME}/endpoints").json()] == [endpoint["id"]]
    patched = client.patch(f"{ACME}/endpoints/{endpoint['id']}", json={"enabled": False})
    assert patched.status_code == 200 and patched.json()["enabled"] is False
    assert client.get(f"{ACME}/endpoints/{endpoint['id']}").json()["enabled"] is False
    assert client.delete(f"{ACME}/endpoints/{endpoint['id']}").status_code == 204
    assert client.get(f"{ACME}/endpoints").json() == []


def test_an_invalid_endpoint_is_400_and_a_duplicate_409(client):
    assert (
        client.post(f"{ACME}/endpoints", json={**MODEL_ENDPOINT, "target_id": "x"}).status_code
        == 400
    )
    create_endpoint(client)

    assert client.post(f"{ACME}/endpoints", json=MODEL_ENDPOINT).status_code == 409


def test_the_unprefixed_routes_are_the_default_project(client):
    response = client.get("/api/gateway/endpoints")

    assert response.status_code == 200 and response.json() == []


def test_another_project_cannot_see_or_change_an_endpoint(client):
    endpoint = create_endpoint(client)

    assert client.get(f"{BETA}/endpoints").json() == []
    assert client.get(f"{BETA}/endpoints/{endpoint['id']}").status_code == 404
    assert (
        client.patch(f"{BETA}/endpoints/{endpoint['id']}", json={"enabled": False}).status_code
        == 404
    )
    assert client.delete(f"{BETA}/endpoints/{endpoint['id']}").status_code == 404


def test_try_runs_the_endpoint_and_logs_it(client):
    endpoint = create_endpoint(client)

    response = client.post(f"{ACME}/endpoints/{endpoint['id']}/try", json={"state": "furious"})

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["result"] == {"angry": {"type": "noul", "noul": 0.75}}
    logged = client.get(f"{ACME}/requests/{body['request_id']}").json()
    assert logged["status"] == "succeeded" and logged["token_id"] is None


def test_try_reports_an_invalid_payload(client):
    endpoint = create_endpoint(client)

    response = client.post(f"{ACME}/endpoints/{endpoint['id']}/try", json={})

    assert response.status_code == 422
    assert "state" in response.json()["detail"]


# ---------- tokens ----------


def test_a_token_is_shown_once(client, root):
    response = client.post(f"{ACME}/tokens", json={"name": "ci", "expires_in_days": 30})

    assert response.status_code == 201
    created = response.json()
    raw = created["token"]
    assert raw.startswith("flk_") and "hash" not in created
    listed = client.get(f"{ACME}/tokens").json()
    assert len(listed) == 1
    assert "token" not in listed[0] and "hash" not in listed[0]
    assert raw not in json.dumps(listed)
    assert build_authenticator(root / "falco.db").authenticate(raw).project_id == "acme"


def test_a_token_can_be_revoked_only_in_its_project(client, root):
    token = client.post(f"{ACME}/tokens", json={"name": "ci"}).json()

    assert client.post(f"{BETA}/tokens/{token['id']}/revoke").status_code == 404
    revoked = client.post(f"{ACME}/tokens/{token['id']}/revoke")

    assert revoked.status_code == 200 and revoked.json()["revoked_at"] is not None
    assert "hash" not in revoked.json()


def test_a_scoped_token_must_name_endpoints_of_the_project(client):
    theirs = create_endpoint(client, base=BETA)

    response = client.post(f"{ACME}/tokens", json={"name": "ci", "scopes": [theirs["id"]]})

    assert response.status_code == 400


# ---------- requests ----------


def log_some(root, project="acme"):
    gateway = build_gateway(root / "falco.db", project)
    endpoint = gateway.list_endpoints()[0]
    done = gateway.log_queued(endpoint, None, {"state": "x"})
    gateway.log_finished(done.id, http_status=200, result={"ok": True}, latency_ms=12.0)
    failed = gateway.log_queued(endpoint, None, {})
    gateway.log_finished(failed.id, http_status=502, error="boom", latency_ms=3.0)
    return done, failed


def test_requests_are_listed_filtered_and_read(client, root):
    create_endpoint(client)
    done, failed = log_some(root)

    assert {r["id"] for r in client.get(f"{ACME}/requests").json()} == {done.id, failed.id}
    only_failed = client.get(f"{ACME}/requests", params={"status": "failed"}).json()
    assert [r["id"] for r in only_failed] == [failed.id]
    detail = client.get(f"{ACME}/requests/{failed.id}").json()
    assert detail["error"] == "boom" and "result" not in detail
    assert client.get(f"{ACME}/requests", params={"status": "nope"}).status_code == 400


def test_another_project_cannot_read_a_request(client, root):
    create_endpoint(client)
    done, _ = log_some(root)

    assert client.get(f"{BETA}/requests").json() == []
    assert client.get(f"{BETA}/requests/{done.id}").status_code == 404


def test_request_stats(client, root):
    create_endpoint(client)
    log_some(root)

    stats = client.get(f"{ACME}/requests/stats").json()

    assert stats["counts"]["succeeded"] == 1 and stats["counts"]["failed"] == 1
    assert stats["success_rate"] == 0.5
    assert len(stats["buckets"]) == 24


def test_the_request_stream_sends_new_and_updated_rows(client, root):
    create_endpoint(client)
    done, failed = log_some(root)

    with client.stream(
        "GET",
        f"{ACME}/requests/stream",
        params={"since": "2000-01-01T00:00:00.000000Z", "max_seconds": 0.5},
    ) as response:
        text = "".join(response.iter_text())

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    events = [json.loads(line[6:]) for line in text.splitlines() if line.startswith("data: ")]
    assert {e["id"] for e in events} == {done.id, failed.id}
    assert "id: " in text  # the cursor, so EventSource resumes after a reconnect
    assert all("result" not in e for e in events)


def test_the_stream_of_another_project_is_empty(client, root):
    create_endpoint(client)
    log_some(root)

    with client.stream(
        "GET",
        f"{BETA}/requests/stream",
        params={"since": "2000-01-01T00:00:00.000000Z", "max_seconds": 0.3},
    ) as response:
        text = "".join(response.iter_text())

    assert "data: " not in text


def test_info_tells_the_ui_where_the_public_api_lives(client, monkeypatch):
    monkeypatch.setenv("FALCO_PUBLIC_API_URL", "https://api.example.com")

    info = client.get(f"{ACME}/info").json()

    assert info["public_url"] == "https://api.example.com"
    assert info["rate_limit_per_minute"] == 60
