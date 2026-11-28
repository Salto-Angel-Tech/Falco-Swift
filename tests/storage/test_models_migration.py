"""The model-storage migration adds store/uri/version/meta to ``models`` and keeps old rows."""

import sqlite3

import pytest

from falco.storage import db as db_module
from falco.storage.db import SCHEMA_VERSION, connect

STORE_MIGRATION = next(
    number
    for number, script in enumerate(db_module._MIGRATIONS, start=1)
    if "ADD COLUMN store" in script
)


def make_database(path, version: int) -> None:
    conn = sqlite3.connect(path)
    conn.execute("PRAGMA foreign_keys = OFF")
    for script in db_module._MIGRATIONS[:version]:
        for statement in script.split(";"):
            if statement.strip():
                conn.execute(statement)
    conn.executescript(
        f"""
        PRAGMA user_version = {version};
        INSERT INTO models (project_id, name, path, base, active)
            VALUES ('default', 'm1', 'models/default/m1', 'bert', 1);
        """
    )
    conn.commit()
    conn.close()


def test_the_store_migration_comes_after_the_gateway_one():
    assert STORE_MIGRATION == 5 == SCHEMA_VERSION


@pytest.mark.parametrize("version", [3, 4])
def test_existing_models_become_local_and_keep_their_rows(tmp_path, version):
    path = tmp_path / "falco.db"
    make_database(path, version)

    with connect(path) as conn:
        row = conn.execute("SELECT * FROM models").fetchone()
        current = conn.execute("PRAGMA user_version").fetchone()[0]

    assert current == SCHEMA_VERSION
    assert (row["name"], row["path"], row["base"], row["active"]) == (
        "m1",
        "models/default/m1",
        "bert",
        1,
    )
    assert (row["store"], row["uri"], row["version"], row["meta"]) == ("local", None, None, None)
