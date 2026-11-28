"""The curated model catalog: providers per kind, defaults that match the rest of Falco."""

import re
from pathlib import Path

import pytest

from falco.adk.adapters.providers import EMBEDDING_PROVIDERS
from falco.catalog import (
    KINDS,
    UnknownModelKind,
    UnknownModelProvider,
    curated_models,
    default_model,
    merge_models,
    providers_for,
)
from falco.labelling.tag import DEFAULT_MODELS
from falco.labelling.teachers import PROVIDERS

TRAIN = Path(__file__).resolve().parents[2] / "src" / "falco" / "training" / "train.py"


def train_base_default() -> str:
    source = TRAIN.read_text(encoding="utf-8")
    match = re.search(r'"--base",\s*default="([^"]+)"', source)
    assert match, "could not find the --base default in train.py"
    return match.group(1)


def test_kinds():
    assert KINDS == ("chat", "embedding", "encoder")


def test_chat_providers_are_the_teacher_providers():
    assert providers_for("chat") == tuple(PROVIDERS)


def test_embedding_providers_are_the_adk_embedding_providers():
    assert providers_for("embedding") == tuple(EMBEDDING_PROVIDERS)


def test_encoder_has_no_providers():
    assert providers_for("encoder") == ()


@pytest.mark.parametrize("provider", PROVIDERS)
def test_chat_default_matches_the_labelling_default(provider):
    assert default_model("chat", provider) == DEFAULT_MODELS[provider]
    assert curated_models("chat", provider)[0]["id"] == DEFAULT_MODELS[provider]


@pytest.mark.parametrize("provider", list(EMBEDDING_PROVIDERS))
def test_embedding_default_matches_the_adk_default(provider):
    assert default_model("embedding", provider) == EMBEDDING_PROVIDERS[provider]
    assert curated_models("embedding", provider)[0]["id"] == EMBEDDING_PROVIDERS[provider]


def test_encoder_default_matches_the_train_default_and_ignores_provider():
    assert default_model("encoder") == train_base_default()
    assert default_model("encoder", "anything") == train_base_default()
    assert curated_models("encoder")[0]["id"] == train_base_default()
    assert "FacebookAI/xlm-roberta-base" in {m["id"] for m in curated_models("encoder")}


def test_entries_have_unique_ids_and_labels():
    for kind in KINDS:
        for provider in providers_for(kind) or (None,):
            entries = curated_models(kind, provider)
            ids = [entry["id"] for entry in entries]
            assert len(ids) == len(set(ids)) >= 1
            assert all(entry["label"] for entry in entries)


def test_unknown_kind_and_provider_raise():
    with pytest.raises(UnknownModelKind):
        default_model("vision", "openai")
    with pytest.raises(UnknownModelProvider):
        curated_models("chat", "nope")
    with pytest.raises(UnknownModelProvider):
        curated_models("chat", None)
    with pytest.raises(UnknownModelProvider):
        curated_models("embedding", "anthropic")


def test_merge_puts_default_then_curated_then_sorted_live_ids_without_duplicates():
    curated = [entry["id"] for entry in curated_models("chat", "openai")]
    live = ["zeta-model", curated[1], "alpha-model", "alpha-model"]

    merged = merge_models("chat", "openai", live)

    ids = [item["id"] for item in merged]
    assert ids[: len(curated)] == curated
    assert ids[len(curated) :] == ["alpha-model", "zeta-model"]
    assert {item["source"] for item in merged[: len(curated)]} == {"catalog"}
    assert merged[-1] == {"id": "zeta-model", "label": "zeta-model", "source": "live"}


def test_merge_without_live_ids_returns_the_curated_list():
    merged = merge_models("encoder", None, None)

    assert [item["id"] for item in merged] == [e["id"] for e in curated_models("encoder")]
    assert all(item["source"] == "catalog" for item in merged)


def test_groq_defaults_to_gpt_oss_120b():
    assert default_model("chat", "groq") == "openai/gpt-oss-120b"


def test_groq_catalog_drops_the_retired_llama_models():
    ids = [entry["id"] for entry in curated_models("chat", "groq")]
    assert ids[0] == "openai/gpt-oss-120b"
    assert "llama-3.1-8b-instant" not in ids
    assert "llama-3.3-70b-versatile" not in ids
