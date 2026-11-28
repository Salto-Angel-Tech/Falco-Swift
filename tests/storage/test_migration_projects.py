"""Schema v3: every row belongs to a project and nothing is lost upgrading from v2."""

# ruff: noqa: E501  (the v2 fixture is literal SQL)

import sqlite3

import pytest

from falco.storage import db as db_module
from falco.storage.db import SCHEMA_VERSION, connect

NOW = "2026-01-01T00:00:00Z"


def make_v2_database(path) -> None:
    """A database exactly as schema v2 left it, with one row in every table."""
    conn = sqlite3.connect(path)
    for script in db_module._MIGRATIONS[:2]:
        for statement in script.split(";"):
            if statement.strip():
                conn.execute(statement)
    conn.executescript(
        f"""
        PRAGMA user_version = 2;
        INSERT INTO questions (question_set, name, type, instructions, options_json, position)
            VALUES ('default', 'urgent', 'noul', 'needs an answer today', NULL, 0);
        INSERT INTO samples (dataset, state, question, type, instructions, options_json, target_json)
            VALUES ('default', 'server down', 'urgent', 'noul', 'x', '["sí","no"]', '[0.9,0.1]');
        INSERT INTO states (pool, state, source) VALUES ('generated', 'server down', 'generated');
        INSERT INTO cases (case_set, name, case_id, state_json) VALUES ('default', 'c1', NULL, '"hi"');
        INSERT INTO adk_agents (id, name, description, provider, model, created_at, updated_at)
            VALUES ('a1', 'billing', 'billing questions', 'openai', 'gpt-5', '{NOW}', '{NOW}');
        INSERT INTO adk_agent_secrets (agent_id, ciphertext, updated_at) VALUES ('a1', x'00', '{NOW}');
        INSERT INTO adk_documents (id, agent_id, name, chars, embedder, created_at)
            VALUES ('d1', 'a1', 'faq', 10, 'local:hash', '{NOW}');
        INSERT INTO adk_chunks (id, agent_id, document_id, position, text, embedding, dim)
            VALUES ('k1', 'a1', 'd1', 0, 'refunds take 5 days', x'00000000', 1);
        INSERT INTO adk_graphs (id, name, spec_json, created_at, updated_at)
            VALUES ('g1', 'main', '{{"nodes": [], "edges": []}}', '{NOW}', '{NOW}');
        """
    )
    conn.commit()
    conn.close()


@pytest.fixture
def upgraded(tmp_path):
    path = tmp_path / "falco.db"
    make_v2_database(path)
    with connect(path) as conn:
        yield conn


TABLES = ("questions", "samples", "states", "cases", "adk_agents", "adk_graphs")


def test_upgrade_reaches_the_current_version(upgraded):
    assert upgraded.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION


def test_existing_rows_move_to_the_default_project(upgraded):
    for table in TABLES:
        projects = {row[0] for row in upgraded.execute(f"SELECT project_id FROM {table}")}
        assert projects == {"default"}, table


def test_upgrade_keeps_every_row_including_agent_children(upgraded):
    tables = (*TABLES, "adk_agent_secrets", "adk_documents", "adk_chunks")
    for table in tables:
        assert upgraded.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == 1, table


def test_upgrade_leaves_foreign_keys_consistent_and_enabled(upgraded):
    assert upgraded.execute("PRAGMA foreign_key_check").fetchall() == []
    assert upgraded.execute("PRAGMA foreign_keys").fetchone()[0] == 1


def test_the_default_project_exists(upgraded):
    row = upgraded.execute("SELECT id, name FROM projects").fetchone()
    assert (row["id"], row["name"]) == ("default", "Default")


def test_a_fresh_database_also_has_the_default_project(tmp_path):
    with connect(tmp_path / "fresh.db") as conn:
        assert [r[0] for r in conn.execute("SELECT id FROM projects")] == ["default"]


def test_names_are_unique_per_project_not_globally(upgraded):
    upgraded.execute("INSERT INTO projects (id, name) VALUES ('acme', 'Acme')")
    upgraded.execute(
        "INSERT INTO adk_agents (id, project_id, name, description, provider, model,"
        " created_at, updated_at) VALUES ('a2', 'acme', 'billing', 'd', 'openai', 'm', ?, ?)",
        (NOW, NOW),
    )

    with pytest.raises(sqlite3.IntegrityError):
        upgraded.execute(
            "INSERT INTO adk_agents (id, project_id, name, description, provider, model,"
            " created_at, updated_at) VALUES ('a3', 'acme', 'billing', 'd', 'openai', 'm', ?, ?)",
            (NOW, NOW),
        )


def test_rows_cannot_point_at_a_missing_project(upgraded):
    with pytest.raises(sqlite3.IntegrityError):
        upgraded.execute(
            "INSERT INTO cases (project_id, case_set, name, state_json)"
            " VALUES ('ghost', 'default', 'c2', '1')"
        )


def test_deleting_a_project_cascades_to_all_its_rows(upgraded):
    upgraded.execute("DELETE FROM projects WHERE id = 'default'")

    for table in (*TABLES, "adk_agent_secrets", "adk_documents", "adk_chunks"):
        assert upgraded.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == 0, table


def test_only_one_active_model_per_project(upgraded):
    upgraded.execute(
        "INSERT INTO models (project_id, name, path, active) VALUES ('default', 'm1', 'p1', 1)"
    )

    with pytest.raises(sqlite3.IntegrityError):
        upgraded.execute(
            "INSERT INTO models (project_id, name, path, active) VALUES ('default', 'm2', 'p2', 1)"
        )
