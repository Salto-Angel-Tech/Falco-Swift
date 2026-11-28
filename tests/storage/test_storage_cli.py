import json

import pytest

from falco import cli
from falco.storage import repository as repo
from falco.storage.cli import main
from falco.storage.db import connect

NOUL = {"type": "noul", "instructions": "the customer is angry"}


@pytest.fixture
def db(tmp_path):
    return tmp_path / "falco.db"


def test_import_then_export_questions(tmp_path, db, capsys):
    source = tmp_path / "questions.json"
    source.write_text(json.dumps({"angry": NOUL}), encoding="utf-8")
    dest = tmp_path / "out.json"

    main(["--db", str(db), "import", "questions", str(source), "--name", "qs"])
    main(["--db", str(db), "export", "questions", "--name", "qs", str(dest)])

    assert json.loads(dest.read_text(encoding="utf-8")) == {"angry": NOUL}
    out = capsys.readouterr().out
    assert "Imported 1 questions into questions set qs" in out
    assert "Exported 1 questions" in out


def test_import_uses_the_default_name(tmp_path, db):
    source = tmp_path / "states.txt"
    source.write_text("a\nb\n", encoding="utf-8")

    main(["--db", str(db), "import", "states", str(source)])

    with connect(db) as conn:
        assert repo.load_states(conn, "default", "default") == ["a", "b"]


def test_import_data_reports_duplicates_and_invalid_lines(tmp_path, db, capsys):
    source = tmp_path / "data.jsonl"
    good = {
        "state": "a",
        "question": "q",
        "type": "noul",
        "instructions": "x",
        "options": ["sí", "no"],
        "target": [0.5, 0.5],
    }
    source.write_text(json.dumps(good) + "\n" + json.dumps(good) + "\nnope\n", encoding="utf-8")

    main(["--db", str(db), "import", "data", str(source), "--name", "ds"])

    out = capsys.readouterr().out
    assert "Imported 1 rows into dataset ds (1 duplicates, 1 invalid)" in out


def test_ls_lists_every_name_per_kind(tmp_path, db, capsys):
    with connect(db) as conn:
        repo.save_question_set(conn, "default", "qs", {"angry": NOUL})
        repo.add_states(conn, "default", "pool", ["a"])

    main(["--db", str(db), "ls"])

    out = capsys.readouterr().out
    assert "questions: qs" in out
    assert "states: pool" in out
    assert "data: -" in out


def test_the_db_path_comes_from_the_environment(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("FALCO_DB", str(tmp_path / "env.db"))

    main(["ls"])

    assert (tmp_path / "env.db").is_file()


def test_export_of_a_missing_name_exits_with_an_error(tmp_path, db):
    with pytest.raises(SystemExit) as exit_info:
        main(["--db", str(db), "export", "data", "--name", "nope", str(tmp_path / "x.jsonl")])

    assert "nope" in str(exit_info.value.code)


def test_invalid_names_are_rejected(tmp_path, db):
    source = tmp_path / "states.txt"
    source.write_text("a\n", encoding="utf-8")

    with pytest.raises(SystemExit):
        main(["--db", str(db), "import", "states", str(source), "--name", "../x"])


def test_db_is_a_falco_command():
    assert "db" in cli.STAGES
    assert cli.STAGES["db"][0] == "falco.storage.cli"
