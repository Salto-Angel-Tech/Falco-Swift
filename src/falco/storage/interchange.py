"""Import and export datasets in the legacy file formats.

SQLite is the source of truth; files only move data in and out (`falco db import|export`):

- questions: questions.json, {name: {type, instructions, options|levels}}
- data: data.jsonl, one {state, question, type, instructions, options, target} per line
- states: .txt (one state per line) or .jsonl (a "state" field per line)
- cases: a folder of <name>.json files, each {id?, state}
"""

import json
import sqlite3
from pathlib import Path

from falco.storage import repository as repo
from falco.storage.validation import usable_row


def _read_json(path: Path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def _write_json(path: Path, data) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def _write_lines(path: Path, lines: list[str]) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("".join(line + "\n" for line in lines), encoding="utf-8")


# ---------- questions ----------


def import_questions(conn: sqlite3.Connection, project: str, source: Path, name: str) -> int:
    """Replace question set `name` with the questions in a questions.json file."""
    questions = _read_json(source)
    if not isinstance(questions, dict):
        raise ValueError(f"{source}: questions must be a JSON object")
    repo.save_question_set(conn, project, name, questions)
    return len(questions)


def export_questions(conn: sqlite3.Connection, project: str, name: str, dest: Path) -> int:
    questions = repo.load_question_set(conn, project, name)
    if not questions:
        raise LookupError(f"unknown question set: {name}")
    _write_json(dest, questions)
    return len(questions)


# ---------- data ----------


def import_data(conn: sqlite3.Connection, project: str, source: Path, name: str) -> dict[str, int]:
    """Add the rows of a data.jsonl file to dataset `name`, counting what was left out."""
    rows, invalid = [], 0
    with open(source, encoding="utf-8", errors="replace") as f:
        for line in f:
            if not line.strip():
                continue
            try:
                row = json.loads(line)
            except json.JSONDecodeError:
                invalid += 1
                continue
            if not usable_row(row):
                invalid += 1
                continue
            rows.append(row)
    imported = repo.add_samples(conn, project, name, rows)
    return {"imported": imported, "duplicates": len(rows) - imported, "invalid": invalid}


def export_data(conn: sqlite3.Connection, project: str, name: str, dest: Path) -> int:
    if name not in repo.list_names(conn, project, "data"):
        raise LookupError(f"unknown dataset: {name}")
    lines = [json.dumps(row, ensure_ascii=False) for row in repo.iter_samples(conn, project, name)]
    _write_lines(dest, lines)
    return len(lines)


# ---------- states ----------


def read_state_file(source: Path) -> list:
    """States from a .jsonl file ("state" field) or any text file (one per line)."""
    source = Path(source)
    text = source.read_text(encoding="utf-8")
    lines = [line for line in text.splitlines() if line.strip()]
    if source.suffix.lower() == ".jsonl":
        return [json.loads(line)["state"] for line in lines]
    return lines


def import_states(conn: sqlite3.Connection, project: str, source: Path, name: str) -> int:
    return repo.add_states(conn, project, name, read_state_file(source), source="imported")


def export_states(conn: sqlite3.Connection, project: str, name: str, dest: Path) -> int:
    """Write a .jsonl file, or plain text with line breaks inside a state turned into spaces."""
    states = repo.load_states(conn, project, name)
    if not states:
        raise LookupError(f"unknown state pool: {name}")
    if Path(dest).suffix.lower() == ".jsonl":
        lines = [json.dumps({"state": s}, ensure_ascii=False) for s in states]
    else:
        lines = [" ".join(s.splitlines()) for s in states]
    _write_lines(dest, lines)
    return len(states)


# ---------- cases ----------


def import_cases(conn: sqlite3.Connection, project: str, source: Path, name: str) -> dict:
    """Add every <case>.json file of a folder to case set `name`; bad files are skipped."""
    source = Path(source)
    if not source.is_dir():
        raise ValueError(f"not a folder: {source}")
    repo.check_name(name)
    imported, skipped = 0, []
    for path in sorted(source.glob("*.json")):
        try:
            case = _read_json(path)
            if not isinstance(case, dict) or case.get("state") is None:
                raise ValueError("a case needs a 'state' field")
            case_id = case.get("id")
            repo.save_case(
                conn,
                project,
                name,
                path.stem,
                case["state"],
                None if case_id is None else str(case_id),
            )
        except (OSError, ValueError):
            skipped.append(path.name)
            continue
        imported += 1
    return {"imported": imported, "skipped": skipped}


def export_cases(conn: sqlite3.Connection, project: str, name: str, dest: Path) -> int:
    cases = repo.list_cases(conn, project, name)
    if not cases:
        raise LookupError(f"unknown case set: {name}")
    for case in cases:
        body = (
            {"state": case["state"]}
            if case["id"] is None
            else {"id": case["id"], "state": case["state"]}
        )
        _write_json(Path(dest) / f"{case['name']}.json", body)
    return len(cases)
