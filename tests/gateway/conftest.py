"""Shared fixtures of the gateway tests: a database with two projects and their targets."""

from datetime import UTC, datetime, timedelta

import pytest

from falco.storage import repository as repo
from falco.storage.db import connect
from falco.storage.projects import create_project, register_model

AGENT = {
    "name": "billing",
    "description": "invoices and refunds",
    "provider": "openai",
    "model": "gpt-5",
}


class Clock:
    """A settable clock so expiry, retention and rate limits are deterministic."""

    def __init__(self, start: datetime | None = None):
        self.current = start or datetime(2026, 1, 1, 12, 0, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.current

    def advance(self, **delta) -> None:
        self.current += timedelta(**delta)


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def db(tmp_path):
    """acme and beta, each with a model, a question set and nothing else."""
    path = tmp_path / "falco.db"
    with connect(path) as conn:
        for project in ("acme", "beta"):
            create_project(conn, project)
            register_model(conn, project, "m1", f"models/{project}/m1")
            repo.save_question_set(
                conn, project, "default", {"angry": {"type": "noul", "instructions": "angry"}}
            )
    return path


@pytest.fixture
def make_gateway(db, clock):
    from falco.gateway.service import build_gateway

    def make(project: str, **kwargs):
        return build_gateway(db, project, now=clock, **kwargs)

    return make


@pytest.fixture
def acme(make_gateway):
    return make_gateway("acme")


@pytest.fixture
def beta(make_gateway):
    return make_gateway("beta")


@pytest.fixture
def authenticator(db, clock):
    from falco.gateway.service import build_authenticator

    return build_authenticator(db, now=clock)


@pytest.fixture
def model_endpoint():
    """Create a model endpoint (m1, question set "default") in a gateway."""

    def create(gateway, slug="sentiment", **overrides):
        data = {"slug": slug, "kind": "model", "target_id": "m1", "mode": "decide"}
        data["config"] = {"question_set": "default"}
        data.update(overrides)
        return gateway.create_endpoint(data)

    return create
