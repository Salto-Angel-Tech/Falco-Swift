"""Chat and embedding adapters for FalcoADK agents.

Chat reuses the teacher adapters (``falco.labelling.teachers``). Embeddings come from
any OpenAI compatible endpoint (OpenAI, Gemini) or from ``HashingEmbeddings``, a local,
dependency-free fallback that is the default. None of these ever raise SystemExit:
server paths get a ``ProviderError`` instead.
"""

import hashlib
import math
import os
import re

from falco.adk.domain import Agent, InvalidRequest, ProviderError
from falco.labelling.teachers import (
    GEMINI_BASE_URL,
    OPENAI_PRESETS,
    PROVIDERS,
    Teacher,
    ask,
    build_teacher,
)

try:
    import openai
except ModuleNotFoundError:  # pragma: no cover - optional extra
    openai = None

LOCAL_EMBEDDING_MODEL = "hashing-512"
EMBEDDING_PROVIDERS = {
    "local": LOCAL_EMBEDDING_MODEL,
    "openai": "text-embedding-3-small",
    "gemini": "gemini-embedding-001",
}
EMBEDDING_KEY_ENV = {"openai": "OPENAI_API_KEY", "gemini": OPENAI_PRESETS["gemini"].key_env}
EMBEDDING_BATCH = 96
CHAT_ATTEMPTS = 2
_WORDS = re.compile(r"\w+", re.UNICODE)


def default_key_env(provider: str) -> str | None:
    """The environment variable a chat provider's SDK reads by default."""
    if provider in OPENAI_PRESETS:
        return OPENAI_PRESETS[provider].key_env
    return {"anthropic": "ANTHROPIC_API_KEY", "openai": "OPENAI_API_KEY"}.get(provider)


def embedder_key(agent: Agent) -> str:
    """Identifies the embedding space: chunks embedded by another one are not comparable."""
    model = agent.embedding_model or EMBEDDING_PROVIDERS.get(agent.embedding_provider, "")
    return f"{agent.embedding_provider}:{model}"


# ---------- chat ----------


class TeacherChatProvider:
    """A teacher (``complete(prompt, max_tokens)``) used as a chat model with a system prompt."""

    def __init__(self, teacher: Teacher, attempts: int = CHAT_ATTEMPTS):
        self.teacher = teacher
        self.attempts = attempts

    def generate(self, system: str, prompt: str, max_tokens: int) -> str:
        full = f"<system>\n{system.strip()}\n</system>\n\n{prompt}" if system.strip() else prompt
        try:
            return ask(self.teacher, full, max_tokens, attempts=self.attempts)
        except (Exception, SystemExit) as error:
            raise ProviderError(f"chat provider failed: {type(error).__name__}: {error}") from error


def build_chat_provider(agent: Agent, api_key: str | None) -> TeacherChatProvider:
    if agent.provider not in PROVIDERS:
        raise InvalidRequest(f"unknown provider {agent.provider!r}, expected one of {PROVIDERS}")
    try:
        teacher = build_teacher(
            agent.provider, agent.model, base_url=agent.base_url, api_key=api_key, max_retries=1
        )
    except (Exception, SystemExit) as error:
        raise ProviderError(
            f"cannot create the {agent.provider} client for agent {agent.name!r}: {error}"
        ) from error
    return TeacherChatProvider(teacher)


# ---------- embeddings ----------


class HashingEmbeddings:
    """Feature hashing of lowercase word unigrams and bigrams, L2 normalised.

    Deterministic and offline: good enough for keyword-heavy knowledge bases and tests.
    """

    def __init__(self, dim: int = 512):
        if dim < 1:
            raise ValueError(f"dim must be positive, got {dim}")
        self.dim = dim

    def _vector(self, text: str) -> list[float]:
        words = _WORDS.findall(text.lower())
        features = words + [f"{a} {b}" for a, b in zip(words, words[1:], strict=False)]
        vector = [0.0] * self.dim
        for feature in features:
            digest = hashlib.blake2b(feature.encode("utf-8"), digest_size=8).digest()
            value = int.from_bytes(digest, "little")
            sign = 1.0 if value & 1 else -1.0
            vector[(value >> 1) % self.dim] += sign
        norm = math.sqrt(sum(v * v for v in vector))
        return [v / norm for v in vector] if norm else vector

    def embed(self, texts: list[str]) -> list[list[float]]:
        return [self._vector(text) for text in texts]


class OpenAICompatibleEmbeddings:
    """``client.embeddings.create`` of the openai SDK (OpenAI, Gemini's OpenAI endpoint...)."""

    def __init__(self, client, model: str, batch_size: int = EMBEDDING_BATCH):
        self.client = client
        self.model = model
        self.batch_size = batch_size

    def embed(self, texts: list[str]) -> list[list[float]]:
        vectors: list[list[float]] = []
        for start in range(0, len(texts), self.batch_size):
            batch = texts[start : start + self.batch_size]
            try:
                response = self.client.embeddings.create(model=self.model, input=batch)
            except Exception as error:
                raise ProviderError(
                    f"embedding provider failed: {type(error).__name__}: {error}"
                ) from error
            data = sorted(response.data, key=lambda item: item.index)
            vectors.extend([list(item.embedding) for item in data])
        if len(vectors) != len(texts):
            raise ProviderError(f"expected {len(texts)} embeddings, got {len(vectors)}")
        return vectors


def build_embedder(agent: Agent, api_key: str | None):
    """The agent's embedder. ``api_key`` is used only for a remote embedding provider."""
    provider = agent.embedding_provider
    if provider == "anthropic":
        raise InvalidRequest(
            "Anthropic has no embeddings API: use embedding_provider 'local', 'openai' or 'gemini'"
        )
    if provider not in EMBEDDING_PROVIDERS:
        raise InvalidRequest(
            f"unknown embedding provider {provider!r}, expected one of {list(EMBEDDING_PROVIDERS)}"
        )
    if provider == "local":
        return HashingEmbeddings()
    if openai is None:
        raise ProviderError("the openai package is not installed: pip install 'falco[openai]'")
    api_key = api_key or os.environ.get(EMBEDDING_KEY_ENV[provider])
    if not api_key:
        raise ProviderError(
            f"no API key for {provider} embeddings: set one on the agent or "
            f"{EMBEDDING_KEY_ENV[provider]}"
        )
    base_url = GEMINI_BASE_URL if provider == "gemini" else None
    try:
        client = openai.OpenAI(api_key=api_key, base_url=base_url, max_retries=2)
    except Exception as error:
        raise ProviderError(f"cannot create the {provider} embeddings client: {error}") from error
    return OpenAICompatibleEmbeddings(
        client, agent.embedding_model or EMBEDDING_PROVIDERS[provider]
    )
