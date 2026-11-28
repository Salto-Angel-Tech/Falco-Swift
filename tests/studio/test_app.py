import json
import logging
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import falco.studio.app as studio
from falco.http_logging import LOGGER_NAME
from falco.questions.schema import validate_question
from falco.storage import repository as repo
from falco.storage.db import connect

FAKE = Path(__file__).resolve().parent.parent / "fixtures" / "fake_job.py"
NOUL = {"type": "noul", "instructions": "the customer is angry"}
CHOICE = {"type": "choice", "instructions": "area", "options": ["billing", "tech"]}


class FakeClassifier:
    """Stands in for the real model: no weights, no GPU, deterministic answers."""

    def __init__(self, folder):
        self.folder = folder
        self.device = "cpu"
        self.max_len = 384
        self.model = SimpleNamespace(temperature=1.5)
        self.calls = 0

    def prediction(self, state, questions):
        self.calls += 1
        for name, question in questions.items():
            validate_question(name, question)
        return {name: {"type": "noul", "noul": 0.75} for name in questions}


@pytest.fixture
def root(tmp_path):
    root = tmp_path / "root"
    root.mkdir()
    with connect(root / "falco.db") as conn:
        repo.save_question_set(conn, "default", "default", {"angry": NOUL})
    return root


def open_db(root: Path):
    return connect(root / "falco.db")


@pytest.fixture
def client(root, tmp_path, monkeypatch):
    monkeypatch.delenv("FALCO_DB", raising=False)
    monkeypatch.setattr(studio, "load_classifier", FakeClassifier)
    app = studio.create_app(
        root=root, state_dir=tmp_path / "state", scripts={"tag": FAKE, "train": FAKE}
    )
    with TestClient(app) as test_client:
        yield test_client


def make_model(root: Path, name: str, temperature: float = 1.2) -> Path:
    folder = root / name
    folder.mkdir()
    (folder / "config.json").write_text(
        json.dumps({"max_len": 384, "temperature": temperature}), encoding="utf-8"
    )
    (folder / "head.pt").write_bytes(b"")
    return folder


# ---------- config ----------


def test_create_app_reads_root_and_state_from_the_environment(tmp_path, monkeypatch):
    monkeypatch.setenv("FALCO_STUDIO_ROOT", str(tmp_path))
    monkeypatch.setenv("FALCO_STUDIO_STATE", "custom_state")

    app = studio.create_app()

    assert app.state.root == tmp_path.resolve()
    assert app.state.jobs.jobs_dir == tmp_path.resolve() / "custom_state" / "jobs"


def test_create_app_resolves_the_database_inside_the_root(tmp_path, monkeypatch):
    monkeypatch.delenv("FALCO_DB", raising=False)
    default = studio.create_app(root=tmp_path, state_dir=tmp_path / "state")
    monkeypatch.setenv("FALCO_DB", "data/studio.db")
    custom = studio.create_app(root=tmp_path, state_dir=tmp_path / "state")

    assert default.state.db_path == tmp_path.resolve() / "falco.db"
    assert custom.state.db_path == tmp_path.resolve() / "data" / "studio.db"
    assert custom.state.jobs.db_path == custom.state.db_path


def test_create_app_serves_the_web_dist_from_the_environment(tmp_path, monkeypatch):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<p>falco ui</p>", encoding="utf-8")
    monkeypatch.setenv("FALCO_STUDIO_WEB_DIST", str(dist))

    app = studio.create_app(root=tmp_path / "root", state_dir=tmp_path / "state")

    with TestClient(app) as test_client:
        response = test_client.get("/")
    assert response.status_code == 200
    assert "falco ui" in response.text


def test_relative_web_dist_from_the_environment_resolves_from_the_root(tmp_path, monkeypatch):
    root = tmp_path / "root"
    (root / "ui").mkdir(parents=True)
    (root / "ui" / "index.html").write_text("<p>relative ui</p>", encoding="utf-8")
    monkeypatch.setenv("FALCO_STUDIO_WEB_DIST", "ui")

    app = studio.create_app(root=root, state_dir=tmp_path / "state")

    with TestClient(app) as test_client:
        response = test_client.get("/")
    assert response.status_code == 200
    assert "relative ui" in response.text


def test_cors_allows_only_the_vite_dev_server(client):
    allowed = client.options(
        "/api/meta",
        headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"},
    )
    denied = client.options(
        "/api/meta",
        headers={"Origin": "http://evil.example", "Access-Control-Request-Method": "GET"},
    )

    assert allowed.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert "access-control-allow-origin" not in denied.headers


# ---------- meta ----------


def test_meta_lists_providers_efforts_types_and_defaults(client):
    meta = client.get("/api/meta").json()

    assert "anthropic" in meta["providers"]
    assert meta["default_models"]["anthropic"]
    assert "low" in meta["efforts"]
    assert meta["question_types"] == ["noul", "choice", "score"]
    assert meta["defaults"]["train"]["max_len"] == 384
    assert meta["defaults"]["tag"]["questions"] == "default"
    assert meta["defaults"]["tag"]["dataset"] == "default"
    assert meta["defaults"]["train"]["dataset"] == "default"


# ---------- questions ----------


def test_get_questions_reads_the_set(client):
    response = client.get("/api/questions", params={"set": "default"})

    assert response.status_code == 200
    assert response.json() == {"set": "default", "questions": {"angry": NOUL}}


def test_get_questions_uses_the_default_set(client):
    assert client.get("/api/questions").json()["set"] == "default"


def test_get_questions_missing_set_is_404(client):
    assert client.get("/api/questions", params={"set": "nope"}).status_code == 404


def test_put_questions_saves_the_set_in_order(client, root):
    questions = {"área": CHOICE, "angry": NOUL}

    response = client.put("/api/questions", params={"set": "q2"}, json={"questions": questions})

    assert response.status_code == 200
    assert response.json() == {"set": "q2", "questions": questions}
    assert list(client.get("/api/questions", params={"set": "q2"}).json()["questions"]) == [
        "área",
        "angry",
    ]
    with open_db(root) as conn:
        assert repo.load_question_set(conn, "default", "q2") == questions


def test_put_questions_reports_every_invalid_question(client, root):
    questions = {"ok": NOUL, "bad": {"type": "yesno", "instructions": "x"}, "empty": {}}

    response = client.put(
        "/api/questions", params={"set": "default"}, json={"questions": questions}
    )

    assert response.status_code == 400
    detail = response.json()["detail"]
    assert set(detail) == {"bad", "empty"}
    assert "yesno" in detail["bad"]
    with open_db(root) as conn:
        assert repo.load_question_set(conn, "default", "default") == {"angry": NOUL}


@pytest.mark.parametrize("name", ["../escape", "questions.json", "a b", "..\\escape"])
def test_question_set_names_must_be_safe(client, name):
    assert client.get("/api/questions", params={"set": name}).status_code == 400
    response = client.put("/api/questions", params={"set": name}, json={"questions": {}})
    assert response.status_code == 400


# ---------- data ----------


def row(state, question="angry", target=(0.7, 0.3)):
    return {
        "state": state,
        "question": question,
        "type": "noul",
        "instructions": "x",
        "options": ["sí", "no"],
        "target": list(target),
    }


def test_data_summary_counts_rows_states_and_questions(client, root):
    with open_db(root) as conn:
        repo.add_samples(conn, "default", "default", [row("a"), row("a", "urgent"), row("b")])
        repo.add_samples(conn, "default", "other", [row("z")])

    summary = client.get("/api/data", params={"dataset": "default"}).json()

    assert summary == {
        "dataset": "default",
        "exists": True,
        "rows": 3,
        "usable": 3,
        "states": 2,
        "questions": {"angry": 2, "urgent": 1},
        "sample": [row("a"), row("a", "urgent"), row("b")],
    }


def test_data_summary_of_a_missing_dataset_is_all_zeros(client):
    summary = client.get("/api/data").json()

    assert summary == {
        "dataset": "default",
        "exists": False,
        "rows": 0,
        "usable": 0,
        "states": 0,
        "questions": {},
        "sample": [],
    }


def test_data_names_must_be_safe(client):
    assert client.get("/api/data", params={"dataset": "../data.jsonl"}).status_code == 400


def test_datasets_lists_every_name_per_kind(client, root):
    with open_db(root) as conn:
        repo.add_samples(conn, "default", "labelled", [row("a")])
        repo.add_states(conn, "default", "pool", ["a"])

    assert client.get("/api/datasets").json() == {
        "questions": ["default"],
        "data": ["labelled"],
        "states": ["pool"],
        "cases": [],
    }


# ---------- models and decide ----------


def test_models_lists_trained_folders(client, root):
    make_model(root, "model_a")
    make_model(root, "custom")
    (root / "model_partial").mkdir()
    (root / "notes").mkdir()

    models = {m["folder"]: m for m in client.get("/api/models").json()}

    assert set(models) == {"model_a", "custom", "model_partial"}
    assert models["model_a"]["config"] == {"max_len": 384, "temperature": 1.2}
    assert models["model_a"]["complete"] is True
    assert models["model_partial"]["complete"] is False
    assert models["model_a"]["active"] is False
    assert models["model_a"]["mtime"] > 0


def test_decide_without_a_loaded_model_is_409(client):
    response = client.post("/api/decide", json={"state": "hi", "questions": {"angry": NOUL}})

    assert response.status_code == 409
    assert client.get("/api/models/active").json() == {"active": None}


def test_load_model_then_decide(client, root):
    make_model(root, "model_a")

    loaded = client.post("/api/models/load", json={"folder": "model_a"})
    response = client.post("/api/decide", json={"state": "hi", "questions": {"angry": NOUL}})

    assert loaded.status_code == 200
    assert loaded.json() == {
        "folder": "model_a",
        "device": "cpu",
        "max_len": 384,
        "temperature": 1.5,
    }
    assert client.get("/api/models/active").json()["active"]["folder"] == "model_a"
    assert response.status_code == 200
    assert response.json() == {"angry": {"type": "noul", "noul": 0.75}}
    listed = {m["folder"]: m for m in client.get("/api/models").json()}
    assert listed["model_a"]["active"] is True


def test_loading_a_second_model_replaces_the_first(client, root):
    make_model(root, "model_a")
    make_model(root, "model_b")

    client.post("/api/models/load", json={"folder": "model_a"})
    client.post("/api/models/load", json={"folder": "model_b"})

    assert client.app.state.classifiers["default"].folder.endswith("model_b")


@pytest.mark.parametrize("folder", ["../outside", "missing_model"])
def test_load_model_rejects_bad_folders(client, folder):
    assert client.post("/api/models/load", json={"folder": folder}).status_code == 400


def test_load_model_reports_loader_errors_as_400(client, root, monkeypatch):
    make_model(root, "model_a")

    def broken(folder):
        raise OSError("no weights")

    monkeypatch.setattr(studio, "load_classifier", broken)

    response = client.post("/api/models/load", json={"folder": "model_a"})
    assert response.status_code == 400
    assert "no weights" in response.json()["detail"]


@pytest.fixture
def loaded(client, root):
    make_model(root, "model_a")
    client.post("/api/models/load", json={"folder": "model_a"})
    return client


def test_decide_rejects_invalid_questions(loaded):
    response = loaded.post(
        "/api/decide", json={"state": "hi", "questions": {"bad": {"type": "yesno"}}}
    )

    assert response.status_code == 400
    assert "yesno" in response.json()["detail"]


def test_decide_applies_the_api_limits(loaded, monkeypatch):
    monkeypatch.setattr(studio, "MAX_QUESTIONS", 1)
    monkeypatch.setattr(studio, "MAX_STATE_CHARS", 5)
    monkeypatch.setattr(studio, "MAX_OPTIONS", 1)

    too_many = loaded.post("/api/decide", json={"state": "hi", "questions": {"a": NOUL, "b": NOUL}})
    too_long = loaded.post("/api/decide", json={"state": "x" * 6, "questions": {"a": NOUL}})
    too_wide = loaded.post("/api/decide", json={"state": "hi", "questions": {"a": CHOICE}})

    assert "too many questions" in too_many.json()["detail"]
    assert "state is too long" in too_long.json()["detail"]
    assert "too many options" in too_wide.json()["detail"]
    assert {too_many.status_code, too_long.status_code, too_wide.status_code} == {400}
    assert loaded.app.state.classifiers["default"].calls == 0


# ---------- cases and evaluate ----------


def test_cases_crud(client, root):
    assert client.get("/api/cases").json() == []

    created = client.put("/api/cases/refund_1", json={"id": "R1", "state": "give me my money"})
    listed = client.get("/api/cases").json()
    deleted = client.delete("/api/cases/refund_1")

    assert created.status_code == 200
    assert listed == [{"name": "refund_1", "id": "R1", "state": "give me my money"}]
    assert deleted.status_code == 200
    with open_db(root) as conn:
        assert repo.list_cases(conn, "default", "default") == []
    assert client.delete("/api/cases/refund_1").status_code == 404


def test_cases_accept_json_states_and_a_custom_set(client):
    response = client.put(
        "/api/cases/c1", params={"set": "my_cases"}, json={"state": {"msg": "hi"}}
    )

    assert response.status_code == 200
    assert client.get("/api/cases", params={"set": "my_cases"}).json() == [
        {"name": "c1", "id": None, "state": {"msg": "hi"}}
    ]
    assert client.get("/api/cases").json() == []


@pytest.mark.parametrize("name", ["bad.name", "spaces here", "..", "a%2F..%2Fb"])
def test_case_names_must_be_safe(client, name):
    assert client.put(f"/api/cases/{name}", json={"state": "x"}).status_code in {400, 404, 405}


def test_case_set_names_must_be_safe(client):
    assert client.get("/api/cases", params={"set": "../x"}).status_code == 400
    assert (
        client.put("/api/cases/c1", params={"set": "a/b"}, json={"state": "x"}).status_code == 400
    )


def test_case_without_state_is_rejected(client):
    assert client.put("/api/cases/c1", json={"id": "x"}).status_code == 422


def test_evaluate_runs_every_case_through_the_active_model(loaded, monkeypatch):
    loaded.put("/api/cases/b", json={"state": "second"})
    loaded.put("/api/cases/a", json={"id": "A", "state": "first"})
    loaded.put("/api/cases/huge", json={"state": "x" * 50})
    monkeypatch.setattr(studio, "MAX_STATE_CHARS", 20)

    response = loaded.post(
        "/api/evaluate", json={"cases_set": "default", "question_set": "default"}
    )

    assert response.status_code == 200
    results = response.json()
    assert [r["name"] for r in results] == ["a", "b", "huge"]
    assert results[0] == {
        "name": "a",
        "id": "A",
        "state": "first",
        "result": {"angry": {"type": "noul", "noul": 0.75}},
        "error": None,
    }
    assert results[2]["result"] is None
    assert "too long" in results[2]["error"]


def test_evaluate_runs_only_the_named_cases(loaded):
    loaded.put("/api/cases/a", json={"state": "first"})
    loaded.put("/api/cases/b", json={"state": "second"})

    response = loaded.post("/api/evaluate", json={"case_names": ["b"]})

    assert response.status_code == 200
    assert [r["name"] for r in response.json()] == ["b"]


def test_evaluate_with_an_unknown_case_name_is_404(loaded):
    loaded.put("/api/cases/a", json={"state": "first"})

    response = loaded.post("/api/evaluate", json={"case_names": ["a", "ghost"]})

    assert response.status_code == 404
    assert "ghost" in response.json()["detail"]


def test_evaluate_with_an_unknown_question_set_is_400(loaded):
    response = loaded.post("/api/evaluate", json={"cases_set": "default", "question_set": "nope"})

    assert response.status_code == 400
    assert "nope" in response.json()["detail"]


def test_evaluate_without_a_model_is_409(client):
    response = client.post("/api/evaluate", json={})
    assert response.status_code == 409


def test_studio_errors_are_logged_with_their_detail(client, caplog):
    caplog.set_level(logging.INFO, logger=LOGGER_NAME)

    assert client.post("/api/evaluate", json={}).status_code == 409

    [record] = [r for r in caplog.records if r.name == LOGGER_NAME]
    message = record.getMessage()
    assert "POST /api/evaluate -> 409" in message
    assert "no model loaded" in message


# ---------- jobs ----------


def wait_done(client, job_id):
    assert client.app.state.jobs.wait_finished(job_id, timeout=30)


def test_start_list_get_a_job(client):
    response = client.post("/api/jobs", json={"kind": "train", "params": {"epochs": 1}})
    assert response.status_code == 200
    job_id = response.json()["id"]
    wait_done(client, job_id)

    listed = client.get("/api/jobs").json()
    job = client.get(f"/api/jobs/{job_id}", params={"lines": True}).json()

    assert listed[0]["id"] == job_id
    assert job["status"] == "succeeded"
    assert job["lines"][0] == "argv --epochs=1 --output=models/default/model_s1"
    assert [e["type"] for e in job["events"]][0] == "device"


def test_jobs_reject_bad_params_and_kinds(client):
    assert client.post("/api/jobs", json={"kind": "train", "params": {"x": 1}}).status_code == 400
    assert (
        client.post("/api/jobs", json={"kind": "train", "params": {"dataset": "../d"}}).status_code
        == 400
    )
    assert client.post("/api/jobs", json={"kind": "serve", "params": {}}).status_code == 400


def test_jobs_conflict_and_cancel(client):
    first = client.post("/api/jobs", json={"kind": "train", "params": {"base": "sleep"}}).json()

    conflict = client.post("/api/jobs", json={"kind": "train", "params": {}})
    cancelled = client.post(f"/api/jobs/{first['id']}/cancel")
    wait_done(client, first["id"])

    assert conflict.status_code == 409
    assert cancelled.status_code == 200
    assert client.get(f"/api/jobs/{first['id']}").json()["status"] == "cancelled"


def test_unknown_jobs_are_404(client):
    assert client.get("/api/jobs/nope").status_code == 404
    assert client.post("/api/jobs/nope/cancel").status_code == 404
    assert client.get("/api/jobs/nope/events").status_code == 404


def parse_sse(text: str) -> list[tuple[str, dict]]:
    events = []
    for block in text.strip().split("\n\n"):
        fields = dict(line.split(": ", 1) for line in block.splitlines() if ": " in line)
        events.append((fields["event"], json.loads(fields["data"])))
    return events


def test_events_stream_replays_a_finished_job(client):
    job_id = client.post("/api/jobs", json={"kind": "train", "params": {}}).json()["id"]
    wait_done(client, job_id)

    response = client.get(f"/api/jobs/{job_id}/events")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    events = parse_sse(response.text)
    assert events[0] == ("line", {"offset": 0, "text": "argv --output=models/default/model_s1"})
    kinds = [kind for kind, _ in events]
    assert kinds.count("event") == 6
    assert events[-1] == ("status", {"status": "succeeded", "returncode": 0})
    device = next(data for kind, data in events if kind == "event")
    assert device == {"type": "device", "device": "cpu", "train": 9, "validation": 1, "line": 1}


def test_events_stream_honours_the_offset(client):
    job_id = client.post("/api/jobs", json={"kind": "train", "params": {}}).json()["id"]
    wait_done(client, job_id)

    events = parse_sse(client.get(f"/api/jobs/{job_id}/events", params={"offset": 8}).text)

    assert events == [
        ("line", {"offset": 8, "text": "  generated 2/2"}),
        ("line", {"offset": 9, "text": "Done: 2 states labelled, 0 failed -> dataset default"}),
        ("line", {"offset": 10, "text": "Final model in model_test"}),
        ("event", {"type": "final", "path": "model_test", "line": 10}),
        ("status", {"status": "succeeded", "returncode": 0}),
    ]


# ---------- auto-loading the active model after a restart ----------


def activate_in_db(root: Path, name: str, path: str, project: str = "default") -> None:
    from falco.storage import projects

    with open_db(root) as conn:
        projects.register_model(conn, project, name, path)
        projects.activate_model(conn, project, name)


def test_the_active_model_loads_on_first_use_after_a_restart(client, root):
    make_model(root, "model_a")
    activate_in_db(root, "model_a", "model_a")

    response = client.post("/api/decide", json={"state": "hi", "questions": {"angry": NOUL}})

    assert response.status_code == 200
    assert client.get("/api/models/active").json()["active"]["folder"] == "model_a"
    listed = {m["folder"]: m for m in client.get("/api/models").json()}
    assert listed["model_a"]["active"] is True


def test_models_active_loads_the_active_model_by_itself(client, root):
    make_model(root, "model_a")
    activate_in_db(root, "model_a", "model_a")

    assert client.get("/api/models/active").json()["active"]["folder"] == "model_a"


def test_the_active_model_loads_only_once(client, root, monkeypatch):
    make_model(root, "model_a")
    activate_in_db(root, "model_a", "model_a")
    loads = []

    def counting(folder):
        loads.append(folder)
        return FakeClassifier(folder)

    monkeypatch.setattr(studio, "load_classifier", counting)
    for _ in range(3):
        client.post("/api/decide", json={"state": "hi", "questions": {"angry": NOUL}})
    client.get("/api/models/active")

    assert len(loads) == 1


def test_an_active_model_whose_folder_is_gone_stays_unloaded(client, root):
    activate_in_db(root, "model_gone", "model_gone")

    response = client.post("/api/decide", json={"state": "hi", "questions": {"angry": NOUL}})

    assert response.status_code == 409
    assert client.get("/api/models/active").json() == {"active": None}


def test_an_active_model_outside_the_project_folders_is_not_loaded(client, root, tmp_path):
    outside = tmp_path / "elsewhere"
    outside.mkdir()
    (outside / "config.json").write_text("{}", encoding="utf-8")
    (outside / "head.pt").write_bytes(b"")
    activate_in_db(root, "elsewhere", outside.as_posix())

    response = client.post("/api/decide", json={"state": "hi", "questions": {"angry": NOUL}})

    assert response.status_code == 409
