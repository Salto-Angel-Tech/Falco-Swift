from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

pytest.importorskip("torch")  # the API imports the model module

import falco.inference.api as api  # noqa: E402
from falco.questions.schema import validate_question  # noqa: E402

NOUL = {"type": "noul", "instructions": "the customer is angry"}
TOKEN = "s3cret"
AUTH = {"Authorization": f"Bearer {TOKEN}"}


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
def client(monkeypatch):
    """The legacy routes are only mounted with FALCO_GATEWAY_TOKEN set."""
    monkeypatch.setenv("FALCO_GATEWAY_TOKEN", TOKEN)
    monkeypatch.delenv("FALCO_SERVE_ALL_PROJECTS", raising=False)
    monkeypatch.setattr(api, "Classifier", FakeClassifier)
    with TestClient(api.create_app()) as test_client:
        yield test_client


def decide(client, state="my server is down", questions=None):
    questions = {"angry": NOUL} if questions is None else questions
    return client.post("/v1/decide", json={"state": state, "questions": questions}, headers=AUTH)


def test_health_reports_the_loaded_model_to_a_token_holder(client):
    response = client.get("/health", headers=AUTH)

    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "model": client.app.state.model_folder,
        "device": "cpu",
        "max_len": 384,
        "temperature": 1.5,
    }


def test_health_hides_model_details_from_anonymous_callers(client):
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_decide_needs_the_token(client):
    response = client.post("/v1/decide", json={"state": "x", "questions": {"angry": NOUL}})

    assert response.status_code == 401
    assert client.app.state.classifier.calls == 0


def test_decide_answers_with_the_right_token(client):
    response = client.post(
        "/v1/decide",
        json={"state": "my server is down", "questions": {"angry": NOUL}},
        headers={"Authorization": "Bearer s3cret"},
    )

    assert response.status_code == 200


def test_decide_returns_one_answer_per_question(client):
    response = decide(client)

    assert response.status_code == 200
    assert response.json() == {"angry": {"type": "noul", "noul": 0.75}}


def test_decide_rejects_an_invalid_question(client):
    response = decide(client, questions={"bad": {"type": "yesno", "instructions": "x"}})

    assert response.status_code == 400
    assert "yesno" in response.json()["detail"]


def test_decide_rejects_too_many_questions(client, monkeypatch):
    monkeypatch.setattr(api, "MAX_QUESTIONS", 2)

    response = decide(client, questions={f"q{i}": NOUL for i in range(3)})

    assert response.status_code == 400
    assert "too many questions" in response.json()["detail"]
    assert client.app.state.classifier.calls == 0


def test_decide_accepts_exactly_the_question_limit(client, monkeypatch):
    monkeypatch.setattr(api, "MAX_QUESTIONS", 2)

    assert decide(client, questions={f"q{i}": NOUL for i in range(2)}).status_code == 200


@pytest.mark.parametrize("field", ["options", "levels"])
def test_decide_rejects_too_many_options(client, monkeypatch, field):
    monkeypatch.setattr(api, "MAX_OPTIONS", 3)
    question_type = "choice" if field == "options" else "score"
    question = {"type": question_type, "instructions": "x", field: ["a", "b", "c", "d"]}

    response = decide(client, questions={"wide": question})

    assert response.status_code == 400
    assert "wide" in response.json()["detail"]
    assert "too many options" in response.json()["detail"]
    assert client.app.state.classifier.calls == 0


def test_decide_rejects_a_state_that_is_too_long(client, monkeypatch):
    monkeypatch.setattr(api, "MAX_STATE_CHARS", 10)

    response = decide(client, state="x" * 11)

    assert response.status_code == 400
    assert "state is too long" in response.json()["detail"]
    assert client.app.state.classifier.calls == 0


def test_decide_measures_json_states_after_serialization(client, monkeypatch):
    monkeypatch.setattr(api, "MAX_STATE_CHARS", 10)

    response = decide(client, state={"message": "short"})

    assert response.status_code == 400
    assert "state is too long" in response.json()["detail"]


def test_limits_default_values(monkeypatch):
    for name in ("FALCO_MAX_QUESTIONS", "FALCO_MAX_OPTIONS", "FALCO_MAX_STATE_CHARS"):
        monkeypatch.delenv(name, raising=False)

    assert api.env_limit("FALCO_MAX_QUESTIONS", 20) == 20


def test_limits_read_from_the_environment(monkeypatch):
    monkeypatch.setenv("FALCO_MAX_QUESTIONS", "5")

    assert api.env_limit("FALCO_MAX_QUESTIONS", 20) == 5


@pytest.mark.parametrize("value", ["0", "-3", "many"])
def test_limits_reject_invalid_environment_values(monkeypatch, value):
    monkeypatch.setenv("FALCO_MAX_QUESTIONS", value)

    with pytest.raises(ValueError, match="FALCO_MAX_QUESTIONS"):
        api.env_limit("FALCO_MAX_QUESTIONS", 20)


@pytest.mark.parametrize("error", [OSError("missing"), KeyError("max_len"), ValueError("max_len")])
def test_startup_explains_a_model_that_cannot_load(monkeypatch, error):
    def broken(folder):
        raise error

    monkeypatch.setattr(api, "Classifier", broken)
    monkeypatch.setenv("FALCO_GATEWAY_TOKEN", TOKEN)
    monkeypatch.delenv("FALCO_SERVE_ALL_PROJECTS", raising=False)

    with pytest.raises(RuntimeError, match="cannot load the model"):
        with TestClient(api.create_app()):
            pass


# ---------- which model is served ----------


def test_model_s1_wins_when_set(monkeypatch, tmp_path):
    monkeypatch.setenv("MODEL_S1", "some/folder")

    assert api.resolve_model_folder(tmp_path / "falco.db", "default") == "some/folder"


def test_without_model_s1_the_projects_active_model_is_served(monkeypatch, tmp_path):
    from falco.storage.db import connect
    from falco.storage.projects import activate_model, create_project, register_model

    monkeypatch.delenv("MODEL_S1", raising=False)
    db = tmp_path / "falco.db"
    with connect(db) as conn:
        create_project(conn, "acme")
        register_model(conn, "acme", "m1", "models/acme/m1")
        activate_model(conn, "acme", "m1")

    assert api.resolve_model_folder(db, "acme") == "models/acme/m1"
    assert api.resolve_model_folder(db, "default") == "model_s1"


def test_a_missing_database_is_never_created_just_to_pick_a_model(monkeypatch, tmp_path):
    monkeypatch.delenv("MODEL_S1", raising=False)

    assert api.resolve_model_folder(tmp_path / "missing.db", "default") == "model_s1"
    assert not (tmp_path / "missing.db").exists()


def test_an_s3_model_is_fetched_into_the_cache_before_loading(
    monkeypatch, tmp_path, fake_model, s3_env
):
    from falco.storage.model_store import model_store_from_env

    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("FALCO_GATEWAY_TOKEN", TOKEN)  # the default model serves /v1/decide
    store = model_store_from_env(tmp_path)
    ref = store.publish("default", "m1", fake_model(tmp_path / "work" / "m1"))
    monkeypatch.setenv("MODEL_S1", ref.uri)
    monkeypatch.setattr(api, "Classifier", FakeClassifier)

    with TestClient(api.create_app()) as client:
        classifier = client.app.state.classifier  # type: ignore[attr-defined]
        model = client.app.state.model_folder  # type: ignore[attr-defined]

    assert classifier.folder == str(tmp_path / "model-cache" / "default" / "m1" / ref.version)
    assert model == ref.uri


def test_the_active_s3_model_is_served_by_its_uri(monkeypatch, tmp_path):
    from falco.storage.db import connect
    from falco.storage.projects import activate_model, register_model

    monkeypatch.delenv("MODEL_S1", raising=False)
    db = tmp_path / "falco.db"
    uri = "s3://falco-models/default/m1/v1"
    with connect(db) as conn:
        register_model(conn, "default", "m1", "", store="s3", uri=uri, version="v1")
        activate_model(conn, "default", "m1")

    assert api.resolve_model_folder(db, "default") == uri
