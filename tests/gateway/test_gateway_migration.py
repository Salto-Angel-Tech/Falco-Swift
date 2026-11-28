"""Schema v4 only adds the gateway tables: an existing v3 database keeps all its rows."""

import sqlite3

from falco.storage import db as db_module
from falco.storage.db import SCHEMA_VERSION, connect


def make_v3_database(path) -> None:
    conn = sqlite3.connect(path)
    conn.execute("PRAGMA foreign_keys = OFF")
    for script in db_module._MIGRATIONS[:3]:
        for statement in script.split(";"):
            if statement.strip():
                conn.execute(statement)
    conn.executescript(
        """
        PRAGMA user_version = 3;
        INSERT INTO models (project_id, name, path, active) VALUES ('default', 'm1', 'p/m1', 1);
        INSERT INTO adk_graphs (id, project_id, name, spec_json, created_at, updated_at)
            VALUES ('g1', 'default', 'main', '{}', 'now', 'now');
        """
    )
    conn.commit()
    conn.close()


def columns(conn, table: str) -> list[str]:
    return [row["name"] for row in conn.execute(f"PRAGMA table_info({table})")]


def test_v4_upgrades_a_v3_database_without_touching_its_rows(tmp_path):
    path = tmp_path / "falco.db"
    make_v3_database(path)
    with connect(path) as conn:
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        model = conn.execute("SELECT name, path, active FROM models").fetchone()
        graphs = conn.execute("SELECT COUNT(*) FROM adk_graphs").fetchone()[0]
        tables = {r["name"] for r in conn.execute("SELECT name FROM sqlite_master")}

    assert version == SCHEMA_VERSION >= 4
    assert tuple(model) == ("m1", "p/m1", 1)
    assert graphs == 1
    assert {"gateway_endpoints", "gateway_tokens", "gateway_requests"} <= tables


def test_v4_creates_only_new_tables_and_indexes():
    script = db_module._MIGRATIONS[3].upper()

    assert "ALTER" not in script
    assert "DROP" not in script
    assert " MODELS " not in script.replace("(", " ").replace(")", " ")


def test_gateway_tables_never_store_a_raw_token_or_a_model_path(tmp_path):
    with connect(tmp_path / "falco.db") as conn:
        tokens = columns(conn, "gateway_tokens")
        endpoints = columns(conn, "gateway_endpoints")

    assert "hash" in tokens and "prefix" in tokens
    assert not {"token", "secret", "raw"} & set(tokens)
    assert not {"path", "folder"} & set(endpoints)


def test_deleting_a_project_cascades_to_its_gateway_rows(tmp_path):
    from falco.storage.projects import create_project, delete_project

    path = tmp_path / "falco.db"
    with connect(path) as conn:
        create_project(conn, "acme")
        conn.execute(
            "INSERT INTO gateway_endpoints (id, project_id, slug, kind, target_id, mode,"
            " created_at, updated_at) VALUES ('e1', 'acme', 's', 'graph', 'g', 'route', 'n', 'n')"
        )
        delete_project(conn, "acme")
        left = conn.execute("SELECT COUNT(*) FROM gateway_endpoints").fetchone()[0]

    assert left == 0
