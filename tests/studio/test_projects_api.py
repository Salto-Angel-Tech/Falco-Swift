"""The Studio API per project: /api/projects/{id}/... sees only that project's data and
models; the legacy /api/... routes are the default project."""

import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import falco.studio.app as studio
from falco.storage import projects
from falco.storage.db import connect

FAKE = Path(__file__).resolve().parent.parent / "fixtures" / "fake_job.py"
NOUL = {"type": "noul", "instructions": "the customer is angry"}


class FakeClassifier:
    def __init__(self, folder):
        self.folder = folder
        self.device = "cpu"
        self.max_len = 384
        self.model = SimpleNamespace(temperature=1.5)

    def prediction(self, state, questions):
        return {name: {"type": "noul", "noul": 0.75} for name in questions}


ACME = "/api/projects/acme"
BETA = "/api/projects/beta"


@pytest.fixture
def root(tmp_path):
    root = tmp_path / "root"
    root.mkdir()
    with connect(root / "falco.db") as conn:
        projects.create_project(conn, "acme", "Acme", {"provider": "groq"})
        projects.create_project(conn, "beta")
    return root


@pytest.fixture
def client(root, tmp_path, monkeypatch):
    monkeypatch.delenv("FALCO_DB", raising=False)
    monkeypatch.setattr(studio, "load_classifier", FakeClassifier)
    app = studio.create_app(
        root=root, state_dir=tmp_path / "state", scripts={"tag": FAKE, "train": FAKE}
    )
    with TestClient(app) as test_client:
        yield test_client


def make_model(root: Path, relative: str) -> Path:
    folder = root / relative
    folder.mkdir(parents=True)
    (folder / "config.json").write_text(json.dumps({"max_len": 384}), encoding="utf-8")
    (folder / "head.pt").write_bytes(b"")
    return folder


# ---------- project management ----------


def test_list_projects(client):
    ids = [p["id"] for p in client.get("/api/projects").json()]

    assert ids == ["acme", "beta", "default"]


def test_create_project(client):
    response = client.post(
        "/api/projects", json={"id": "gamma", "name": "Gamma", "settings": {"max_len": 256}}
    )

    assert response.status_code == 201
    assert response.json()["settings"] == {"max_len": 256}
    assert client.get("/api/projects/gamma").json()["name"] == "Gamma"


def test_create_project_generates_the_id_from_the_name(client):
    first = client.post("/api/projects", json={"name": "Acme Corp"})
    second = client.post("/api/projects", json={"name": "Acme Corp"})

    assert first.status_code == 201
    assert first.json()["id"] == "acme-corp"
    assert first.json()["name"] == "Acme Corp"
    assert second.status_code == 201
    assert second.json()["id"] == "acme-corp-2"


def test_create_project_without_an_id_or_a_name_is_422(client):
    assert client.post("/api/projects", json={}).status_code == 422
    assert client.post("/api/projects", json={"name": "  "}).status_code == 422


@pytest.mark.parametrize(
    ("body", "status"),
    [({"id": "acme"}, 409), ({"id": "../x"}, 400), ({"id": "x", "settings": [1]}, 422)],
)
def test_create_project_rejects_bad_requests(client, body, status):
    assert client.post("/api/projects", json=body).status_code == status


def test_project_details_include_settings_and_models(client, root):
    with connect(root / "falco.db") as conn:
        projects.register_model(conn, "acme", "m1", "models/acme/m1")

    details = client.get(ACME).json()

    assert details["settings"] == {"provider": "groq"}
    assert [m["name"] for m in details["models"]] == ["m1"]


def test_unknown_project_is_404_everywhere(client):
    assert client.get("/api/projects/ghost").status_code == 404
    assert client.get("/api/projects/ghost/datasets").status_code == 404
    assert client.get("/api/projects/ghost/adk/agents").status_code == 404


def test_update_settings_merges(client):
    response = client.patch(f"{ACME}/settings", json={"settings": {"pooling": "mean"}})

    assert response.json()["settings"] == {"provider": "groq", "pooling": "mean"}


def test_delete_project_removes_its_data_and_model_folders(client, root):
    folder = make_model(root, "models/beta/m1")
    with connect(root / "falco.db") as conn:
        projects.register_model(conn, "beta", "m1", "models/beta/m1")

    assert client.delete(BETA).status_code == 200

    assert client.get(BETA).status_code == 404
    assert not folder.exists()


def test_the_default_project_cannot_be_deleted(client):
    assert client.delete("/api/projects/default").status_code == 400


# ---------- data isolation ----------


def test_question_sets_are_isolated_per_project(client):
    client.put(f"{ACME}/questions?set=qs", json={"questions": {"angry": NOUL}})

    assert client.get(f"{ACME}/questions?set=qs").status_code == 200
    assert client.get(f"{BETA}/questions?set=qs").status_code == 404
    assert client.get("/api/questions?set=qs").status_code == 404
    assert client.get(f"{ACME}/datasets").json()["questions"] == ["qs"]
    assert client.get(f"{BETA}/datasets").json()["questions"] == []


def test_cases_are_isolated_per_project(client):
    client.put(f"{ACME}/cases/c1", json={"state": "hi"})

    assert [c["name"] for c in client.get(f"{ACME}/cases").json()] == ["c1"]
    assert client.get(f"{BETA}/cases").json() == []
    assert client.delete(f"{BETA}/cases/c1").status_code == 404


def test_agents_are_isolated_per_project(client):
    agent = {
        "name": "billing",
        "description": "invoices",
        "provider": "openai",
        "model": "gpt-5",
        "api_key_env": "OPENAI_API_KEY",
    }
    created = client.post(f"{ACME}/adk/agents", json=agent).json()

    assert [a["name"] for a in client.get(f"{ACME}/adk/agents").json()] == ["billing"]
    assert client.get(f"{BETA}/adk/agents").json() == []
    assert client.get("/api/adk/agents").json() == []
    assert client.get(f"{BETA}/adk/agents/{created['id']}").status_code == 404


# ---------- models ----------


def test_models_are_listed_per_project(client, root):
    make_model(root, "models/acme/m1")
    make_model(root, "models/beta/m2")

    listed = [m["folder"] for m in client.get(f"{ACME}/models").json()]

    assert listed == ["models/acme/m1"]


def test_legacy_default_lists_root_and_its_own_models(client, root):
    make_model(root, "model_old")
    make_model(root, "models/default/m1")
    make_model(root, "models/acme/m2")

    listed = [m["folder"] for m in client.get("/api/models").json()]

    assert listed == ["model_old", "models/default/m1"]


def test_each_project_loads_its_own_model(client, root):
    make_model(root, "models/acme/m1")

    loaded = client.post(f"{ACME}/models/load", json={"folder": "models/acme/m1"})
    decided = client.post(f"{ACME}/decide", json={"state": "hi", "questions": {"a": NOUL}})

    assert loaded.status_code == 200
    assert decided.status_code == 200
    assert client.get(f"{ACME}/models/active").json()["active"]["folder"] == "models/acme/m1"
    assert client.get(f"{BETA}/models/active").json() == {"active": None}
    assert client.post(f"{BETA}/decide", json={"state": "hi", "questions": {}}).status_code == 409


def test_a_project_cannot_load_another_projects_model(client, root):
    make_model(root, "models/beta/m1")
    make_model(root, "model_old")

    assert client.post(f"{ACME}/models/load", json={"folder": "models/beta/m1"}).status_code == 400
    assert client.post(f"{ACME}/models/load", json={"folder": "model_old"}).status_code == 400


def test_loading_a_model_makes_it_the_projects_active_one(client, root):
    make_model(root, "models/acme/m1")

    client.post(f"{ACME}/models/load", json={"folder": "models/acme/m1"})

    with connect(root / "falco.db") as conn:
        assert projects.active_model(conn, "acme")["path"] == "models/acme/m1"


# ---------- jobs ----------


def test_jobs_belong_to_their_project(client):
    job = client.post(f"{ACME}/jobs", json={"kind": "train", "params": {}}).json()
    client.app.state.jobs.wait_finished(job["id"], timeout=30)

    assert job["project"] == "acme"
    assert "--output=models/acme/model_s1" in job["argv"]
    assert [j["id"] for j in client.get(f"{ACME}/jobs").json()] == [job["id"]]
    assert client.get(f"{BETA}/jobs").json() == []
    assert client.get(f"{BETA}/jobs/{job['id']}").status_code == 404
    assert client.post(f"{BETA}/jobs/{job['id']}/cancel").status_code == 404


def test_a_bad_train_output_is_a_400(client):
    response = client.post(
        f"{ACME}/jobs", json={"kind": "train", "params": {"output": "models/beta/x"}}
    )

    assert response.status_code == 400


# ---------- dataset summaries ----------


def sample(state: str, question: str = "angry") -> dict:
    return {
        "state": state,
        "question": question,
        "type": "noul",
        "instructions": "x",
        "options": ["sí", "no"],
        "target": [0.8, 0.2],
    }


def test_dataset_summaries_are_empty_without_data(client):
    assert client.get(f"{ACME}/datasets/summary").json() == []


def test_dataset_summaries_count_every_dataset_of_the_project(client, root):
    from falco.storage import repository as repo

    with connect(root / "falco.db") as conn:
        repo.add_samples(conn, "acme", "v1", [sample("a"), sample("a", "urgent"), sample("b")])
        repo.add_samples(conn, "acme", "v2", [sample("z")])
        repo.add_samples(conn, "beta", "secret", [sample("q")])

    summaries = client.get(f"{ACME}/datasets/summary").json()

    assert summaries == [
        {"name": "v1", "rows": 3, "usable": 3, "states": 2, "questions": {"angry": 2, "urgent": 1}},
        {"name": "v2", "rows": 1, "usable": 1, "states": 1, "questions": {"angry": 1}},
    ]
    assert [s["name"] for s in client.get(f"{BETA}/datasets/summary").json()] == ["secret"]


# ---------- model cards and deletion ----------


def test_models_include_name_base_and_metrics(client, root):
    trained = make_model(root, "models/acme/m1")
    (trained / "metrics.json").write_text(
        json.dumps({"accuracy": 0.9, "ece": 0.03, "loss": 0.4, "epochs": 3}), encoding="utf-8"
    )
    make_model(root, "models/acme/old")
    with connect(root / "falco.db") as conn:
        projects.register_model(conn, "acme", "m1", "models/acme/m1", base="bert-base")

    models = {m["name"]: m for m in client.get(f"{ACME}/models").json()}

    assert models["m1"]["base"] == "bert-base"
    assert models["m1"]["metrics"] == {"accuracy": 0.9, "ece": 0.03, "loss": 0.4, "epochs": 3}
    assert models["old"]["base"] is None
    assert models["old"]["metrics"] is None


def test_model_base_falls_back_to_the_config(client, root):
    folder = make_model(root, "models/acme/m1")
    (folder / "config.json").write_text(json.dumps({"base": "distilbert"}), encoding="utf-8")

    [model] = client.get(f"{ACME}/models").json()

    assert model["base"] == "distilbert"


def test_delete_model_removes_its_folder_and_row(client, root):
    folder = make_model(root, "models/acme/m1")
    with connect(root / "falco.db") as conn:
        projects.register_model(conn, "acme", "m1", "models/acme/m1")
        projects.register_model(conn, "acme", "m0", "models/acme/m0")
        projects.activate_model(conn, "acme", "m0")

    response = client.delete(f"{ACME}/models/m1")

    assert response.status_code == 200
    assert response.json() == {"deleted": "m1"}
    assert not folder.exists()
    with connect(root / "falco.db") as conn:
        assert [m["name"] for m in projects.list_models(conn, "acme")] == ["m0"]


def test_delete_a_missing_model_is_404(client):
    assert client.delete(f"{ACME}/models/ghost").status_code == 404


def test_a_project_cannot_delete_another_projects_model(client, root):
    folder = make_model(root, "models/beta/m1")

    assert client.delete(f"{ACME}/models/m1").status_code == 404
    assert folder.exists()


@pytest.mark.parametrize("name", ["...", "a%5Cb", "%2E%2E", "a.b", "a%20b"])
def test_delete_model_rejects_unsafe_names(client, root, name):
    make_model(root, "models/acme/m1")

    response = client.delete(f"{ACME}/models/{name}")

    assert response.status_code in (400, 404)
    assert (root / "models" / "acme" / "m1").exists()
    assert (root / "models").exists()


def test_delete_model_rejects_a_traversal_name_with_400(client):
    # a bare ".." is collapsed by HTTP clients before it is sent; encoded, it reaches us
    assert client.delete(f"{ACME}/models/%2E%2E").status_code == 400
    assert client.delete(f"{ACME}/models/a%5Cb").status_code == 400
    assert client.delete(f"{ACME}/models/a.b").status_code == 400


def test_delete_model_never_removes_a_legacy_root_folder(client, root):
    legacy = make_model(root, "model_old")

    assert client.delete("/api/models/model_old").status_code == 404
    assert legacy.exists()


def test_delete_the_loaded_model_is_409(client, root):
    folder = make_model(root, "models/acme/m1")
    client.post(f"{ACME}/models/load", json={"folder": "models/acme/m1"})

    assert client.delete(f"{ACME}/models/m1").status_code == 409
    assert folder.exists()


def test_delete_the_projects_active_model_is_409(client, root):
    folder = make_model(root, "models/acme/m1")
    with connect(root / "falco.db") as conn:
        projects.register_model(conn, "acme", "m1", "models/acme/m1")
        projects.activate_model(conn, "acme", "m1")

    assert client.delete(f"{ACME}/models/m1").status_code == 409
    assert folder.exists()


def test_delete_a_model_while_training_is_409(client, root):
    folder = make_model(root, "models/acme/m1")
    job = client.post(f"{ACME}/jobs", json={"kind": "train", "params": {"base": "sleep"}}).json()

    response = client.delete(f"{ACME}/models/m1")
    client.post(f"{ACME}/jobs/{job['id']}/cancel")
    client.app.state.jobs.wait_finished(job["id"], timeout=30)

    assert response.status_code == 409
    assert folder.exists()


# ---------- graph warnings from the active model's training data ----------


def routing_graph(client, instructions="which team"):
    ids = []
    for name, description in (("billing", "invoices"), ("tech", "app errors")):
        agent = {
            "name": name,
            "description": description,
            "provider": "openai",
            "model": "gpt-5",
            "api_key_env": "OPENAI_API_KEY",
        }
        ids.append(client.post(f"{ACME}/adk/agents", json=agent).json()["id"])
    nodes = [
        {"id": "in", "kind": "input"},
        {"id": "r", "kind": "router", "config": {"instructions": instructions}},
        {"id": "a", "kind": "agent", "config": {"agent_id": ids[0]}},
        {"id": "b", "kind": "agent", "config": {"agent_id": ids[1]}},
    ]
    edges = [
        {"id": "e1", "source": "in", "target": "r"},
        {"id": "e2", "source": "r", "target": "a"},
        {"id": "e3", "source": "r", "target": "b"},
    ]
    return {"name": "main", "nodes": nodes, "edges": edges}


def train_active_model(root: Path, dataset: str | None, instructions="which team") -> None:
    from falco.storage import repository as repo

    folder = make_model(root, "models/acme/m1")
    metrics = {"accuracy": 0.9} | ({"dataset": dataset} if dataset else {})
    (folder / "metrics.json").write_text(json.dumps(metrics), encoding="utf-8")
    row = {
        "state": "my invoice is wrong",
        "question": "team",
        "type": "choice",
        "instructions": instructions,
        "options": ["invoices", "app errors"],
        "target": [0.9, 0.1],
    }
    with connect(root / "falco.db") as conn:
        repo.add_samples(conn, "acme", "support", [row])
        projects.register_model(conn, "acme", "m1", "models/acme/m1")
        projects.activate_model(conn, "acme", "m1")


def test_a_router_trained_by_the_active_model_has_no_warnings(client, root):
    train_active_model(root, "support")

    check = client.post(f"{ACME}/adk/graphs/validate", json=routing_graph(client)).json()

    assert check["valid"] is True and check["warnings"] == []


def test_a_router_the_active_model_never_saw_is_warned_about(client, root):
    train_active_model(root, "support", instructions="something else")

    check = client.post(f"{ACME}/adk/graphs/validate", json=routing_graph(client)).json()

    assert len(check["warnings"]) == 1


def test_no_warnings_without_an_active_model_or_a_recorded_dataset(client, root):
    body = routing_graph(client, instructions="never trained")
    assert client.post(f"{ACME}/adk/graphs/validate", json=body).json()["warnings"] == []

    train_active_model(root, None)
    assert client.post(f"{ACME}/adk/graphs/validate", json=body).json()["warnings"] == []
