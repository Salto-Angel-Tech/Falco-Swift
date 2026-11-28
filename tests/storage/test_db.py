import sqlite3
import subprocess
import sys

from falco.storage.db import DEFAULT_DB, SCHEMA_VERSION, connect, resolve_db_path


def test_connect_creates_every_table_and_sets_the_schema_version(tmp_path):
    with connect(tmp_path / "falco.db") as conn:
        tables = {
            row["name"]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
        }
        version = conn.execute("PRAGMA user_version").fetchone()[0]

    assert {"projects", "questions", "samples", "states", "cases", "models"} <= tables
    assert version == SCHEMA_VERSION


def test_connect_is_idempotent_and_keeps_the_data(tmp_path):
    path = tmp_path / "falco.db"
    with connect(path) as conn:
        conn.execute(
            "INSERT INTO states (project_id, pool, state, source)"
            " VALUES ('default', 'p', 'a', 'imported')"
        )
        conn.commit()

    with connect(path) as conn:
        count = conn.execute("SELECT COUNT(*) FROM states").fetchone()[0]

    assert count == 1


def test_connect_enables_foreign_keys_wal_and_row_access_by_name(tmp_path):
    with connect(tmp_path / "falco.db") as conn:
        assert conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1
        assert conn.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
        assert conn.execute("PRAGMA busy_timeout").fetchone()[0] == 5000
        assert isinstance(conn.execute("SELECT 1 AS one").fetchone(), sqlite3.Row)


def test_connect_creates_missing_parent_folders(tmp_path):
    with connect(tmp_path / "nested" / "dir" / "falco.db") as conn:
        conn.execute("SELECT 1")

    assert (tmp_path / "nested" / "dir" / "falco.db").is_file()


def test_storage_does_not_import_torch():
    # The studio imports storage and must stay torch-free.
    code = (
        "import sys, falco.storage.db, falco.storage.repository, falco.storage.interchange, "
        "falco.storage.cli, falco.storage.validation; "
        "sys.exit(1 if 'torch' in sys.modules else 0)"
    )

    assert subprocess.run([sys.executable, "-c", code], check=False).returncode == 0


def test_resolve_db_path_prefers_the_flag_then_the_environment(tmp_path, monkeypatch):
    monkeypatch.delenv("FALCO_DB", raising=False)
    assert resolve_db_path(None, base=tmp_path) == tmp_path / DEFAULT_DB

    monkeypatch.setenv("FALCO_DB", "from_env.db")
    assert resolve_db_path(None, base=tmp_path) == tmp_path / "from_env.db"

    assert resolve_db_path("flag.db", base=tmp_path) == tmp_path / "flag.db"
    absolute = tmp_path / "abs" / "x.db"
    assert resolve_db_path(str(absolute), base=tmp_path / "other") == absolute
