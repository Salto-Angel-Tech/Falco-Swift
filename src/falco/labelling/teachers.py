"""Teacher LLM backends used by tag.py.

A teacher is anything with ``complete(prompt, max_tokens) -> str``. Two adapters
cover practically every provider:

- ``anthropic``: the Claude Messages API.
- ``openai``: any OpenAI compatible Chat Completions endpoint (OpenAI, DeepSeek,
  Mistral, Together, Ollama, vLLM, LM Studio...), selected with ``base_url``.

On top of the OpenAI adapter, presets bundle a provider's URL and key variable
(see ``OPENAI_PRESETS``): ``gemini``, ``openrouter`` and ``groq``. Adding a
provider that speaks the OpenAI protocol is one new preset, not new code.

Adapters raise ``TransientError`` for failures worth retrying; ``ask`` owns the
retry loop so every backend behaves the same.
"""

import os
import random
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from dotenv import load_dotenv

try:
    import anthropic
except ModuleNotFoundError:
    anthropic = None

try:
    import openai
except ModuleNotFoundError:
    openai = None

GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/"
GEMINI_KEY_ENV = "GEMINI_API_KEY"
OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1/"
OPENROUTER_KEY_ENV = "OPENROUTER_API_KEY"
GROQ_BASE_URL = "https://api.groq.com/openai/v1/"
GROQ_KEY_ENV = "GROQ_API_KEY"


@dataclass(frozen=True)
class OpenAIPreset:
    """A hosted OpenAI compatible provider: where it lives and which key it reads."""

    label: str
    base_url: str
    key_env: str


OPENAI_PRESETS = {
    "gemini": OpenAIPreset("Gemini", GEMINI_BASE_URL, GEMINI_KEY_ENV),
    "openrouter": OpenAIPreset("OpenRouter", OPENROUTER_BASE_URL, OPENROUTER_KEY_ENV),
    "groq": OpenAIPreset("Groq", GROQ_BASE_URL, GROQ_KEY_ENV),
}

PROVIDERS = ("anthropic", "openai", *OPENAI_PRESETS)

ENV_FILE = Path.cwd() / ".env"


def load_environment() -> None:
    """Load project-local environment variables without replacing exported values."""
    load_dotenv(ENV_FILE)


load_environment()


class TransientError(Exception):
    """A failure worth retrying: rate limit, timeout, connection or 5xx."""


class Teacher(Protocol):
    def complete(self, prompt: str, max_tokens: int) -> str: ...


def _classify(error, sdk):
    """Wrap retryable SDK errors in TransientError; return everything else untouched."""
    if isinstance(error, (sdk.RateLimitError, sdk.APIConnectionError, sdk.APITimeoutError)):
        return TransientError(f"{type(error).__name__}: {error}")
    if isinstance(error, sdk.APIStatusError) and error.status_code >= 500:
        return TransientError(f"{type(error).__name__}: {error}")
    return error  # bad request, auth, missing model: retrying will not help


def _call(sdk, create, **kwargs):
    """Run one SDK request, translating its retryable errors into TransientError."""
    try:
        return create(**kwargs)
    except Exception as error:
        if sdk is None:
            raise
        raise _classify(error, sdk) from error


def _user_message(prompt: str) -> list[dict]:
    return [{"role": "user", "content": prompt}]


class AnthropicTeacher:
    def __init__(self, client, model: str, effort: str | None = None):
        self.client = client
        self.model = model
        self.effort = effort

    def complete(self, prompt: str, max_tokens: int) -> str:
        kwargs = {"model": self.model, "max_tokens": max_tokens, "messages": _user_message(prompt)}
        if self.effort:
            kwargs["output_config"] = {"effort": self.effort}
        response = _call(anthropic, self.client.messages.create, **kwargs)
        if response.stop_reason == "refusal":
            raise RuntimeError(f"teacher declined the request: {response.stop_details}")
        if response.stop_reason == "max_tokens":
            raise RuntimeError(f"reply truncated at max_tokens={max_tokens}")
        return "".join(b.text for b in response.content if b.type == "text")


class OpenAICompatibleTeacher:
    def __init__(
        self, client, model: str, effort: str | None = None, max_tokens_param: str = "max_tokens"
    ):
        self.client = client
        self.model = model
        self.effort = effort
        self.max_tokens_param = max_tokens_param

    def complete(self, prompt: str, max_tokens: int) -> str:
        kwargs = {
            "model": self.model,
            "messages": _user_message(prompt),
            self.max_tokens_param: max_tokens,
        }
        if self.effort:
            kwargs["reasoning_effort"] = self.effort
        response = _call(openai, self.client.chat.completions.create, **kwargs)
        choice = response.choices[0]
        if getattr(choice.message, "refusal", None):
            raise RuntimeError(f"teacher declined the request: {choice.message.refusal}")
        if choice.finish_reason == "content_filter":
            raise RuntimeError("teacher declined the request: content_filter")
        if choice.finish_reason == "length":
            raise RuntimeError(f"reply truncated at {self.max_tokens_param}={max_tokens}")
        return choice.message.content or ""


def ask(teacher: Teacher, prompt: str, max_tokens: int, attempts: int = 4) -> str:
    """One teacher call. Retries transient failures only; other errors surface immediately."""
    if attempts < 1:
        raise ValueError(f"attempts must be at least 1, got {attempts}")
    for attempt in range(attempts):
        try:
            return teacher.complete(prompt, max_tokens)
        except TransientError as error:
            if attempt == attempts - 1:
                raise RuntimeError(f"the teacher failed {attempts} times") from error
            delay = 2**attempt + random.random()
            print(f"  warning: {error}, retrying in {delay:.0f}s")
            time.sleep(delay)


def _resolve_preset(
    preset: OpenAIPreset, base_url: str | None, api_key: str | None
) -> tuple[str, str]:
    """Fill in the preset's URL and key; explicit arguments always win."""
    api_key = api_key or os.environ.get(preset.key_env)
    if not api_key:
        raise SystemExit(f"set {preset.key_env} or pass --api-key-env for {preset.label}")
    return base_url or preset.base_url, api_key


def _build_anthropic(model, base_url, api_key, effort, max_retries) -> Teacher:
    if anthropic is None:
        raise SystemExit("the anthropic package is not installed: pip install anthropic")
    client = anthropic.Anthropic(api_key=api_key, base_url=base_url, max_retries=max_retries)
    return AnthropicTeacher(client, model, effort)


def _build_openai_compatible(model, base_url, api_key, effort, max_retries) -> Teacher:
    if openai is None:
        raise SystemExit("the openai package is not installed: pip install 'falco[openai]'")
    # Local servers (Ollama, vLLM, LM Studio) accept any key but the SDK demands one.
    if api_key is None and base_url and not os.environ.get("OPENAI_API_KEY"):
        api_key = "not-needed"
    client = openai.OpenAI(api_key=api_key, base_url=base_url, max_retries=max_retries)
    # Official OpenAI reasoning models reject max_tokens; most compatible servers
    # only understand max_tokens.
    param = "max_tokens" if base_url else "max_completion_tokens"
    return OpenAICompatibleTeacher(client, model, effort, max_tokens_param=param)


def build_teacher(
    provider: str,
    model: str,
    *,
    base_url: str | None = None,
    api_key: str | None = None,
    effort: str | None = None,
    max_retries: int = 3,
) -> Teacher:
    """Create the teacher for a provider. ``api_key`` falls back to the SDK's env variable."""
    if provider == "anthropic":
        return _build_anthropic(model, base_url, api_key, effort, max_retries)
    if provider in OPENAI_PRESETS:
        base_url, api_key = _resolve_preset(OPENAI_PRESETS[provider], base_url, api_key)
    elif provider != "openai":
        raise ValueError(f"unknown provider {provider!r}, expected one of {PROVIDERS}")
    return _build_openai_compatible(model, base_url, api_key, effort, max_retries)
