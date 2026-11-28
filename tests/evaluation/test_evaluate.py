import pytest

from falco.evaluation import evaluate
from falco.storage import repository as repo
from falco.storage.db import connect

NOUL = {"type": "noul", "instructions": "the customer is angry"}


class FakeClassifier:
    def __init__(self, folder):
        self.folder = folder

    def prediction(self, state, questions):
        return {name: {"type": "noul", "noul": 0.75} for name in questions}


@pytest.fixture
def db(tmp_path, monkeypatch):
    monkeypatch.setattr(evaluate, "load_classifier", FakeClassifier)
    path = tmp_path / "falco.db"
    with connect(path) as conn:
        repo.save_question_set(conn, "default", "qs", {"angry": NOUL})
        repo.save_case(conn, "default", "cs", "b", "second")
        repo.save_case(conn, "default", "cs", "a", {"msg": "first"}, case_id="A")
    return path


def test_evaluate_prints_every_case_of_the_set(db, capsys):
    evaluate.main(["--db", str(db), "--model", "m", "--questions", "qs", "--cases", "cs"])

    out = capsys.readouterr().out
    assert out.index("== a (A)") < out.index("== b (?)")
    assert "   - angry: yes (p=0.75)" in out


def test_evaluate_fails_on_an_unknown_question_set(db):
    with pytest.raises(SystemExit, match="question set"):
        evaluate.main(["--db", str(db), "--questions", "nope", "--cases", "cs"])


def test_evaluate_fails_on_an_empty_case_set(db):
    with pytest.raises(SystemExit, match="case set"):
        evaluate.main(["--db", str(db), "--questions", "qs", "--cases", "nope"])


def test_evaluate_uses_the_projects_active_model_by_default(db, capsys, monkeypatch):
    from falco.storage.projects import activate_model, register_model

    loaded = []
    monkeypatch.setattr(
        evaluate, "load_classifier", lambda f: loaded.append(f) or FakeClassifier(f)
    )
    with connect(db) as conn:
        register_model(conn, "default", "m1", "models/default/m1")
        activate_model(conn, "default", "m1")

    evaluate.main(["--db", str(db), "--questions", "qs", "--cases", "cs"])

    assert loaded == ["models/default/m1"]


def test_evaluate_without_an_active_model_explains_what_to_do(db):
    with pytest.raises(SystemExit, match="falco train"):
        evaluate.main(["--db", str(db), "--questions", "qs", "--cases", "cs"])


def test_evaluate_fetches_an_s3_model_into_the_cache_first(
    db, capsys, monkeypatch, tmp_path, fake_model, s3_env
):
    from falco.storage.model_store import model_store_from_env
    from falco.storage.projects import activate_model, register_model

    monkeypatch.chdir(tmp_path)
    store = model_store_from_env(tmp_path)
    ref = store.publish("default", "m1", fake_model(tmp_path / "work" / "m1"))
    with connect(db) as conn:
        register_model(conn, "default", "m1", ref.uri, store="s3", uri=ref.uri, version=ref.version)
        activate_model(conn, "default", "m1")
    loaded = []
    monkeypatch.setattr(
        evaluate, "load_classifier", lambda f: loaded.append(f) or FakeClassifier(f)
    )

    evaluate.main(["--db", str(db), "--questions", "qs", "--cases", "cs"])

    assert loaded == [str(tmp_path / "model-cache" / "default" / "m1" / ref.version)]
