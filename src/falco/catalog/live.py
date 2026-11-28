"""Live model listings from the providers' ``models.list()`` endpoints.

Only used to enrich the curated catalog: every failure (missing SDK, missing key,
network, timeout, auth) becomes ``(None, reason)``; nothing here raises or exits.
Results are cached in memory per (kind, provider) for ``CACHE_TTL`` seconds.
"""

import os
import threading
import time
from collections.abc import Callable, Mapping

from falco.labelling.teachers import OPENAI_PRESETS

CACHE_TTL = 600.0
TIMEOUT = 5.0
WARNING_MAX = 200

KEY_ENV = {
    "anthropic": "ANTHROPIC_API_KEY",
    "openai": "OPENAI_API_KEY",
    **{name: preset.key_env for name, preset in OPENAI_PRESETS.items()},
}
# Embedding providers with no remote listing (the local hashing embeddings).
NO_LIVE = {("embedding", "local")}
NOT_CHAT = (
    "embed",
    "tts",
    "whisper",
    "audio",
    "image",
    "dall-e",
    "moderation",
    "transcribe",
    "realtime",
)

Lister = Callable[[str, str], list[str]]


def list_provider_models(provider: str, api_key: str) -> list[str]:
    """Raw model ids of ``provider``; raises on any failure (``LiveCatalog`` catches)."""
    if provider == "anthropic":
        import anthropic

        client = anthropic.Anthropic(api_key=api_key, timeout=TIMEOUT, max_retries=0)
        return [model.id for model in client.models.list()]
    import openai

    preset = OPENAI_PRESETS.get(provider)
    base_url = preset.base_url if preset else None
    client = openai.OpenAI(api_key=api_key, base_url=base_url, timeout=TIMEOUT, max_retries=0)
    return [model.id for model in client.models.list()]


def filter_ids(kind: str, ids: list[str]) -> list[str]:
    """Keep the ids that fit ``kind``; strips the ``models/`` prefix Gemini returns."""
    kept = []
    for raw in ids:
        model_id = raw.removeprefix("models/")
        lowered = model_id.lower()
        if kind == "embedding" and "embed" in lowered:
            kept.append(model_id)
        elif kind == "chat" and not any(word in lowered for word in NOT_CHAT):
            kept.append(model_id)
    return kept


class LiveCatalog:
    """Cached, failure-proof live listings. ``lister``, ``environ`` and ``clock`` are injectable."""

    def __init__(
        self,
        lister: Lister | None = None,
        environ: Mapping[str, str] | None = None,
        clock: Callable[[], float] = time.monotonic,
        ttl: float = CACHE_TTL,
    ):
        self.lister = lister or list_provider_models
        self.environ = os.environ if environ is None else environ
        self.clock = clock
        self.ttl = ttl
        self._cache: dict[tuple[str, str], tuple[float, list[str]]] = {}
        self._lock = threading.Lock()

    def models(
        self, kind: str, provider: str | None, refresh: bool = False
    ) -> tuple[list[str] | None, str | None]:
        """``(ids, None)`` on success, ``(None, reason)`` on failure, ``(None, None)`` if n/a."""
        if kind == "encoder" or provider is None or (kind, provider) in NO_LIVE:
            return None, None
        key_env = KEY_ENV.get(provider)
        if key_env is None:
            return None, None
        api_key = self.environ.get(key_env)
        if not api_key:
            return None, f"{key_env} is not set: showing the curated catalog only"
        cache_key = (kind, provider)
        now = self.clock()
        with self._lock:
            cached = self._cache.get(cache_key)
        if cached and not refresh and now - cached[0] < self.ttl:
            return list(cached[1]), None
        try:
            ids = filter_ids(kind, list(self.lister(provider, api_key)))
        except BaseException as error:  # noqa: BLE001 - listing is best effort, never fatal
            if isinstance(error, KeyboardInterrupt):
                raise
            reason = str(error) or type(error).__name__
            return None, f"live listing failed: {reason}"[:WARNING_MAX]
        with self._lock:
            self._cache[cache_key] = (now, ids)
        return list(ids), None
