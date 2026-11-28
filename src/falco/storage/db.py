"""Open the Falco SQLite database and keep its schema up to date.

The database path comes from the --db flag, then the FALCO_DB environment variable, then
falco.db in the current directory. The schema is versioned with PRAGMA user_version and
migrated forward on every connect, so callers never create tables themselves.
"""

import os
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

DEFAULT_DB = "falco.db"
ENV_VAR = "FALCO_DB"

_MIGRATIONS: list[str] = [
    # v1: every dataset kind, keyed by a collection name.
    """
    CREATE TABLE questions (
        id INTEGER PRIMARY KEY,
        question_set TEXT NOT NULL,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        instructions TEXT NOT NULL,
        options_json TEXT,
        position INTEGER NOT NULL,
        UNIQUE (question_set, name)
    );
    CREATE TABLE samples (
        id INTEGER PRIMARY KEY,
        dataset TEXT NOT NULL,
        state TEXT NOT NULL,
        question TEXT NOT NULL,
        type TEXT NOT NULL,
        instructions TEXT NOT NULL,
        options_json TEXT NOT NULL,
        target_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (dataset, state, question)
    );
    CREATE TABLE states (
        id INTEGER PRIMARY KEY,
        pool TEXT NOT NULL,
        state TEXT NOT NULL,
        source TEXT NOT NULL CHECK (source IN ('generated', 'imported')),
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (pool, state)
    );
    CREATE TABLE cases (
        id INTEGER PRIMARY KEY,
        case_set TEXT NOT NULL,
        name TEXT NOT NULL,
        case_id TEXT,
        state_json TEXT NOT NULL,
        UNIQUE (case_set, name)
    );
    """,
    # v2: FalcoADK agents (with encrypted API keys), their knowledge and routing graphs.
    """
    CREATE TABLE adk_agents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        system_prompt TEXT NOT NULL DEFAULT '',
        base_url TEXT,
        api_key_env TEXT,
        embedding_provider TEXT NOT NULL DEFAULT 'local',
        embedding_model TEXT,
        top_k INTEGER NOT NULL DEFAULT 4,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE TABLE adk_agent_secrets (
        agent_id TEXT PRIMARY KEY REFERENCES adk_agents (id) ON DELETE CASCADE,
        ciphertext BLOB NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE TABLE adk_documents (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL REFERENCES adk_agents (id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        chars INTEGER NOT NULL,
        embedder TEXT NOT NULL,
        created_at TEXT NOT NULL
    );
    CREATE INDEX adk_documents_agent ON adk_documents (agent_id);
    CREATE TABLE adk_chunks (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL REFERENCES adk_agents (id) ON DELETE CASCADE,
        document_id TEXT NOT NULL REFERENCES adk_documents (id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        text TEXT NOT NULL,
        embedding BLOB NOT NULL,
        dim INTEGER NOT NULL
    );
    CREATE INDEX adk_chunks_agent ON adk_chunks (agent_id);
    CREATE INDEX adk_chunks_document ON adk_chunks (document_id);
    CREATE TABLE adk_graphs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        spec_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    """,
    # v3: projects. Every row belongs to one project and names are unique per project.
    # Tables are rebuilt (SQLite cannot change constraints in place); migrate() runs this
    # with foreign keys off so rebuilding adk_agents does not cascade to its children.
    """
    CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        settings_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );
    INSERT INTO projects (id, name) VALUES ('default', 'Default');

    CREATE TABLE questions_v3 (
        id INTEGER PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        question_set TEXT NOT NULL,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        instructions TEXT NOT NULL,
        options_json TEXT,
        position INTEGER NOT NULL,
        UNIQUE (project_id, question_set, name)
    );
    INSERT INTO questions_v3
        SELECT id, 'default', question_set, name, type, instructions, options_json, position
        FROM questions;
    DROP TABLE questions;
    ALTER TABLE questions_v3 RENAME TO questions;

    CREATE TABLE samples_v3 (
        id INTEGER PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        dataset TEXT NOT NULL,
        state TEXT NOT NULL,
        question TEXT NOT NULL,
        type TEXT NOT NULL,
        instructions TEXT NOT NULL,
        options_json TEXT NOT NULL,
        target_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (project_id, dataset, state, question)
    );
    INSERT INTO samples_v3
        SELECT id, 'default', dataset, state, question, type, instructions, options_json,
               target_json, created_at
        FROM samples;
    DROP TABLE samples;
    ALTER TABLE samples_v3 RENAME TO samples;

    CREATE TABLE states_v3 (
        id INTEGER PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        pool TEXT NOT NULL,
        state TEXT NOT NULL,
        source TEXT NOT NULL CHECK (source IN ('generated', 'imported')),
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (project_id, pool, state)
    );
    INSERT INTO states_v3 SELECT id, 'default', pool, state, source, created_at FROM states;
    DROP TABLE states;
    ALTER TABLE states_v3 RENAME TO states;

    CREATE TABLE cases_v3 (
        id INTEGER PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        case_set TEXT NOT NULL,
        name TEXT NOT NULL,
        case_id TEXT,
        state_json TEXT NOT NULL,
        UNIQUE (project_id, case_set, name)
    );
    INSERT INTO cases_v3 SELECT id, 'default', case_set, name, case_id, state_json FROM cases;
    DROP TABLE cases;
    ALTER TABLE cases_v3 RENAME TO cases;

    CREATE TABLE adk_agents_v3 (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        system_prompt TEXT NOT NULL DEFAULT '',
        base_url TEXT,
        api_key_env TEXT,
        embedding_provider TEXT NOT NULL DEFAULT 'local',
        embedding_model TEXT,
        top_k INTEGER NOT NULL DEFAULT 4,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (project_id, name)
    );
    INSERT INTO adk_agents_v3
        SELECT id, 'default', name, description, provider, model, system_prompt, base_url,
               api_key_env, embedding_provider, embedding_model, top_k, created_at, updated_at
        FROM adk_agents;
    DROP TABLE adk_agents;
    ALTER TABLE adk_agents_v3 RENAME TO adk_agents;

    CREATE TABLE adk_graphs_v3 (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        spec_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (project_id, name)
    );
    INSERT INTO adk_graphs_v3
        SELECT id, 'default', name, spec_json, created_at, updated_at FROM adk_graphs;
    DROP TABLE adk_graphs;
    ALTER TABLE adk_graphs_v3 RENAME TO adk_graphs;

    CREATE TABLE models (
        id INTEGER PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        path TEXT NOT NULL,
        base TEXT,
        active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1)),
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (project_id, name)
    );
    CREATE UNIQUE INDEX models_one_active ON models (project_id) WHERE active = 1;

    CREATE INDEX adk_agents_project ON adk_agents (project_id);
    CREATE INDEX adk_graphs_project ON adk_graphs (project_id);
    """,
    # v4: the public API gateway. Only new tables: endpoints reference their target by id or
    # model name (never a path) and tokens keep only their sha256 hash and lookup prefix.
    """
    CREATE TABLE gateway_endpoints (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        slug TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('model', 'agent', 'graph')),
        target_id TEXT NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('decide', 'route', 'invoke', 'ask')),
        config_json TEXT NOT NULL DEFAULT '{}',
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        log_payloads INTEGER NOT NULL DEFAULT 0 CHECK (log_payloads IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (project_id, slug)
    );
    CREATE INDEX gateway_endpoints_project ON gateway_endpoints (project_id, created_at);

    CREATE TABLE gateway_tokens (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        prefix TEXT NOT NULL UNIQUE,
        hash TEXT NOT NULL,
        scopes_json TEXT NOT NULL DEFAULT '["*"]',
        created_at TEXT NOT NULL,
        expires_at TEXT,
        revoked_at TEXT,
        last_used_at TEXT
    );
    CREATE INDEX gateway_tokens_project ON gateway_tokens (project_id, created_at);

    CREATE TABLE gateway_requests (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        endpoint_id TEXT REFERENCES gateway_endpoints (id) ON DELETE SET NULL,
        endpoint_slug TEXT NOT NULL,
        token_id TEXT REFERENCES gateway_tokens (id) ON DELETE SET NULL,
        is_async INTEGER NOT NULL DEFAULT 0 CHECK (is_async IN (0, 1)),
        status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
        http_status INTEGER,
        latency_ms REAL,
        input_preview TEXT,
        output_preview TEXT,
        result_json TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT,
        updated_at TEXT NOT NULL
    );
    CREATE INDEX gateway_requests_project ON gateway_requests (project_id, created_at);
    CREATE INDEX gateway_requests_updated ON gateway_requests (project_id, updated_at);
    """,
    # v5: where model weights live (falco.storage.model_store). Existing rows become 'local'
    # folders; 's3' rows keep their s3:// uri and version, and meta caches the manifest
    # (config, metrics, files) so listing models needs no disk or bucket reads.
    """
    ALTER TABLE models ADD COLUMN store TEXT NOT NULL DEFAULT 'local';
    ALTER TABLE models ADD COLUMN uri TEXT;
    ALTER TABLE models ADD COLUMN version TEXT;
    ALTER TABLE models ADD COLUMN meta TEXT
    """,
]
SCHEMA_VERSION = len(_MIGRATIONS)


class Connection(sqlite3.Connection):
    """A connection whose `with` block closes it (transactions use `transaction()`)."""

    def __exit__(self, *exc_info):
        self.close()
        return False


def resolve_db_path(flag: str | None = None, base: Path | str | None = None) -> Path:
    """The database path: flag, then FALCO_DB, then falco.db, relative to base (default cwd)."""
    raw = flag or os.environ.get(ENV_VAR) or DEFAULT_DB
    path = Path(raw)
    if not path.is_absolute():
        path = Path(base or Path.cwd()) / path
    return path


def connect(path: Path | str) -> Connection:
    """Open (creating if needed) and migrate the database. Use it in a `with` block."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, factory=Connection, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
    conn.execute("PRAGMA journal_mode = WAL")
    migrate(conn)
    return conn


def migrate(conn: sqlite3.Connection) -> None:
    """Apply every migration newer than the database's user_version.

    Foreign keys are switched off while migrating (it only works outside a transaction) so
    rebuilt tables do not cascade deletes to their children; integrity is then checked
    before committing and the switch is restored either way.
    """
    version = conn.execute("PRAGMA user_version").fetchone()[0]
    if version >= SCHEMA_VERSION:
        return
    conn.execute("PRAGMA foreign_keys = OFF")
    try:
        with transaction(conn):
            version = conn.execute("PRAGMA user_version").fetchone()[0]
            for number, script in enumerate(_MIGRATIONS[version:], start=version + 1):
                for statement in script.split(";"):
                    if statement.strip():
                        conn.execute(statement)
                conn.execute(f"PRAGMA user_version = {number}")
            broken = conn.execute("PRAGMA foreign_key_check").fetchall()
            if broken:
                raise sqlite3.IntegrityError(f"migration broke foreign keys: {broken[:5]}")
    finally:
        conn.execute("PRAGMA foreign_keys = ON")


@contextmanager
def transaction(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """Run a block in one write transaction: commit on success, roll back on error."""
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    conn.execute("COMMIT")
