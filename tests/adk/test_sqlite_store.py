import pytest

from falco.adk.adapters.sqlite_store import (
    SqliteAgentRepository,
    SqliteGraphRepository,
    SqliteKnowledgeStore,
)
from falco.adk.domain import Agent, Conflict, Graph
from falco.storage.db import connect


@pytest.fixture
def db(tmp_path):
    return tmp_path / "falco.db"


def make_agent(agent_id="a1", name="billing", **overrides):
    fields = {
        "id": agent_id,
        "name": name,
        "description": f"{name} questions",
        "provider": "openai",
        "model": "gpt-5",
        "system_prompt": "be brief",
        "api_key_env": "MY_KEY",
        "top_k": 3,
    }
    return Agent(**{**fields, **overrides})


def test_migration_creates_the_adk_tables(db):
    with connect(db) as conn:
        tables = {r["name"] for r in conn.execute("SELECT name FROM sqlite_master")}

    assert {"adk_agents", "adk_agent_secrets", "adk_documents", "adk_chunks", "adk_graphs"} <= (
        tables
    )


def test_agents_round_trip(db):
    agents = SqliteAgentRepository(db, "default")
    agent = make_agent()

    agents.add(agent)
    stored = agents.get("a1")

    assert stored.name == "billing"
    assert stored.api_key_env == "MY_KEY"
    assert stored.top_k == 3
    assert stored.created_at and stored.updated_at
    assert [a.id for a in agents.list()] == ["a1"]

    stored.model = "gpt-6"
    agents.update(stored)
    assert agents.get("a1").model == "gpt-6"
    assert agents.delete("a1") is True
    assert agents.get("a1") is None
    assert agents.delete("a1") is False


def test_agent_names_are_unique(db):
    agents = SqliteAgentRepository(db, "default")
    agents.add(make_agent())

    with pytest.raises(Conflict):
        agents.add(make_agent(agent_id="a2"))


def test_graphs_round_trip(db):
    graphs = SqliteGraphRepository(db, "default")
    spec = {
        "nodes": [{"id": "in", "kind": "input", "config": {}, "position": {"x": 1, "y": 2}}],
        "edges": [],
    }
    graphs.add(Graph.from_spec("g1", "main", spec))

    stored = graphs.get("g1")

    assert stored.name == "main"
    assert stored.to_spec()["nodes"][0]["position"] == {"x": 1.0, "y": 2.0}
    with pytest.raises(Conflict):
        graphs.add(Graph.from_spec("g2", "main", spec))
    stored.name = "renamed"
    graphs.update(stored)
    assert [g.name for g in graphs.list()] == ["renamed"]
    assert graphs.delete("g1") is True
    assert graphs.get("g1") is None


def test_search_orders_chunks_by_cosine_similarity(db):
    SqliteAgentRepository(db, "default").add(make_agent())
    store = SqliteKnowledgeStore(db, "default")
    chunks = [("east", [1.0, 0.0]), ("north", [0.0, 1.0]), ("north-east", [0.7, 0.7])]

    document = store.add_document("a1", "compass", "east north", chunks, embedder="local:x")
    results = store.search("a1", [0.0, 2.0], top_k=2, embedder="local:x")

    assert document.chunk_count == 3
    assert document.chars == len("east north")
    assert [chunk.text for chunk, _ in results] == ["north", "north-east"]
    assert results[0][1] == pytest.approx(1.0)
    assert results[0][0].document_name == "compass"


def test_search_ignores_chunks_from_another_embedder_or_agent(db):
    agents = SqliteAgentRepository(db, "default")
    agents.add(make_agent())
    agents.add(make_agent("a2", "tech"))
    store = SqliteKnowledgeStore(db, "default")
    store.add_document("a1", "old", "x", [("old", [1.0, 0.0])], embedder="local:x")
    store.add_document("a2", "other", "y", [("other", [1.0, 0.0])], embedder="local:y")

    assert store.search("a1", [1.0, 0.0], top_k=5, embedder="local:y") == []
    assert store.search("a2", [1.0, 0.0], top_k=5, embedder="local:x") == []


def test_deleting_documents_and_agents_cascades_to_chunks(db):
    agents = SqliteAgentRepository(db, "default")
    agents.add(make_agent())
    store = SqliteKnowledgeStore(db, "default")
    doc = store.add_document("a1", "d", "t", [("t", [1.0])], embedder="e")
    store.add_document("a1", "d2", "t2", [("t2", [1.0])], embedder="e")

    assert store.delete_document("a1", doc.id) is True
    assert store.delete_document("a1", doc.id) is False
    assert [d.name for d in store.list_documents("a1")] == ["d2"]

    agents.delete("a1")
    with connect(db) as conn:
        counts = [
            conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
            for table in ("adk_documents", "adk_chunks")
        ]
    assert counts == [0, 0]


def test_a_document_belongs_to_one_agent(db):
    agents = SqliteAgentRepository(db, "default")
    agents.add(make_agent())
    agents.add(make_agent("a2", "tech"))
    store = SqliteKnowledgeStore(db, "default")
    doc = store.add_document("a1", "d", "t", [("t", [1.0])], embedder="e")

    assert store.delete_document("a2", doc.id) is False
