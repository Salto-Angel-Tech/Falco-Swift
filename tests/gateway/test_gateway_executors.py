"""FalcoADK.ask and the executor that runs each endpoint kind with existing inference."""

import pytest
from cryptography.fernet import Fernet

from falco.adk.adapters.providers import HashingEmbeddings
from falco.adk.domain import InvalidRequest, ModelUnavailable, NotFound
from falco.adk.service import build_adk
from falco.gateway.executors import Executor, ModelCache
from falco.storage.db import connect
from falco.storage.projects import activate_model

AGENT = {"name": "billing", "description": "invoices and refunds", "provider": "openai"}
AGENT["model"] = "gpt-5"


class FakeChat:
    def __init__(self):
        self.calls = []

    def generate(self, system, prompt, max_tokens):
        self.calls.append({"prompt": prompt, "max_tokens": max_tokens})
        return "**Refunds** take five days."


class FakeRouter:
    def choose(self, state, instructions, options):
        return {option: (1.0 if i == 0 else 0.0) for i, option in enumerate(options)}, 0.9


class FakeClassifier:
    def __init__(self, folder="m"):
        self.folder = folder
        self.calls = []

    def prediction(self, state, questions):
        self.calls.append((state, questions))
        return {name: {"type": "noul", "noul": 0.75} for name in questions}


@pytest.fixture
def chat():
    return FakeChat()


@pytest.fixture
def make_adk(db, chat, monkeypatch):
    monkeypatch.setenv("FALCO_SECRET_KEY", Fernet.generate_key().decode())

    def make(project):
        return build_adk(
            db,
            project,
            lambda: FakeRouter(),
            chat_factory=lambda agent, key: chat,
            embedder_factory=lambda agent, key: HashingEmbeddings(),
        )

    return make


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


# ---------- FalcoADK.ask ----------


def test_ask_answers_from_the_agents_knowledge(make_adk, chat):
    adk = make_adk("acme")
    agent = adk.create_agent(AGENT)
    adk.ingest(agent.id, "faq", "refunds take five days")

    result = adk.ask(agent.id, "  how long do refunds take?  ", max_tokens=64)

    assert result.agent_id == agent.id
    assert result.answer == "Refunds take five days."  # plain text, like invoke
    assert result.sources and result.sources[0].document_name == "faq"
    assert chat.calls[0]["max_tokens"] == 64
    assert "how long do refunds take?" in chat.calls[0]["prompt"]
    assert result.latency_ms >= 0


@pytest.mark.parametrize("max_tokens", [0, 32_001, True, "10"])
def test_ask_rejects_a_bad_max_tokens(make_adk, max_tokens):
    adk = make_adk("acme")
    agent = adk.create_agent(AGENT)

    with pytest.raises(InvalidRequest, match="max_tokens"):
        adk.ask(agent.id, "hi", max_tokens=max_tokens)


def test_ask_rejects_an_empty_query_and_an_unknown_agent(make_adk):
    adk = make_adk("acme")
    agent = adk.create_agent(AGENT)

    with pytest.raises(InvalidRequest):
        adk.ask(agent.id, "   ")
    with pytest.raises(NotFound):
        adk.ask("missing", "hi")


def test_invoke_still_answers_through_the_shared_helper(make_adk, chat):
    adk = make_adk("acme")
    agent = adk.create_agent(AGENT)
    graph = adk.create_graph("main", graph_spec(agent.id))

    result = adk.invoke(graph.id, "refund please")

    assert result.agent_id == agent.id
    assert result.answer == "Refunds take five days."


# ---------- the executor ----------


@pytest.fixture
def classifier():
    return FakeClassifier()


@pytest.fixture
def executor(make_adk, classifier, db):
    from falco.storage import repository as repo

    def questions_for(project, name):
        with connect(db) as conn:
            return repo.load_question_set(conn, project, name)

    def check_limits(state, questions):
        if len(questions) > 3:
            raise ValueError("too many questions: 4 (max 3)")

    return Executor(
        adk_for=make_adk,
        classifier_for=lambda project, name: classifier,
        questions_for=questions_for,
        check_limits=check_limits,
    )


def test_a_model_endpoint_decides_with_its_question_set(acme, executor, classifier, model_endpoint):
    endpoint = model_endpoint(acme)

    result = executor.run(endpoint, {"state": "I am furious"})

    assert result == {"angry": {"type": "noul", "noul": 0.75}}
    assert classifier.calls[0][1] == {"angry": {"type": "noul", "instructions": "angry"}}


def test_a_model_endpoint_accepts_questions_in_the_body(acme, executor, model_endpoint):
    endpoint = model_endpoint(acme)
    questions = {"urgent": {"type": "noul", "instructions": "urgent"}}

    result = executor.run(endpoint, {"state": "now!", "questions": questions})

    assert list(result) == ["urgent"]


def test_a_model_endpoint_without_questions_is_invalid(acme, executor, model_endpoint):
    endpoint = model_endpoint(acme, config={})

    with pytest.raises(InvalidRequest, match="questions"):
        executor.run(endpoint, {"state": "hi"})


@pytest.mark.parametrize(
    "payload, message",
    [
        ("text", "object"),
        ({}, "state"),
        ({"state": "x", "questions": []}, "questions"),
        ({"state": "x", "questions": {f"q{i}": {} for i in range(4)}}, "too many"),
    ],
)
def test_a_bad_decide_payload_is_invalid(acme, executor, model_endpoint, payload, message):
    endpoint = model_endpoint(acme)

    with pytest.raises(InvalidRequest, match=message):
        executor.run(endpoint, payload)


def test_a_graph_endpoint_routes_and_invokes(acme, executor, make_adk):
    adk = make_adk("acme")
    agent = adk.create_agent(AGENT)
    graph = adk.create_graph("main", graph_spec(agent.id))
    route = acme.create_endpoint(
        {"slug": "route", "kind": "graph", "target_id": graph.id, "mode": "route"}
    )
    invoke = acme.create_endpoint(
        {"slug": "invoke", "kind": "graph", "target_id": graph.id, "mode": "invoke"}
    )

    routed = executor.run(route, {"query": "refund"})
    invoked = executor.run(invoke, {"query": "refund", "max_tokens": 32})

    assert routed["agent_id"] == agent.id and routed["kind"] == "agent"
    assert invoked["answer"] == "Refunds take five days."


def test_an_agent_endpoint_asks(acme, executor, make_adk):
    adk = make_adk("acme")
    agent = adk.create_agent(AGENT)
    endpoint = acme.create_endpoint(
        {"slug": "ask", "kind": "agent", "target_id": agent.id, "mode": "ask"}
    )

    result = executor.run(endpoint, {"query": "refunds?"})

    assert result["answer"] == "Refunds take five days."
    assert result["agent_id"] == agent.id


@pytest.mark.parametrize("payload", [{}, {"query": 3}, {"query": "x", "max_tokens": "a"}])
def test_a_bad_query_payload_is_invalid(acme, executor, make_adk, payload):
    adk = make_adk("acme")
    agent = adk.create_agent(AGENT)
    endpoint = acme.create_endpoint(
        {"slug": "ask", "kind": "agent", "target_id": agent.id, "mode": "ask"}
    )

    with pytest.raises(InvalidRequest):
        executor.run(endpoint, payload)


# ---------- the model cache ----------


def test_the_model_cache_loads_each_model_once(db, tmp_path):
    (tmp_path / "models" / "acme" / "m1").mkdir(parents=True)
    loaded = []

    def loader(folder):
        loaded.append(folder)
        return FakeClassifier(folder)

    cache = ModelCache(db, loader, base_dir=tmp_path)

    first = cache.get("acme", "m1")
    again = cache.get("acme", "m1")

    assert first is again
    assert len(loaded) == 1
    assert loaded[0].replace("\\", "/").endswith("models/acme/m1")


def test_the_model_cache_uses_the_active_model_when_no_name_is_given(db, tmp_path):
    with connect(db) as conn:
        activate_model(conn, "acme", "m1")
    cache = ModelCache(db, FakeClassifier, base_dir=tmp_path)

    assert cache.get("acme", None).folder.replace("\\", "/").endswith("models/acme/m1")
    with pytest.raises(ModelUnavailable, match="no active model"):
        cache.get("beta", None)


def test_the_model_cache_never_crosses_projects(db, tmp_path):
    cache = ModelCache(db, FakeClassifier, base_dir=tmp_path)

    with pytest.raises(ModelUnavailable, match="unknown model"):
        cache.get("acme", "other")


def test_a_model_that_cannot_load_is_unavailable(db, tmp_path):
    def broken(folder):
        raise OSError("no weights")

    cache = ModelCache(db, broken, base_dir=tmp_path)

    with pytest.raises(ModelUnavailable, match="cannot load"):
        cache.get("acme", "m1")


def test_the_model_cache_evicts_the_least_recently_used(db, tmp_path):
    from falco.storage.projects import register_model

    with connect(db) as conn:
        register_model(conn, "acme", "m2", "models/acme/m2")
    loaded = []
    cache = ModelCache(db, lambda f: loaded.append(f) or FakeClassifier(f), tmp_path, max_models=1)

    cache.get("acme", "m1")
    cache.get("acme", "m2")
    cache.get("acme", "m1")

    assert len(loaded) == 3
