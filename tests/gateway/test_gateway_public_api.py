"""The public data plane: /v1/endpoints/{slug}, /v1/requests/{id} and /v1/endpoints."""

import threading
import time

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from falco.adk.domain import InvalidRequest, ProviderError
from falco.gateway.public_api import PublicGateway, create_public_router
from falco.gateway.ratelimit import RateLimiter


class FakeExecutor:
    """Answers {"echo": payload}; can block on an event or raise a scripted error."""

    def __init__(self):
        self.error: Exception | None = None
        self.gate: threading.Event | None = None
        self.calls = []

    def run(self, endpoint, payload):
        self.calls.append((endpoint.slug, payload))
        if self.gate is not None:
            self.gate.wait(5)
        if self.error is not None:
            raise self.error
        return {"echo": payload}


@pytest.fixture
def executor():
    return FakeExecutor()


@pytest.fixture
def runtime(db, executor, clock):
    gateway = PublicGateway(db, executor, limiter=RateLimiter(per_minute=1000), now=clock)
    yield gateway
    gateway.shutdown()


@pytest.fixture
def client(runtime):
    app = FastAPI()
    app.state.public_gateway = runtime
    app.include_router(create_public_router(), prefix="/v1")
    return TestClient(app)


@pytest.fixture
def token(acme, model_endpoint):
    model_endpoint(acme)
    _, raw = acme.create_token({"name": "ci"})
    return raw


def auth(raw):
    return {"Authorization": f"Bearer {raw}"}


def call(client, raw, slug="sentiment", body=None, **params):
    return client.post(
        f"/v1/endpoints/{slug}", json=body or {"state": "hi"}, headers=auth(raw), params=params
    )


def wait_for(client, raw, request_id, statuses=("succeeded", "failed")):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        body = client.get(f"/v1/requests/{request_id}", headers=auth(raw)).json()
        if body["status"] in statuses:
            return body
        time.sleep(0.02)
    raise AssertionError(f"request {request_id} never reached {statuses}")


# ---------- sync ----------


def test_a_sync_call_returns_the_result_and_logs_it(client, token, acme):
    response = call(client, token)

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "succeeded"
    assert body["result"] == {"echo": {"state": "hi"}}
    assert body["latency_ms"] >= 0
    logged = acme.get_request(body["request_id"])
    assert logged.status == "succeeded" and logged.http_status == 200
    assert logged.token_name == "ci"


def test_a_failed_sync_call_maps_the_error_and_logs_it(client, token, executor, acme):
    executor.error = ProviderError("the provider timed out")

    response = call(client, token)

    assert response.status_code == 502
    body = response.json()
    assert body["detail"] == "the provider timed out"
    logged = acme.get_request(body["request_id"])
    assert logged.status == "failed" and logged.http_status == 502


def test_an_invalid_payload_is_422(client, token, executor):
    executor.error = InvalidRequest("state is required")

    assert call(client, token).status_code == 422


def test_a_body_that_is_not_json_is_422(client, token):
    response = client.post("/v1/endpoints/sentiment", content=b"not json", headers=auth(token))

    assert response.status_code == 422


def test_an_unexpected_error_is_500_without_details(client, token, executor):
    executor.error = RuntimeError("secret internals")

    response = call(client, token)

    assert response.status_code == 500
    assert "secret" not in response.text


# ---------- auth ----------


@pytest.mark.parametrize(
    "headers",
    [{}, {"Authorization": "Basic abc"}, {"Authorization": "Bearer flk_00000000_" + "a" * 43}],
)
def test_missing_or_bad_tokens_are_401(client, token, headers, executor):
    response = client.post("/v1/endpoints/sentiment", json={"state": "x"}, headers=headers)

    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"
    assert executor.calls == []


def test_a_revoked_token_is_401(client, token, acme):
    acme.revoke_token(acme.list_tokens()[0].id)

    assert call(client, token).status_code == 401


def test_an_unknown_or_disabled_slug_is_404(client, token, acme):
    assert call(client, token, slug="missing").status_code == 404
    endpoint = acme.list_endpoints()[0]
    acme.update_endpoint(endpoint.id, {"enabled": False})

    assert call(client, token).status_code == 404


def test_an_endpoint_out_of_scope_is_403(client, acme, model_endpoint):
    first = model_endpoint(acme, slug="first")
    model_endpoint(acme, slug="second")
    _, raw = acme.create_token({"name": "scoped", "scopes": [first.id]})

    assert call(client, raw, slug="first").status_code == 200
    assert call(client, raw, slug="second").status_code == 403


def test_a_token_of_project_a_cannot_call_project_b(client, acme, beta, model_endpoint, executor):
    model_endpoint(beta, slug="theirs")
    _, raw = acme.create_token({"name": "ci"})

    assert call(client, raw, slug="theirs").status_code == 404
    assert executor.calls == []


def test_a_token_never_reads_another_projects_request(client, acme, beta, model_endpoint):
    model_endpoint(beta)
    _, theirs = beta.create_token({"name": "theirs"})
    request_id = call(client, theirs).json()["request_id"]
    _, mine = acme.create_token({"name": "mine"})

    response = client.get(f"/v1/requests/{request_id}", headers=auth(mine))

    assert response.status_code == 404


def test_the_raw_token_is_never_logged(client, token, acme, model_endpoint, caplog):
    endpoint = model_endpoint(acme, slug="logged", log_payloads=True)
    caplog.set_level("DEBUG")

    call(client, token, slug=endpoint.slug)
    rows = acme.list_requests()

    assert token not in caplog.text
    assert all(token not in str(row.public()) for row in rows)


# ---------- rate limit ----------


def test_past_the_rate_limit_calls_are_429(db, executor, clock, token):
    runtime = PublicGateway(db, executor, limiter=RateLimiter(per_minute=2), now=clock)
    app = FastAPI()
    app.state.public_gateway = runtime
    app.include_router(create_public_router(), prefix="/v1")
    client = TestClient(app)
    try:
        statuses = [call(client, token).status_code for _ in range(3)]
        response = call(client, token)
    finally:
        runtime.shutdown()

    assert statuses == [200, 200, 429]
    seconds = int(response.headers["retry-after"])
    assert seconds >= 1
    assert response.json()["detail"] == f"rate limit exceeded: retry in {seconds} s"


# ---------- async ----------


def test_an_async_call_is_queued_then_succeeds(client, token, executor):
    executor.gate = threading.Event()

    response = call(client, token, **{"async": "true"})

    assert response.status_code == 202
    body = response.json()
    assert body["status"] == "queued"
    assert response.headers["location"] == f"/v1/requests/{body['request_id']}"
    early = client.get(f"/v1/requests/{body['request_id']}", headers=auth(token)).json()
    assert early["status"] in ("queued", "running")
    executor.gate.set()
    done = wait_for(client, token, body["request_id"])
    assert done["status"] == "succeeded"
    assert done["result"] == {"echo": {"state": "hi"}}
    assert done["http_status"] == 200


def test_an_async_call_that_fails_reports_its_error(client, token, executor):
    executor.error = ProviderError("upstream down")

    request_id = call(client, token, **{"async": "true"}).json()["request_id"]
    done = wait_for(client, token, request_id)

    assert done["status"] == "failed"
    assert done["error"] == "upstream down"
    assert done["http_status"] == 502
    assert done["result"] is None


def test_a_full_queue_is_503(db, executor, clock, token):
    executor.gate = threading.Event()
    runtime = PublicGateway(
        db, executor, limiter=RateLimiter(per_minute=100), now=clock, workers=1, max_queue=1
    )
    app = FastAPI()
    app.state.public_gateway = runtime
    app.include_router(create_public_router(), prefix="/v1")
    client = TestClient(app)
    try:
        first = call(client, token, **{"async": "true"})
        second = call(client, token, **{"async": "true"})
    finally:
        executor.gate.set()
        runtime.shutdown()

    assert first.status_code == 202
    assert second.status_code == 503


# ---------- discovery ----------


def test_the_endpoint_list_shows_what_the_token_may_call(client, acme, model_endpoint):
    first = model_endpoint(acme, slug="first")
    model_endpoint(acme, slug="second")
    _, raw = acme.create_token({"name": "scoped", "scopes": [first.id]})

    response = client.get("/v1/endpoints", headers=auth(raw))

    assert response.status_code == 200
    assert [e["slug"] for e in response.json()["endpoints"]] == ["first"]
    assert response.json()["endpoints"][0]["kind"] == "model"


def test_old_requests_are_purged_when_the_gateway_starts(db, executor, clock, acme, model_endpoint):
    endpoint = model_endpoint(acme)
    acme.log_queued(endpoint, None, {})
    clock.advance(days=40)

    runtime = PublicGateway(db, executor, limiter=RateLimiter(per_minute=10), now=clock)
    try:
        assert runtime.purge_all() == 1
    finally:
        runtime.shutdown()
