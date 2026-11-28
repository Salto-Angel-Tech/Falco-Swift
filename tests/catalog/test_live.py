"""Live model listings: filtered per kind, cached with a TTL, never raising."""

from falco.catalog.live import LiveCatalog, filter_ids


class FakeClock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


class FakeLister:
    def __init__(self, ids=None, error=None):
        self.ids = ids or []
        self.error = error
        self.calls = []

    def __call__(self, provider, api_key):
        self.calls.append((provider, api_key))
        if self.error:
            raise self.error
        return list(self.ids)


ENV = {
    "OPENAI_API_KEY": "sk-openai",
    "ANTHROPIC_API_KEY": "sk-ant",
    "GEMINI_API_KEY": "g-key",
    "OPENROUTER_API_KEY": "or-key",
    "GROQ_API_KEY": "groq-key",
}
OPENAI_IDS = [
    "gpt-5",
    "text-embedding-3-small",
    "tts-1",
    "whisper-1",
    "dall-e-3",
    "gpt-image-1",
    "omni-moderation-latest",
    "gpt-4o-transcribe",
    "gpt-4o-realtime-preview",
    "gpt-4o-audio-preview",
    "gpt-5-mini",
]


def make(lister, env=ENV, clock=None):
    return LiveCatalog(lister=lister, environ=env, clock=clock or FakeClock())


def test_filter_ids_keeps_chat_models_for_chat():
    assert filter_ids("chat", OPENAI_IDS) == ["gpt-5", "gpt-5-mini"]


def test_filter_ids_keeps_embeddings_and_strips_the_gemini_prefix():
    ids = ["models/gemini-embedding-001", "models/gemini-3.8-flash", "text-embedding-3-large"]

    assert filter_ids("embedding", ids) == ["gemini-embedding-001", "text-embedding-3-large"]
    assert filter_ids("chat", ids) == ["gemini-3.8-flash"]


def test_lists_with_the_provider_key_and_filters_by_kind():
    lister = FakeLister(OPENAI_IDS)

    ids, warning = make(lister).models("chat", "openai")

    assert ids == ["gpt-5", "gpt-5-mini"]
    assert warning is None
    assert lister.calls == [("openai", "sk-openai")]


def test_preset_providers_read_their_own_key():
    lister = FakeLister(["llama-3.3-70b-versatile"])

    make(lister).models("chat", "groq")
    make(lister).models("embedding", "gemini")
    make(lister).models("chat", "anthropic")

    assert lister.calls == [("groq", "groq-key"), ("gemini", "g-key"), ("anthropic", "sk-ant")]


def test_missing_key_returns_none_and_a_warning_without_calling():
    lister = FakeLister(OPENAI_IDS)

    ids, warning = make(lister, env={}).models("chat", "openai")

    assert ids is None
    assert "OPENAI_API_KEY" in warning
    assert lister.calls == []


def test_local_embeddings_and_encoders_have_no_live_listing():
    lister = FakeLister(OPENAI_IDS)
    catalog = make(lister)

    assert catalog.models("embedding", "local") == (None, None)
    assert catalog.models("encoder", None) == (None, None)
    assert lister.calls == []


def test_failures_return_none_and_a_short_reason():
    catalog = make(FakeLister(error=RuntimeError("401 invalid api key")))

    ids, warning = catalog.models("chat", "openai")

    assert ids is None
    assert "401 invalid api key" in warning


def test_system_exit_from_a_lister_is_swallowed_too():
    ids, warning = make(FakeLister(error=SystemExit("boom"))).models("chat", "openai")

    assert ids is None
    assert warning


def test_results_are_cached_per_kind_and_provider_for_ten_minutes():
    clock = FakeClock()
    lister = FakeLister(OPENAI_IDS)
    catalog = make(lister, clock=clock)

    catalog.models("chat", "openai")
    catalog.models("chat", "openai")
    catalog.models("embedding", "openai")
    assert len(lister.calls) == 2

    clock.now += 599
    catalog.models("chat", "openai")
    assert len(lister.calls) == 2

    clock.now += 2
    catalog.models("chat", "openai")
    assert len(lister.calls) == 3


def test_refresh_bypasses_the_cache():
    lister = FakeLister(OPENAI_IDS)
    catalog = make(lister)

    catalog.models("chat", "openai")
    catalog.models("chat", "openai", refresh=True)

    assert len(lister.calls) == 2


def test_failures_are_not_cached():
    lister = FakeLister(error=TimeoutError("timed out"))
    catalog = make(lister)

    catalog.models("chat", "openai")
    lister.error = None
    lister.ids = ["gpt-5"]

    assert catalog.models("chat", "openai") == (["gpt-5"], None)
