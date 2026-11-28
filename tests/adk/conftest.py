"""Fakes for FalcoADK: a scripted router model and a recording chat provider."""

import pytest
from cryptography.fernet import Fernet

from falco.adk.adapters.providers import HashingEmbeddings
from falco.adk.service import build_adk


class FakeRouter:
    """Answers each router call from a script: instructions -> {option text: probability}."""

    def __init__(self, script=None, confidence=0.9):
        self.script = script or {}
        self.confidence = confidence
        self.calls = []

    def choose(self, state, instructions, options):
        self.calls.append((state, instructions, list(options)))
        scripted = self.script.get(instructions)
        if scripted is None:
            share = 1.0 / len(options)
            return {option: share for option in options}, 0.0
        return {option: scripted.get(option, 0.0) for option in options}, self.confidence


class FakeChat:
    def __init__(self, answer="the answer"):
        self.answer = answer
        self.calls = []

    def generate(self, system, prompt, max_tokens):
        self.calls.append({"system": system, "prompt": prompt, "max_tokens": max_tokens})
        return self.answer


class Fakes:
    def __init__(self):
        self.router = FakeRouter()
        self.chat = FakeChat()
        self.chat_keys = []
        self.router_loaded = True

    def get_router(self):
        from falco.adk.domain import ModelUnavailable

        if not self.router_loaded:
            raise ModelUnavailable("no model loaded")
        return self.router

    def chat_factory(self, agent, api_key):
        self.chat_keys.append(api_key)
        return self.chat

    @staticmethod
    def embedder_factory(agent, api_key):
        return HashingEmbeddings()


@pytest.fixture
def fakes():
    return Fakes()


@pytest.fixture
def secret_key(monkeypatch):
    key = Fernet.generate_key().decode()
    monkeypatch.setenv("FALCO_SECRET_KEY", key)
    return key


@pytest.fixture
def adk(tmp_path, fakes, secret_key):
    return build_adk(
        tmp_path / "falco.db",
        "default",
        fakes.get_router,
        chat_factory=fakes.chat_factory,
        embedder_factory=fakes.embedder_factory,
    )
