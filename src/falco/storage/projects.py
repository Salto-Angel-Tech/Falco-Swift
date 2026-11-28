"""Projects (tenants): every row in the database belongs to exactly one project.

Nothing is shared between projects: question sets, datasets, states, cases, agents, graphs
and models all carry a project_id, and deleting a project cascades to all of them. Trained
model weights are the only thing outside the database; their rows live in the ``models``
table and their files under ``models/<project_id>/<name>/`` or in an S3 bucket (see
falco.storage.model_store).

The project in use comes from --project, then FALCO_PROJECT, then "default".
"""

import json
import os
import re
import sqlite3
import unicodedata
from pathlib import Path
from typing import TYPE_CHECKING, Any

from falco.storage.db import transaction

if TYPE_CHECKING:
    from falco.storage.model_store import ModelRef

DEFAULT_PROJECT = "default"
ENV_VAR = "FALCO_PROJECT"
ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]+$")
MODELS_DIR = "models"
SLUG_MAX_LEN = 40
SLUG_FALLBACK = "project"


class ProjectExists(ValueError):
    pass


class ProjectNotFound(KeyError):
    def __str__(self) -> str:  # KeyError quotes its message; keep it readable
        return str(self.args[0]) if self.args else ""


def check_project_id(project_id) -> str:
    if not isinstance(project_id, str) or not ID_PATTERN.match(project_id):
        raise ValueError(f"project ids may only use A-Z a-z 0-9 _ -, got {project_id!r}")
    return project_id


def resolve_project(flag: str | None = None) -> str:
    """The project in use: the flag, then FALCO_PROJECT, then "default"."""
    return check_project_id(flag or os.environ.get(ENV_VAR) or DEFAULT_PROJECT)


def model_dir(root: Path | str, project_id: str, name: str) -> Path:
    """Where a project's trained model weights live on disk."""
    return Path(root) / MODELS_DIR / check_project_id(project_id) / check_project_id(name)


# ---------- projects ----------


def _project(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "settings": json.loads(row["settings_json"]),
        "created_at": row["created_at"],
    }


def _settings_json(settings) -> str:
    if not isinstance(settings, dict):
        raise ValueError("project settings must be an object")
    return json.dumps(settings, ensure_ascii=False, sort_keys=True)


def get_project(conn: sqlite3.Connection, project_id: str) -> dict | None:
    row = conn.execute(
        "SELECT * FROM projects WHERE id = ?", (check_project_id(project_id),)
    ).fetchone()
    return _project(row) if row else None


def require_project(conn: sqlite3.Connection, project_id: str) -> dict:
    project = get_project(conn, project_id)
    if project is None:
        raise ProjectNotFound(
            f"unknown project: {project_id!r} (create it with `falco project new`)"
        )
    return project


def list_projects(conn: sqlite3.Connection) -> list[dict]:
    return [_project(row) for row in conn.execute("SELECT * FROM projects ORDER BY id")]


def slugify(name: str) -> str:
    """A project id from a display name: "Acme Corp" -> "acme-corp"."""
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_name.lower()).strip("-")
    slug = slug[:SLUG_MAX_LEN].rstrip("-")
    return slug or SLUG_FALLBACK


def unique_project_id(conn: sqlite3.Connection, name: str) -> str:
    """The name's slug, with -2, -3, ... appended until no project uses it."""
    base = slugify(name)
    candidate, counter = base, 1
    while get_project(conn, candidate) is not None:
        counter += 1
        candidate = f"{base}-{counter}"
    return candidate


def create_project(
    conn: sqlite3.Connection,
    project_id: str | None = None,
    name: str | None = None,
    settings=None,
) -> dict:
    """Create a project. Without an id, one is generated from the name."""
    if project_id is None:
        if not name or not name.strip():
            raise ValueError("a project needs an id or a name")
        project_id = unique_project_id(conn, name)
    check_project_id(project_id)
    settings_json = _settings_json({} if settings is None else settings)
    try:
        with transaction(conn):
            conn.execute(
                "INSERT INTO projects (id, name, settings_json) VALUES (?, ?, ?)",
                (project_id, name or project_id, settings_json),
            )
    except sqlite3.IntegrityError as error:
        raise ProjectExists(f"project {project_id!r} already exists") from error
    return require_project(conn, project_id)


def ensure_project(
    conn: sqlite3.Connection, project_id: str, name: str | None = None, settings=None
) -> dict:
    """The project, created first when missing. An existing project is left untouched."""
    return get_project(conn, project_id) or create_project(conn, project_id, name, settings)


def update_settings(conn: sqlite3.Connection, project_id: str, changes: dict) -> dict:
    """Merge changes into the project's settings."""
    project = require_project(conn, project_id)
    merged = {**project["settings"], **changes}
    with transaction(conn):
        conn.execute(
            "UPDATE projects SET settings_json = ? WHERE id = ?",
            (_settings_json(merged), project_id),
        )
    return require_project(conn, project_id)


def delete_project(conn: sqlite3.Connection, project_id: str) -> list[str]:
    """Delete the project and every row it owns. Returns its model paths to remove on disk."""
    require_project(conn, project_id)
    with transaction(conn):
        paths = [
            row[0]
            for row in conn.execute("SELECT path FROM models WHERE project_id = ?", (project_id,))
        ]
        conn.execute("DELETE FROM projects WHERE id = ?", (project_id,))
    return paths


# ---------- models ----------


def _meta(raw: str | None) -> dict | None:
    try:
        meta = json.loads(raw) if raw else None
    except ValueError:
        return None
    return meta if isinstance(meta, dict) else None


def _model(row: sqlite3.Row) -> dict:
    return {
        "name": row["name"],
        "path": row["path"],
        "base": row["base"],
        "active": bool(row["active"]),
        "created_at": row["created_at"],
        "store": row["store"],
        "uri": row["uri"],
        "version": row["version"],
        "meta": _meta(row["meta"]),
    }


def register_model(
    conn: sqlite3.Connection,
    project_id: str,
    name: str,
    path: str,
    base: str | None = None,
    *,
    store: str = "local",
    uri: str | None = None,
    version: str | None = None,
    meta: dict[str, Any] | None = None,
) -> None:
    """Record a trained model of the project; registering a name again updates it.

    ``store`` says where its weights live ('local' folder or 's3'); ``uri`` and ``version``
    locate an s3 version and ``meta`` caches its config, metrics and files for listings.
    """
    check_project_id(name)
    require_project(conn, project_id)
    meta_json = None if meta is None else json.dumps(meta, ensure_ascii=False, sort_keys=True)
    with transaction(conn):
        conn.execute(
            "INSERT INTO models (project_id, name, path, base, store, uri, version, meta)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
            " ON CONFLICT (project_id, name) DO UPDATE SET path = excluded.path,"
            " base = excluded.base, store = excluded.store, uri = excluded.uri,"
            " version = excluded.version, meta = excluded.meta",
            (project_id, name, str(path), base, store, uri, version, meta_json),
        )


def get_model(conn: sqlite3.Connection, project_id: str, name: str) -> dict | None:
    row = conn.execute(
        "SELECT * FROM models WHERE project_id = ? AND name = ?",
        (check_project_id(project_id), name),
    ).fetchone()
    return _model(row) if row else None


def delete_model(conn: sqlite3.Connection, project_id: str, name: str) -> bool:
    """Forget a model of the project; False when it was not registered."""
    with transaction(conn):
        cursor = conn.execute(
            "DELETE FROM models WHERE project_id = ? AND name = ?",
            (check_project_id(project_id), name),
        )
        return cursor.rowcount > 0


def list_models(conn: sqlite3.Connection, project_id: str) -> list[dict]:
    rows = conn.execute(
        "SELECT * FROM models WHERE project_id = ? ORDER BY name", (check_project_id(project_id),)
    )
    return [_model(row) for row in rows]


def active_model(conn: sqlite3.Connection, project_id: str) -> dict | None:
    row = conn.execute(
        "SELECT * FROM models WHERE project_id = ? AND active = 1", (check_project_id(project_id),)
    ).fetchone()
    return _model(row) if row else None


def activate_model(conn: sqlite3.Connection, project_id: str, name: str) -> None:
    """Make one model the project's active one (the one routers and serve use)."""
    with transaction(conn):
        exists = conn.execute(
            "SELECT 1 FROM models WHERE project_id = ? AND name = ?", (project_id, name)
        ).fetchone()
        if not exists:
            raise KeyError(f"unknown model {name!r} in project {project_id!r}")
        conn.execute("UPDATE models SET active = 0 WHERE project_id = ?", (project_id,))
        conn.execute(
            "UPDATE models SET active = 1 WHERE project_id = ? AND name = ?", (project_id, name)
        )


def _require_active(conn: sqlite3.Connection, project_id: str) -> dict:
    active = active_model(conn, project_id)
    if active is None:
        raise LookupError(
            f"project {project_id!r} has no active model: train one with `falco train`"
            " or pass --model"
        )
    return active


def resolve_model_path(conn: sqlite3.Connection, project_id: str, model: str | None) -> str:
    """The folder of a model: the project's active one, one registered by name, or a path."""
    if model is None:
        return _require_active(conn, project_id)["path"]
    row = conn.execute(
        "SELECT path FROM models WHERE project_id = ? AND name = ?",
        (check_project_id(project_id), model),
    ).fetchone()
    return row["path"] if row else model


def resolve_model(conn: sqlite3.Connection, project_id: str, model: str | None) -> "ModelRef":
    """Where a model lives: the active one, one registered by name, an s3:// uri or a path.

    Fetch it with a ModelStore to get the local folder ``Classifier`` loads.
    """
    from falco.storage.model_store import ModelRef, ref_from_row, ref_from_uri

    if model is not None and model.startswith("s3://"):
        return ref_from_uri(model)
    if model is None:
        row = _require_active(conn, project_id)
    else:
        row = get_model(conn, project_id, model)
        if row is None:
            return ModelRef("local", check_project_id(project_id), model, model)
    return ref_from_row(project_id, row)
