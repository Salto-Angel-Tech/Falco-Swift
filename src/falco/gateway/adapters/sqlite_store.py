"""SQLite implementations of the gateway repositories (schema v4).

Like the FalcoADK stores, each call opens its own connection, so the stores are safe to
share between request threads, and each store only reads or writes its project's rows.
"""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any

from falco.adk.domain import Conflict
from falco.gateway.domain import ApiRequest, ApiToken, Endpoint
from falco.storage.db import connect, transaction
from falco.storage.projects import check_project_id


class _SqliteStore:
    def __init__(self, db_path: Path | str, project_id: str):
        self.db_path = Path(db_path)
        self.project_id = check_project_id(project_id)

    def _connect(self):
        return connect(self.db_path)


# ---------- endpoints ----------


def _endpoint(row: sqlite3.Row) -> Endpoint:
    return Endpoint(
        id=row["id"],
        project_id=row["project_id"],
        slug=row["slug"],
        kind=row["kind"],
        target_id=row["target_id"],
        mode=row["mode"],
        config=json.loads(row["config_json"]),
        enabled=bool(row["enabled"]),
        log_payloads=bool(row["log_payloads"]),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


class SqliteEndpointRepository(_SqliteStore):
    def _values(self, endpoint: Endpoint) -> dict[str, Any]:
        return {
            "slug": endpoint.slug,
            "kind": endpoint.kind,
            "target_id": endpoint.target_id,
            "mode": endpoint.mode,
            "config_json": json.dumps(endpoint.config, ensure_ascii=False, sort_keys=True),
            "enabled": int(endpoint.enabled),
            "log_payloads": int(endpoint.log_payloads),
            "updated_at": endpoint.updated_at,
        }

    def add(self, endpoint: Endpoint) -> None:
        values = {
            "id": endpoint.id,
            "project_id": self.project_id,
            "created_at": endpoint.created_at,
            **self._values(endpoint),
        }
        columns = ", ".join(values)
        marks = ", ".join("?" for _ in values)
        with self._connect() as conn:
            try:
                with transaction(conn):
                    conn.execute(
                        f"INSERT INTO gateway_endpoints ({columns}) VALUES ({marks})",
                        list(values.values()),
                    )
            except sqlite3.IntegrityError as error:
                raise Conflict(f"an endpoint with slug {endpoint.slug!r} already exists") from error

    def update(self, endpoint: Endpoint) -> None:
        values = self._values(endpoint)
        assignments = ", ".join(f"{name} = ?" for name in values)
        with self._connect() as conn:
            try:
                with transaction(conn):
                    conn.execute(
                        f"UPDATE gateway_endpoints SET {assignments}"
                        " WHERE id = ? AND project_id = ?",
                        [*values.values(), endpoint.id, self.project_id],
                    )
            except sqlite3.IntegrityError as error:
                raise Conflict(f"an endpoint with slug {endpoint.slug!r} already exists") from error

    def _one(self, column: str, value: str) -> Endpoint | None:
        with self._connect() as conn:
            row = conn.execute(
                f"SELECT * FROM gateway_endpoints WHERE {column} = ? AND project_id = ?",
                (value, self.project_id),
            ).fetchone()
        return _endpoint(row) if row else None

    def get(self, endpoint_id: str) -> Endpoint | None:
        return self._one("id", endpoint_id)

    def get_by_slug(self, slug: str) -> Endpoint | None:
        return self._one("slug", slug)

    def list(self) -> list[Endpoint]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM gateway_endpoints WHERE project_id = ? ORDER BY slug",
                (self.project_id,),
            ).fetchall()
        return [_endpoint(row) for row in rows]

    def delete(self, endpoint_id: str) -> bool:
        with self._connect() as conn, transaction(conn):
            cursor = conn.execute(
                "DELETE FROM gateway_endpoints WHERE id = ? AND project_id = ?",
                (endpoint_id, self.project_id),
            )
        return cursor.rowcount > 0


# ---------- tokens ----------


def _token(row: sqlite3.Row) -> ApiToken:
    return ApiToken(
        id=row["id"],
        project_id=row["project_id"],
        name=row["name"],
        prefix=row["prefix"],
        hash=row["hash"],
        scopes=json.loads(row["scopes_json"]),
        created_at=row["created_at"],
        expires_at=row["expires_at"],
        revoked_at=row["revoked_at"],
        last_used_at=row["last_used_at"],
    )


class SqliteTokenRepository(_SqliteStore):
    def add(self, token: ApiToken) -> None:
        with self._connect() as conn, transaction(conn):
            conn.execute(
                "INSERT INTO gateway_tokens (id, project_id, name, prefix, hash, scopes_json,"
                " created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    token.id,
                    self.project_id,
                    token.name,
                    token.prefix,
                    token.hash,
                    json.dumps(token.scopes),
                    token.created_at,
                    token.expires_at,
                ),
            )

    def get(self, token_id: str) -> ApiToken | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM gateway_tokens WHERE id = ? AND project_id = ?",
                (token_id, self.project_id),
            ).fetchone()
        return _token(row) if row else None

    def list(self) -> list[ApiToken]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM gateway_tokens WHERE project_id = ? ORDER BY created_at DESC",
                (self.project_id,),
            ).fetchall()
        return [_token(row) for row in rows]

    def revoke(self, token_id: str, at: str) -> bool:
        with self._connect() as conn, transaction(conn):
            cursor = conn.execute(
                "UPDATE gateway_tokens SET revoked_at = COALESCE(revoked_at, ?)"
                " WHERE id = ? AND project_id = ?",
                (at, token_id, self.project_id),
            )
        return cursor.rowcount > 0


class SqliteTokenLookup:
    """Finds a token by its prefix in any project: the token decides the project."""

    def __init__(self, db_path: Path | str):
        self.db_path = Path(db_path)

    def by_prefix(self, prefix: str) -> ApiToken | None:
        with connect(self.db_path) as conn:
            row = conn.execute(
                "SELECT * FROM gateway_tokens WHERE prefix = ?", (prefix,)
            ).fetchone()
        return _token(row) if row else None

    def touch(self, token_id: str, at: str) -> None:
        with connect(self.db_path) as conn, transaction(conn):
            conn.execute("UPDATE gateway_tokens SET last_used_at = ? WHERE id = ?", (at, token_id))


# ---------- requests ----------

REQUEST_COLUMNS = (
    "id",
    "endpoint_id",
    "endpoint_slug",
    "token_id",
    "is_async",
    "status",
    "http_status",
    "latency_ms",
    "input_preview",
    "output_preview",
    "result_json",
    "error",
    "created_at",
    "started_at",
    "finished_at",
    "updated_at",
)
UPDATABLE = {
    "status",
    "http_status",
    "latency_ms",
    "output_preview",
    "result_json",
    "error",
    "started_at",
    "finished_at",
    "updated_at",
}
_SELECT_REQUEST = (
    "SELECT r.*, t.name AS token_name FROM gateway_requests r"
    " LEFT JOIN gateway_tokens t ON t.id = r.token_id"
)


def _request(row: sqlite3.Row) -> ApiRequest:
    return ApiRequest(
        id=row["id"],
        project_id=row["project_id"],
        endpoint_id=row["endpoint_id"],
        endpoint_slug=row["endpoint_slug"],
        token_id=row["token_id"],
        status=row["status"],
        is_async=bool(row["is_async"]),
        http_status=row["http_status"],
        latency_ms=row["latency_ms"],
        input_preview=row["input_preview"],
        output_preview=row["output_preview"],
        result=json.loads(row["result_json"]) if row["result_json"] is not None else None,
        error=row["error"],
        created_at=row["created_at"],
        started_at=row["started_at"],
        finished_at=row["finished_at"],
        updated_at=row["updated_at"],
        token_name=row["token_name"],
    )


class SqliteRequestLog(_SqliteStore):
    def add(self, request: ApiRequest) -> None:
        values = {
            "id": request.id,
            "endpoint_id": request.endpoint_id,
            "endpoint_slug": request.endpoint_slug,
            "token_id": request.token_id,
            "is_async": int(request.is_async),
            "status": request.status,
            "http_status": request.http_status,
            "latency_ms": request.latency_ms,
            "input_preview": request.input_preview,
            "output_preview": request.output_preview,
            "result_json": None,
            "error": request.error,
            "created_at": request.created_at,
            "started_at": request.started_at,
            "finished_at": request.finished_at,
            "updated_at": request.updated_at,
        }
        columns = ", ".join(("project_id", *values))
        marks = ", ".join("?" for _ in range(len(values) + 1))
        with self._connect() as conn, transaction(conn):
            conn.execute(
                f"INSERT INTO gateway_requests ({columns}) VALUES ({marks})",
                [self.project_id, *values.values()],
            )

    def update(self, request_id: str, fields: dict[str, Any]) -> ApiRequest | None:
        unknown = set(fields) - UPDATABLE
        if unknown:
            raise ValueError(f"cannot update request fields {sorted(unknown)}")
        assignments = ", ".join(f"{name} = ?" for name in fields)
        with self._connect() as conn:
            with transaction(conn):
                conn.execute(
                    f"UPDATE gateway_requests SET {assignments} WHERE id = ? AND project_id = ?",
                    [*fields.values(), request_id, self.project_id],
                )
            row = conn.execute(
                f"{_SELECT_REQUEST} WHERE r.id = ? AND r.project_id = ?",
                (request_id, self.project_id),
            ).fetchone()
        return _request(row) if row else None

    def get(self, request_id: str) -> ApiRequest | None:
        with self._connect() as conn:
            row = conn.execute(
                f"{_SELECT_REQUEST} WHERE r.id = ? AND r.project_id = ?",
                (request_id, self.project_id),
            ).fetchone()
        return _request(row) if row else None

    def list(
        self,
        endpoint_id: str | None = None,
        status: str | None = None,
        since: str | None = None,
        limit: int = 100,
    ) -> list[ApiRequest]:
        where, params = ["r.project_id = ?"], [self.project_id]
        if endpoint_id:
            where.append("r.endpoint_id = ?")
            params.append(endpoint_id)
        if status:
            where.append("r.status = ?")
            params.append(status)
        if since:
            where.append("r.created_at >= ?")
            params.append(since)
        with self._connect() as conn:
            rows = conn.execute(
                f"{_SELECT_REQUEST} WHERE {' AND '.join(where)}"
                " ORDER BY r.created_at DESC, r.id DESC LIMIT ?",
                [*params, limit],
            ).fetchall()
        return [_request(row) for row in rows]

    def updated_since(self, since: str, limit: int = 200) -> list[ApiRequest]:
        with self._connect() as conn:
            rows = conn.execute(
                f"{_SELECT_REQUEST} WHERE r.project_id = ? AND r.updated_at >= ?"
                " ORDER BY r.updated_at, r.id LIMIT ?",
                (self.project_id, since, limit),
            ).fetchall()
        return [_request(row) for row in rows]

    def purge(self, before: str) -> int:
        with self._connect() as conn, transaction(conn):
            cursor = conn.execute(
                "DELETE FROM gateway_requests WHERE project_id = ? AND created_at < ?",
                (self.project_id, before),
            )
        return cursor.rowcount


# ---------- targets ----------


class SqliteTargetCatalog(_SqliteStore):
    def _exists(self, sql: str, value: str) -> bool:
        with self._connect() as conn:
            return conn.execute(sql, (self.project_id, value)).fetchone() is not None

    def has_model(self, name: str) -> bool:
        return self._exists("SELECT 1 FROM models WHERE project_id = ? AND name = ?", name)

    def has_agent(self, agent_id: str) -> bool:
        return self._exists("SELECT 1 FROM adk_agents WHERE project_id = ? AND id = ?", agent_id)

    def has_graph(self, graph_id: str) -> bool:
        return self._exists("SELECT 1 FROM adk_graphs WHERE project_id = ? AND id = ?", graph_id)

    def has_question_set(self, name: str) -> bool:
        return self._exists(
            "SELECT 1 FROM questions WHERE project_id = ? AND question_set = ? LIMIT 1", name
        )
