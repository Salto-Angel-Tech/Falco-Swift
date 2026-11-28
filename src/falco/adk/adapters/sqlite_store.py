"""SQLite implementations of the FalcoADK repositories and knowledge store.

Each call opens its own connection (see ``falco.storage.db.connect``), so the stores are
safe to share between request threads. Every store is bound to one project and only reads
or writes that project's rows: an id from another project behaves as if it did not exist.
Embeddings are float32 BLOBs; search loads one agent's chunks and ranks them by cosine
similarity with numpy.
"""

import json
import sqlite3
import uuid
from datetime import UTC, datetime
from pathlib import Path

import numpy as np

from falco.adk.domain import Agent, Conflict, Graph, KnowledgeChunk, KnowledgeDocument, NotFound
from falco.storage.db import connect, transaction
from falco.storage.projects import check_project_id

AGENT_FIELDS = (
    "id",
    "name",
    "description",
    "provider",
    "model",
    "system_prompt",
    "base_url",
    "api_key_env",
    "embedding_provider",
    "embedding_model",
    "top_k",
    "created_at",
    "updated_at",
)


def now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def new_id() -> str:
    return uuid.uuid4().hex


# Rows that hang off an agent (documents, chunks, secrets) belong to the agent's project.
OWNED_AGENT = "agent_id IN (SELECT id FROM adk_agents WHERE project_id = ?)"


class _SqliteStore:
    def __init__(self, db_path: Path | str, project_id: str):
        self.db_path = Path(db_path)
        self.project_id = check_project_id(project_id)

    def _connect(self):
        return connect(self.db_path)


class SqliteAgentRepository(_SqliteStore):
    def add(self, agent: Agent) -> None:
        agent.created_at = agent.created_at or now()
        agent.updated_at = agent.updated_at or agent.created_at
        values = [self.project_id] + [getattr(agent, f) for f in AGENT_FIELDS]
        columns = ", ".join(("project_id", *AGENT_FIELDS))
        marks = ", ".join("?" for _ in values)
        with self._connect() as conn:
            try:
                with transaction(conn):
                    conn.execute(f"INSERT INTO adk_agents ({columns}) VALUES ({marks})", values)
            except sqlite3.IntegrityError as error:
                raise Conflict(f"an agent named {agent.name!r} already exists") from error

    def update(self, agent: Agent) -> None:
        agent.updated_at = now()
        fields = [f for f in AGENT_FIELDS if f not in ("id", "created_at")]
        assignments = ", ".join(f"{f} = ?" for f in fields)
        with self._connect() as conn:
            try:
                with transaction(conn):
                    conn.execute(
                        f"UPDATE adk_agents SET {assignments} WHERE id = ? AND project_id = ?",
                        [getattr(agent, f) for f in fields] + [agent.id, self.project_id],
                    )
            except sqlite3.IntegrityError as error:
                raise Conflict(f"an agent named {agent.name!r} already exists") from error

    def get(self, agent_id: str) -> Agent | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM adk_agents WHERE id = ? AND project_id = ?",
                (agent_id, self.project_id),
            ).fetchone()
        return Agent(**{f: row[f] for f in AGENT_FIELDS}) if row else None

    def list(self) -> list[Agent]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM adk_agents WHERE project_id = ? ORDER BY name", (self.project_id,)
            ).fetchall()
        return [Agent(**{f: row[f] for f in AGENT_FIELDS}) for row in rows]

    def delete(self, agent_id: str) -> bool:
        with self._connect() as conn, transaction(conn):
            cursor = conn.execute(
                "DELETE FROM adk_agents WHERE id = ? AND project_id = ?",
                (agent_id, self.project_id),
            )
        return cursor.rowcount > 0


class SqliteGraphRepository(_SqliteStore):
    @staticmethod
    def _graph(row) -> Graph:
        return Graph.from_spec(
            row["id"],
            row["name"],
            json.loads(row["spec_json"]),
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )

    def add(self, graph: Graph) -> None:
        graph.created_at = graph.created_at or now()
        graph.updated_at = graph.updated_at or graph.created_at
        with self._connect() as conn:
            try:
                with transaction(conn):
                    conn.execute(
                        "INSERT INTO adk_graphs "
                        "(id, project_id, name, spec_json, created_at, updated_at) "
                        "VALUES (?, ?, ?, ?, ?, ?)",
                        (
                            graph.id,
                            self.project_id,
                            graph.name,
                            json.dumps(graph.to_spec(), ensure_ascii=False),
                            graph.created_at,
                            graph.updated_at,
                        ),
                    )
            except sqlite3.IntegrityError as error:
                raise Conflict(f"a graph named {graph.name!r} already exists") from error

    def update(self, graph: Graph) -> None:
        graph.updated_at = now()
        with self._connect() as conn:
            try:
                with transaction(conn):
                    conn.execute(
                        "UPDATE adk_graphs SET name = ?, spec_json = ?, updated_at = ? "
                        "WHERE id = ? AND project_id = ?",
                        (
                            graph.name,
                            json.dumps(graph.to_spec(), ensure_ascii=False),
                            graph.updated_at,
                            graph.id,
                            self.project_id,
                        ),
                    )
            except sqlite3.IntegrityError as error:
                raise Conflict(f"a graph named {graph.name!r} already exists") from error

    def get(self, graph_id: str) -> Graph | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM adk_graphs WHERE id = ? AND project_id = ?",
                (graph_id, self.project_id),
            ).fetchone()
        return self._graph(row) if row else None

    def list(self) -> list[Graph]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM adk_graphs WHERE project_id = ? ORDER BY name", (self.project_id,)
            ).fetchall()
        return [self._graph(row) for row in rows]

    def delete(self, graph_id: str) -> bool:
        with self._connect() as conn, transaction(conn):
            cursor = conn.execute(
                "DELETE FROM adk_graphs WHERE id = ? AND project_id = ?",
                (graph_id, self.project_id),
            )
        return cursor.rowcount > 0


class SqliteKnowledgeStore(_SqliteStore):
    _DOCUMENTS = (
        "SELECT d.*, (SELECT COUNT(*) FROM adk_chunks c WHERE c.document_id = d.id) AS chunk_count "
        "FROM adk_documents d"
    )

    @staticmethod
    def _document(row) -> KnowledgeDocument:
        return KnowledgeDocument(
            id=row["id"],
            agent_id=row["agent_id"],
            name=row["name"],
            chars=row["chars"],
            chunk_count=row["chunk_count"],
            embedder=row["embedder"],
            created_at=row["created_at"],
        )

    def add_document(
        self,
        agent_id: str,
        name: str,
        text: str,
        chunks: list[tuple[str, list[float]]],
        embedder: str,
    ) -> KnowledgeDocument:
        document = KnowledgeDocument(
            id=new_id(),
            agent_id=agent_id,
            name=name,
            chars=len(text),
            chunk_count=len(chunks),
            embedder=embedder,
            created_at=now(),
        )
        rows = []
        for position, (chunk, embedding) in enumerate(chunks):
            vector = np.asarray(embedding, dtype=np.float32)
            rows.append(
                (new_id(), agent_id, document.id, position, chunk, vector.tobytes(), vector.size)
            )
        with self._connect() as conn, transaction(conn):
            owned = conn.execute(
                "SELECT 1 FROM adk_agents WHERE id = ? AND project_id = ?",
                (agent_id, self.project_id),
            ).fetchone()
            if not owned:
                raise NotFound(f"unknown agent: {agent_id}")
            conn.execute(
                "INSERT INTO adk_documents (id, agent_id, name, chars, embedder, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (document.id, agent_id, name, document.chars, embedder, document.created_at),
            )
            conn.executemany(
                "INSERT INTO adk_chunks "
                "(id, agent_id, document_id, position, text, embedding, dim) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                rows,
            )
        return document

    def list_documents(self, agent_id: str) -> list[KnowledgeDocument]:
        with self._connect() as conn:
            rows = conn.execute(
                f"{self._DOCUMENTS} WHERE d.agent_id = ? AND d.{OWNED_AGENT}"
                " ORDER BY d.created_at, d.name",
                (agent_id, self.project_id),
            ).fetchall()
        return [self._document(row) for row in rows]

    def delete_document(self, agent_id: str, document_id: str) -> bool:
        with self._connect() as conn, transaction(conn):
            cursor = conn.execute(
                f"DELETE FROM adk_documents WHERE id = ? AND agent_id = ? AND {OWNED_AGENT}",
                (document_id, agent_id, self.project_id),
            )
        return cursor.rowcount > 0

    def search(
        self, agent_id: str, query_embedding: list[float], top_k: int, embedder: str
    ) -> list[tuple[KnowledgeChunk, float]]:
        query = np.asarray(query_embedding, dtype=np.float32)
        query_norm = float(np.linalg.norm(query))
        if top_k < 1 or query_norm == 0.0:
            return []
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT c.id, c.document_id, c.position, c.text, c.embedding, d.name "
                "FROM adk_chunks c JOIN adk_documents d ON d.id = c.document_id "
                f"WHERE c.agent_id = ? AND c.{OWNED_AGENT} AND d.embedder = ? AND c.dim = ?",
                (agent_id, self.project_id, embedder, int(query.size)),
            ).fetchall()
        if not rows:
            return []
        matrix = np.stack([np.frombuffer(row["embedding"], dtype=np.float32) for row in rows])
        norms = np.linalg.norm(matrix, axis=1)
        norms[norms == 0] = 1.0
        scores = (matrix @ query) / (norms * query_norm)
        order = np.argsort(-scores, kind="stable")[:top_k]
        return [
            (
                KnowledgeChunk(
                    id=rows[i]["id"],
                    agent_id=agent_id,
                    document_id=rows[i]["document_id"],
                    text=rows[i]["text"],
                    position=rows[i]["position"],
                    document_name=rows[i]["name"],
                ),
                round(float(scores[i]), 6),
            )
            for i in order
        ]
