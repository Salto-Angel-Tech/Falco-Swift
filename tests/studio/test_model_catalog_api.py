"""GET /api/models/catalog: the curated catalog merged with live provider listings."""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import falco.studio.app as studio
from falco.catalog import default_model
from falco.catalog.live import LiveCatalog

FAKE = Path(__file__).resolve().parent.parent / "fixtures" / "fake_job.py"


class FakeLister:
    def __init__(self, ids=None, error=None):
        self.ids = ids or []
        self.error = error
        self.calls = 0

    def __call__(self, provider, api_key):
        self.calls += 1
        if self.error:
            raise self.error
        return list(self.ids)


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.delenv("FALCO_DB", raising=False)
    root = tmp_path / "root"
    root.mkdir()
    app = studio.create_app(
        root=root, state_dir=tmp_path / "state", scripts={"tag": FAKE, "train": FAKE}
    )
    with TestClient(app) as test_client:
        yield test_client


def use_lister(client, lister, env=None):
    env = {"OPENAI_API_KEY": "sk-test"} if env is None else env
    client.app.state.model_catalog = LiveCatalog(lister=lister, environ=env)


def test_chat_catalog_merges_curated_and_live_models(client):
    use_lister(client, FakeLister(["gpt-5", "zz-new-model", "text-embedding-3-small"]))

    body = client.get("/api/models/catalog", params={"kind": "chat", "provider": "openai"}).json()

    assert body["kind"] == "chat"
    assert body["provider"] == "openai"
    assert body["default"] == default_model("chat", "openai")
    assert body["live"] is True
    assert body["warning"] is None
    ids = [model["id"] for model in body["models"]]
    assert ids[0] == body["default"]
    assert ids[-1] == "zz-new-model"
    assert "text-embedding-3-small" not in ids
    assert body["models"][-1]["source"] == "live"
    assert body["models"][0]["source"] == "catalog"


def test_catalog_falls_back_to_curated_with_a_warning_without_a_key(client):
    lister = FakeLister(["gpt-5"])
    use_lister(client, lister, env={})

    body = client.get("/api/models/catalog", params={"kind": "chat", "provider": "openai"}).json()

    assert body["live"] is False
    assert "OPENAI_API_KEY" in body["warning"]
    assert body["models"][0]["id"] == body["default"]
    assert lister.calls == 0


def test_catalog_survives_a_failing_provider(client):
    use_lister(client, FakeLister(error=ConnectionError("network down")))

    response = client.get("/api/models/catalog", params={"kind": "chat", "provider": "openai"})

    assert response.status_code == 200
    assert response.json()["live"] is False
    assert "network down" in response.json()["warning"]


def test_refresh_bypasses_the_live_cache(client):
    lister = FakeLister(["gpt-5"])
    use_lister(client, lister)
    params = {"kind": "chat", "provider": "openai"}

    client.get("/api/models/catalog", params=params)
    client.get("/api/models/catalog", params=params)
    assert lister.calls == 1

    client.get("/api/models/catalog", params={**params, "refresh": "true"})
    assert lister.calls == 2


def test_encoder_catalog_ignores_the_provider(client):
    use_lister(client, FakeLister(["gpt-5"]))

    body = client.get("/api/models/catalog", params={"kind": "encoder", "provider": "x"}).json()

    assert body["provider"] is None
    assert body["default"] == default_model("encoder")
    assert body["live"] is False
    assert body["warning"] is None


def test_local_embeddings_list_only_the_catalog(client):
    body = client.get(
        "/api/models/catalog", params={"kind": "embedding", "provider": "local"}
    ).json()

    assert [model["id"] for model in body["models"]] == [body["default"]]
    assert body["live"] is False


@pytest.mark.parametrize(
    "params, needle",
    [
        ({"kind": "vision", "provider": "openai"}, "kind"),
        ({"kind": "chat", "provider": "nope"}, "provider"),
        ({"kind": "chat"}, "provider"),
        ({"kind": "embedding", "provider": "anthropic"}, "provider"),
    ],
)
def test_unknown_kind_or_provider_is_a_400(client, params, needle):
    response = client.get("/api/models/catalog", params=params)

    assert response.status_code == 400
    assert needle in response.json()["detail"]
