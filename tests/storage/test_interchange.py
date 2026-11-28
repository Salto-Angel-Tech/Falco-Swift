import json

import pytest

from falco.storage import interchange
from falco.storage import repository as repo
from falco.storage.db import connect

NOUL = {"type": "noul", "instructions": "the customer is angry"}
CHOICE = {"type": "choice", "instructions": "área", "options": ["billing", "tech"]}


def row(state="a", question="urgent", target=(0.9, 0.1)):
    return {
        "state": state,
        "question": question,
        "type": "noul",
        "instructions": "x",
        "options": ["sí", "no"],
        "target": list(target),
    }


@pytest.fixture
def conn(tmp_path):
    with connect(tmp_path / "falco.db") as conn:
        yield conn


# ---------- questions ----------


def test_questions_json_round_trips(conn, tmp_path):
    source = tmp_path / "questions.json"
    source.write_text(json.dumps({"área": CHOICE, "angry": NOUL}), encoding="utf-8")

    assert interchange.import_questions(conn, "default", source, "default") == 2
    dest = tmp_path / "out" / "questions.json"
    assert interchange.export_questions(conn, "default", "default", dest) == 2

    text = dest.read_text(encoding="utf-8")
    assert "área" in text and "\n  " in text
    assert json.loads(text) == {"área": CHOICE, "angry": NOUL}


def test_import_questions_rejects_non_objects(conn, tmp_path):
    source = tmp_path / "questions.json"
    source.write_text("[1, 2]", encoding="utf-8")

    with pytest.raises(ValueError):
        interchange.import_questions(conn, "default", source, "default")


def test_export_of_a_missing_question_set_fails(conn, tmp_path):
    with pytest.raises(LookupError):
        interchange.export_questions(conn, "default", "nope", tmp_path / "q.json")


# ---------- data ----------


def test_data_jsonl_round_trips_and_reports_invalid_lines(conn, tmp_path):
    lines = [
        json.dumps(row("a"), ensure_ascii=False),
        json.dumps(row("a", "refund"), ensure_ascii=False),
        json.dumps(row("a", target=(0.1, 0.9))),  # duplicate pair: the first label wins
        json.dumps(row("c", target=(0.9, 0.9))),  # does not sum to 1
        "{half written",
        "",
    ]
    source = tmp_path / "data.jsonl"
    source.write_text("\n".join(lines), encoding="utf-8")

    report = interchange.import_data(conn, "default", source, "default")

    assert report == {"imported": 2, "duplicates": 1, "invalid": 2}
    dest = tmp_path / "out.jsonl"
    assert interchange.export_data(conn, "default", "default", dest) == 2
    exported = dest.read_text(encoding="utf-8").splitlines()
    assert exported == [
        json.dumps(row("a"), ensure_ascii=False),
        json.dumps(row("a", "refund"), ensure_ascii=False),
    ]


# ---------- states ----------


def test_states_import_from_txt_and_jsonl(conn, tmp_path):
    txt = tmp_path / "states.txt"
    txt.write_text("  first \n\nsecond\nfirst\n", encoding="utf-8")
    jsonl = tmp_path / "states.jsonl"
    jsonl.write_text(
        json.dumps({"state": "third"}) + "\n" + json.dumps({"state": {"b": 1}}) + "\n",
        encoding="utf-8",
    )

    assert interchange.import_states(conn, "default", txt, "pool") == 2
    assert interchange.import_states(conn, "default", jsonl, "pool") == 2
    assert repo.load_states(conn, "default", "pool") == ["first", "second", "third", '{"b": 1}']


def test_states_export_to_txt_and_jsonl(conn, tmp_path):
    repo.add_states(conn, "default", "pool", ["one", "multi\nline"])

    assert interchange.export_states(conn, "default", "pool", tmp_path / "s.txt") == 2
    assert interchange.export_states(conn, "default", "pool", tmp_path / "s.jsonl") == 2

    assert (tmp_path / "s.txt").read_text(encoding="utf-8") == "one\nmulti line\n"
    jsonl = (tmp_path / "s.jsonl").read_text(encoding="utf-8").splitlines()
    assert [json.loads(line)["state"] for line in jsonl] == ["one", "multi\nline"]


# ---------- cases ----------


def test_cases_dir_round_trips(conn, tmp_path):
    source = tmp_path / "cases"
    source.mkdir()
    (source / "a.json").write_text(json.dumps({"id": "A", "state": "first"}), encoding="utf-8")
    (source / "b.json").write_text(json.dumps({"state": {"msg": "hi"}}), encoding="utf-8")
    (source / "broken.json").write_text("{nope", encoding="utf-8")
    (source / "stateless.json").write_text('{"id": "S"}', encoding="utf-8")
    (source / "bad name.json").write_text('{"state": "x"}', encoding="utf-8")

    report = interchange.import_cases(conn, "default", source, "default")

    assert report["imported"] == 2
    assert sorted(report["skipped"]) == ["bad name.json", "broken.json", "stateless.json"]
    dest = tmp_path / "out_cases"
    assert interchange.export_cases(conn, "default", "default", dest) == 2
    assert json.loads((dest / "a.json").read_text(encoding="utf-8")) == {
        "id": "A",
        "state": "first",
    }
    assert json.loads((dest / "b.json").read_text(encoding="utf-8")) == {"state": {"msg": "hi"}}


def test_import_cases_needs_a_folder(conn, tmp_path):
    with pytest.raises(ValueError):
        interchange.import_cases(conn, "default", tmp_path / "missing", "default")
