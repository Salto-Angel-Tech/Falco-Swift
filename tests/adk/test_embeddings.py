import math
from types import SimpleNamespace

import pytest

from falco.adk.adapters.providers import (
    HashingEmbeddings,
    OpenAICompatibleEmbeddings,
    TeacherChatProvider,
    build_embedder,
)
from falco.adk.domain import Agent, InvalidRequest, ProviderError


def cosine(a, b):
    return sum(x * y for x, y in zip(a, b, strict=True))


def make_agent(**overrides):
    fields = {
        "id": "a1",
        "name": "billing",
        "description": "billing questions",
        "provider": "openai",
        "model": "gpt-5",
    }
    return Agent(**{**fields, **overrides})


def test_hashing_embeddings_are_deterministic_and_normalised():
    embedder = HashingEmbeddings()

    first, again = embedder.embed(["Refund my invoice"]), embedder.embed(["Refund my invoice"])

    assert first == again
    assert len(first[0]) == 512
    assert math.isclose(math.sqrt(sum(v * v for v in first[0])), 1.0, rel_tol=1e-6)


def test_hashing_embeddings_rank_similar_text_higher():
    embedder = HashingEmbeddings()
    query, near, far = embedder.embed(
        ["refund my invoice", "how do I get a refund for an invoice", "the server is down"]
    )

    assert cosine(query, near) > cosine(query, far)


def test_empty_text_embeds_to_zeros():
    assert HashingEmbeddings(dim=8).embed([""]) == [[0.0] * 8]


def test_openai_embeddings_keep_the_input_order():
    data = [
        SimpleNamespace(index=1, embedding=[0.0, 1.0]),
        SimpleNamespace(index=0, embedding=[1.0]),
    ]
    calls = []

    def create(**kwargs):
        calls.append(kwargs)
        return SimpleNamespace(data=data)

    client = SimpleNamespace(embeddings=SimpleNamespace(create=create))

    vectors = OpenAICompatibleEmbeddings(client, "text-embedding-3-small").embed(["a", "b"])

    assert vectors == [[1.0], [0.0, 1.0]]
    assert calls == [{"model": "text-embedding-3-small", "input": ["a", "b"]}]


def test_openai_embedding_failures_become_provider_errors():
    def create(**kwargs):
        raise RuntimeError("boom")

    client = SimpleNamespace(embeddings=SimpleNamespace(create=create))

    with pytest.raises(ProviderError):
        OpenAICompatibleEmbeddings(client, "m").embed(["a"])


def test_local_embedder_is_the_default():
    assert isinstance(build_embedder(make_agent(), None), HashingEmbeddings)


def test_anthropic_has_no_embeddings():
    with pytest.raises(InvalidRequest, match="Anthropic"):
        build_embedder(make_agent(embedding_provider="anthropic"), "key")


def test_chat_provider_prepends_the_system_prompt():
    prompts = []

    class Teacher:
        def complete(self, prompt, max_tokens):
            prompts.append((prompt, max_tokens))
            return "answer"

    answer = TeacherChatProvider(Teacher()).generate("be nice", "what?", 50)

    assert answer == "answer"
    assert prompts[0][1] == 50
    assert prompts[0][0].index("be nice") < prompts[0][0].index("what?")


def test_chat_provider_failures_become_provider_errors():
    class Teacher:
        def complete(self, prompt, max_tokens):
            raise RuntimeError("bad request")

    with pytest.raises(ProviderError, match="bad request"):
        TeacherChatProvider(Teacher()).generate("s", "p", 10)
