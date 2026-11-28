"""Agents, knowledge, secrets and graphs never cross from one project to another."""

import pytest
from cryptography.fernet import Fernet

from falco.adk.adapters.crypto import SqliteSecretStore
from falco.adk.adapters.providers import HashingEmbeddings, embedder_key
from falco.adk.adapters.sqlite_store import SqliteKnowledgeStore
from falco.adk.domain import NotFound
from falco.adk.service import build_adk
from falco.storage.db import connect
from falco.storage.projects import create_project

AGENT = {
    "name": "billing",
    "description": "invoices and refunds",
    "provider": "openai",
    "model": "gpt-5",
    "api_key_env": "OPENAI_API_KEY",
}


@pytest.fixture
def db(tmp_path):
    path = tmp_path / "falco.db"
    with connect(path) as conn:
        create_project(conn, "acme")
        create_project(conn, "beta")
    return path


@pytest.fixture
def adks(db, fakes, secret_key):
    def make(project):
        return build_adk(
            db,
            project,
            fakes.get_router,
            chat_factory=fakes.chat_factory,
            embedder_factory=fakes.embedder_factory,
        )

    return make("acme"), make("beta")


def graph_spec(agent_id):
    return {
        "nodes": [
            {"id": "in", "kind": "input"},
            {"id": "r", "kind": "router", "config": {"instructions": "which team"}},
            {"id": "a", "kind": "agent", "config": {"agent_id": agent_id}},
            {"id": "f", "kind": "fallback", "config": {"message": "sorry"}},
        ],
        "edges": [
            {"id": "e1", "source": "in", "target": "r"},
            {"id": "e2", "source": "r", "target": "a"},
            {"id": "e3", "source": "r", "target": "f"},
        ],
    }


def test_agents_are_listed_only_in_their_project(adks):
    acme, beta = adks
    acme.create_agent(AGENT)

    assert [a.name for a in acme.list_agents()] == ["billing"]
    assert beta.list_agents() == []


def test_the_same_agent_name_can_exist_in_two_projects(adks):
    acme, beta = adks

    acme.create_agent(AGENT)
    beta.create_agent(AGENT)

    assert len(acme.list_agents()) == len(beta.list_agents()) == 1


@pytest.mark.parametrize(
    "action",
    [
        lambda adk, agent_id: adk.get_agent(agent_id),
        lambda adk, agent_id: adk.update_agent(agent_id, AGENT),
        lambda adk, agent_id: adk.delete_agent(agent_id),
        lambda adk, agent_id: adk.set_api_key(agent_id, "sk-x"),
        lambda adk, agent_id: adk.ingest(agent_id, "faq", "refunds take five days"),
        lambda adk, agent_id: adk.list_documents(agent_id),
        lambda adk, agent_id: adk.search(agent_id, "refunds"),
    ],
)
def test_another_project_cannot_reach_an_agent_by_id(adks, action):
    acme, beta = adks
    agent = acme.create_agent(AGENT)

    with pytest.raises(NotFound):
        action(beta, agent.id)

    assert acme.get_agent(agent.id).name == "billing"  # untouched


def test_graphs_are_scoped_to_their_project(adks):
    acme, beta = adks
    agent = acme.create_agent(AGENT)
    graph = acme.create_graph("main", graph_spec(agent.id))

    assert beta.list_graphs() == []
    with pytest.raises(NotFound):
        beta.get_graph(graph.id)
    with pytest.raises(NotFound):
        beta.delete_graph(graph.id)


def test_a_graph_cannot_point_at_another_projects_agent(adks):
    acme, beta = adks
    agent = acme.create_agent(AGENT)

    errors = beta.validate_graph(graph_spec(agent.id))

    assert errors, "beta must not accept an agent id that only exists in acme"


def test_knowledge_store_hides_other_projects_chunks(db, adks):
    acme, _ = adks
    agent = acme.create_agent(AGENT)
    acme.ingest(agent.id, "faq", "refunds take five days")
    query = HashingEmbeddings().embed(["refunds"])[0]

    embedder = embedder_key(agent)
    acme_store, beta_store = SqliteKnowledgeStore(db, "acme"), SqliteKnowledgeStore(db, "beta")
    assert acme_store.search(agent.id, query, 4, embedder), "sanity: acme finds its own chunk"

    assert beta_store.list_documents(agent.id) == []
    assert beta_store.search(agent.id, query, 4, embedder) == []
    assert beta_store.delete_document(agent.id, "anything") is False


def test_secret_store_hides_other_projects_keys(db, adks):
    acme, _ = adks
    agent = acme.create_agent(AGENT)
    key = Fernet.generate_key().decode()
    SqliteSecretStore(db, "acme", key).set(agent.id, "sk-acme")

    beta_secrets = SqliteSecretStore(db, "beta", key)

    assert beta_secrets.get(agent.id) is None
    assert beta_secrets.has(agent.id) is False
    assert beta_secrets.delete(agent.id) is False
    with pytest.raises(NotFound):
        beta_secrets.set(agent.id, "sk-stolen")
    assert SqliteSecretStore(db, "acme", key).get(agent.id) == "sk-acme"
