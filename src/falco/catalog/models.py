"""The curated model catalog: which model ids the Studio offers per kind and provider.

Pure data and helpers, no I/O. The first entry of every list is the default and always
matches the default the rest of Falco uses (the labelling teachers, the ADK embeddings
and ``falco train --base``). Live provider listings (``falco.catalog.live``) are merged
after the curated entries; the CLI and the ADK API still accept any model string.
"""

from falco.adk.adapters.providers import EMBEDDING_PROVIDERS
from falco.labelling.tag import DEFAULT_MODELS
from falco.labelling.teachers import PROVIDERS

KINDS = ("chat", "embedding", "encoder")

# Keep in sync with the ``--base`` default of falco/training/train.py (a test checks it).
DEFAULT_ENCODER = "microsoft/mdeberta-v3-base"


class UnknownModelKind(ValueError):
    """The kind is not one of ``KINDS``."""


class UnknownModelProvider(ValueError):
    """The provider is not offered for that kind."""


def _entries(*items: tuple[str, str]) -> tuple[dict, ...]:
    return tuple({"id": model_id, "label": label} for model_id, label in items)


_CHAT = {
    "anthropic": _entries(
        ("claude-sonnet-5", "Claude Sonnet 5"),
        ("claude-opus-5-5", "Claude Opus 5.5"),
        ("claude-haiku-5-5", "Claude Haiku 5.5"),
    ),
    "openai": _entries(
        ("gpt-5", "GPT-5"),
        ("gpt-5-mini", "GPT-5 mini"),
        ("gpt-5-nano", "GPT-5 nano"),
        ("gpt-4.1", "GPT-4.1"),
    ),
    "gemini": _entries(
        ("gemini-3.8-flash", "Gemini 3.8 Flash"),
        ("gemini-3.8-pro", "Gemini 3.8 Pro"),
    ),
    "openrouter": _entries(
        ("deepseek/deepseek-chat", "DeepSeek Chat"),
        ("anthropic/claude-sonnet-5", "Claude Sonnet 5 (OpenRouter)"),
        ("openai/gpt-5", "GPT-5 (OpenRouter)"),
        ("google/gemini-3.8-flash", "Gemini 3.8 Flash (OpenRouter)"),
        ("meta-llama/llama-3.3-70b-instruct", "Llama 3.3 70B Instruct"),
    ),
    "groq": _entries(
        ("openai/gpt-oss-20b", "GPT-OSS 20B"),
        ("openai/gpt-oss-120b", "GPT-OSS 120B"),
    ),
}

_EMBEDDING = {
    "local": _entries((EMBEDDING_PROVIDERS["local"], "Local hashing (no API)")),
    "openai": _entries(
        ("text-embedding-3-small", "Text Embedding 3 Small"),
        ("text-embedding-3-large", "Text Embedding 3 Large"),
    ),
    "gemini": _entries(("gemini-embedding-001", "Gemini Embedding 001")),
}

# Encoders loaded with transformers.AutoModel and pooled over last_hidden_state.
_ENCODER = _entries(
    (DEFAULT_ENCODER, "mDeBERTa v3 base (multilingual)"),
    ("FacebookAI/xlm-roberta-base", "XLM-RoBERTa base"),
    ("FacebookAI/xlm-roberta-large", "XLM-RoBERTa large"),
    ("intfloat/multilingual-e5-base", "Multilingual E5 base"),
    (
        "sentence-transformers/paraphrase-multilingual-mpnet-base-v2",
        "Paraphrase multilingual MPNet base v2",
    ),
    ("distilbert/distilbert-base-multilingual-cased", "DistilBERT multilingual (lighter)"),
)

_BY_PROVIDER = {"chat": _CHAT, "embedding": _EMBEDDING}
_DEFAULTS = {"chat": DEFAULT_MODELS, "embedding": EMBEDDING_PROVIDERS}


def _check_kind(kind: str) -> None:
    if kind not in KINDS:
        raise UnknownModelKind(f"unknown model kind {kind!r}, expected one of {KINDS}")


def providers_for(kind: str) -> tuple[str, ...]:
    """Providers offered for ``kind``; encoders have none."""
    _check_kind(kind)
    if kind == "chat":
        return tuple(PROVIDERS)
    if kind == "embedding":
        return tuple(EMBEDDING_PROVIDERS)
    return ()


def _check_provider(kind: str, provider: str | None) -> None:
    allowed = providers_for(kind)
    if allowed and provider not in allowed:
        raise UnknownModelProvider(
            f"unknown provider {provider!r} for {kind} models, expected one of {allowed}"
        )


def default_model(kind: str, provider: str | None = None) -> str:
    """The id Falco uses when no model is given (``provider`` is ignored for encoders)."""
    _check_kind(kind)
    _check_provider(kind, provider)
    if kind == "encoder":
        return DEFAULT_ENCODER
    assert provider is not None  # _check_provider requires one for chat and embedding models
    return _DEFAULTS[kind][provider]


def curated_models(kind: str, provider: str | None = None) -> list[dict]:
    """The curated ``{id, label}`` entries, default first."""
    default = default_model(kind, provider)
    entries = _ENCODER if kind == "encoder" else _BY_PROVIDER[kind].get(provider or "", ())
    items = [dict(entry) for entry in entries if entry["id"] != default]
    label = next((e["label"] for e in entries if e["id"] == default), default)
    return [{"id": default, "label": label}, *items]


def merge_models(kind: str, provider: str | None, live_ids: list[str] | None) -> list[dict]:
    """Default, then curated entries, then the remaining live ids sorted; deduped by id."""
    merged = [{**entry, "source": "catalog"} for entry in curated_models(kind, provider)]
    seen = {item["id"] for item in merged}
    for model_id in sorted(set(live_ids or ())):
        if model_id and model_id not in seen:
            merged.append({"id": model_id, "label": model_id, "source": "live"})
            seen.add(model_id)
    return merged
