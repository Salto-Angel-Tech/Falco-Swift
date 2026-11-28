"""The studio with FALCO_MODEL_STORE=s3: models are listed from the database, loaded from the
bucket through the local cache and deleted from the bucket. The /api/models response keeps
the same shape as with local folders, so the web console does not change."""

from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import falco.studio.app as studio
from falco.storage import projects
from falco.storage import repository as repo
from falco.storage.db import connect
from falco.storage.model_store import S3ModelStore, model_store_from_env

BUCKET = "falco-models"
NOUL = {"type": "noul", "instructions": "the customer is angry"}


class FakeClassifier:
    loaded: list[str] = []

    def __init__(self, folder):
        FakeClassifier.loaded.append(folder)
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
        repo.save_question_set(conn, "default", "default", {"angry": NOUL})
        projects.create_project(conn, "acme")
    return root


@pytest.fixture
def store(s3_env, root) -> S3ModelStore:
    store = model_store_from_env(root)
    assert isinstance(store, S3ModelStore)
    return store


@pytest.fixture
def client(store, root, tmp_path, monkeypatch):
    monkeypatch.delenv("FALCO_DB", raising=False)
    FakeClassifier.loaded = []
    monkeypatch.setattr(studio, "load_classifier", FakeClassifier)
    app = studio.create_app(root=root, state_dir=tmp_path / "state", model_store=store)
    with TestClient(app) as test_client:
        yield test_client


def publish(
    store, root: Path, tmp_path: Path, fake_model, project="default", name="m1", active=False
):
    """Upload a fake model and register it as training does, then drop the local copy."""
    ref = store.publish(project, name, fake_model(tmp_path / "work" / project / name))
    with connect(root / "falco.db") as conn:
        projects.register_model(
            conn,
            project,
            name,
            ref.uri,
            base="bert",
            store="s3",
            uri=ref.uri,
            version=ref.version,
            meta=store.read_meta(ref),
        )
        if active:
            projects.activate_model(conn, project, name)
    return ref


def test_models_are_listed_from_the_database_with_the_same_shape(
    client, store, root, tmp_path, fake_model
):
    publish(store, root, tmp_path, fake_model)

    [model] = client.get("/api/models").json()

    assert not (root / "models").exists()  # nothing on disk: it all came from the row
    assert set(model) == {
        "folder",
        "name",
        "base",
        "config",
        "metrics",
        "complete",
        "mtime",
        "active",
    }
    assert model["folder"] == "models/default/m1"
    assert (model["name"], model["base"], model["complete"], model["active"]) == (
        "m1",
        "bert",
        True,
        False,
    )
    assert model["metrics"]["dataset"] == "support"
    assert model["config"]["base"] == "bert"


def test_a_project_lists_only_its_own_models(client, store, root, tmp_path, fake_model):
    publish(store, root, tmp_path, fake_model, project="acme", name="a1")

    assert client.get("/api/models").json() == []
    assert [m["name"] for m in client.get("/api/projects/acme/models").json()] == ["a1"]


def test_loading_fetches_into_the_cache_then_loads_that_folder(
    client, store, root, tmp_path, fake_model
):
    ref = publish(store, root, tmp_path, fake_model)

    response = client.post("/api/models/load", json={"folder": "models/default/m1"})

    assert response.status_code == 200
    assert response.json()["folder"] == "models/default/m1"
    assert FakeClassifier.loaded == [str(store.cache_dir / "default" / "m1" / ref.version)]
    with connect(root / "falco.db") as conn:
        active = projects.active_model(conn, "default")
    assert (active["name"], active["store"], active["uri"]) == ("m1", "s3", ref.uri)
    [listed] = client.get("/api/models").json()
    assert listed["active"] is True


@pytest.mark.parametrize("folder", ["models/default/ghost", "models/acme/m1", "../m1"])
def test_loading_an_unregistered_model_is_rejected(
    client, store, root, tmp_path, fake_model, folder
):
    publish(store, root, tmp_path, fake_model)

    assert client.post("/api/models/load", json={"folder": folder}).status_code == 400
    assert FakeClassifier.loaded == []


def test_the_active_model_is_fetched_and_loaded_on_first_use(
    client, store, root, tmp_path, fake_model
):
    publish(store, root, tmp_path, fake_model, active=True)

    active = client.get("/api/models/active").json()["active"]

    assert active["folder"] == "models/default/m1"
    assert len(FakeClassifier.loaded) == 1
    decision = client.post("/api/decide", json={"state": "x", "questions": {"angry": NOUL}})
    assert decision.status_code == 200


def test_deleting_a_model_removes_it_from_the_bucket(
    client, store, root, tmp_path, fake_model, s3_client
):
    publish(store, root, tmp_path, fake_model, name="m1", active=True)
    publish(store, root, tmp_path, fake_model, name="m2")

    assert client.delete("/api/models/m1").status_code == 409  # the active one is kept
    assert client.delete("/api/models/m2").status_code == 200
    assert client.delete("/api/models/ghost").status_code == 404

    listed = s3_client.list_objects_v2(Bucket=BUCKET, Prefix="default/m2/")
    assert listed.get("KeyCount") == 0
    assert [m["name"] for m in client.get("/api/models").json()] == ["m1"]


def test_deleting_a_project_removes_its_bucket_prefix(
    client, store, root, tmp_path, fake_model, s3_client
):
    publish(store, root, tmp_path, fake_model, project="acme", name="a1")
    publish(store, root, tmp_path, fake_model, project="default", name="m1")

    assert client.delete("/api/projects/acme").status_code == 200

    assert s3_client.list_objects_v2(Bucket=BUCKET, Prefix="acme/").get("KeyCount") == 0
    assert s3_client.list_objects_v2(Bucket=BUCKET, Prefix="default/").get("KeyCount") > 0


def test_trained_questions_come_from_the_stored_metrics(store, root, tmp_path, fake_model):
    from falco.studio.autoload import trained_questions

    choice = {"type": "choice", "instructions": "which team", "options": ["billing", "tech"]}
    with connect(root / "falco.db") as conn:
        repo.add_samples(
            conn,
            "default",
            "support",
            [{"state": "s", "question": "team", **choice, "target": [1.0, 0.0]}],
        )
    publish(store, root, tmp_path, fake_model, active=True)
    app = SimpleNamespace(
        state=SimpleNamespace(db_path=root / "falco.db", root=root, model_store=store)
    )

    assert trained_questions(app, "default") == [("which team", ["billing", "tech"])]
