"""The Gateway service: endpoints, tokens, authorization and the request log."""

import pytest

from falco.adk.domain import Conflict, InvalidRequest, NotFound
from falco.gateway.domain import Forbidden, Unauthorized

# ---------- endpoints ----------


def test_an_endpoint_is_created_for_an_existing_model(acme, model_endpoint):
    endpoint = model_endpoint(acme)

    assert endpoint.slug == "sentiment"
    assert endpoint.kind == "model" and endpoint.mode == "decide"
    assert endpoint.enabled is True and endpoint.log_payloads is False
    assert endpoint.config == {"question_set": "default"}
    assert [e.id for e in acme.list_endpoints()] == [endpoint.id]


@pytest.mark.parametrize(
    "overrides, message",
    [
        ({"target_id": "missing"}, "unknown model"),
        ({"kind": "robot"}, "kind"),
        ({"mode": "ask"}, "mode"),
        ({"slug": "Bad Slug!"}, "slug"),
        ({"slug": ""}, "slug"),
        ({"config": {"question_set": "nope"}}, "question set"),
    ],
)
def test_an_invalid_endpoint_is_rejected(acme, model_endpoint, overrides, message):
    with pytest.raises(InvalidRequest, match=message):
        model_endpoint(acme, **overrides)


def test_agent_and_graph_targets_must_exist_in_the_project(acme):
    with pytest.raises(InvalidRequest, match="unknown agent"):
        acme.create_endpoint({"slug": "a", "kind": "agent", "target_id": "x", "mode": "ask"})
    with pytest.raises(InvalidRequest, match="unknown graph"):
        acme.create_endpoint({"slug": "g", "kind": "graph", "target_id": "x", "mode": "route"})


def test_slugs_are_unique_per_project(acme, beta, model_endpoint):
    model_endpoint(acme)
    model_endpoint(beta)  # another project may reuse it

    with pytest.raises(Conflict):
        model_endpoint(acme)


def test_an_endpoint_can_be_disabled_and_its_logging_toggled(acme, model_endpoint):
    endpoint = model_endpoint(acme)

    updated = acme.update_endpoint(endpoint.id, {"enabled": False, "log_payloads": True})

    assert updated.enabled is False and updated.log_payloads is True
    assert acme.get_endpoint(endpoint.id).enabled is False


def test_an_endpoint_can_be_deleted(acme, model_endpoint):
    endpoint = model_endpoint(acme)

    acme.delete_endpoint(endpoint.id)

    assert acme.list_endpoints() == []
    with pytest.raises(NotFound):
        acme.get_endpoint(endpoint.id)


# ---------- tokens ----------


def test_a_token_is_shown_once_and_only_its_hash_is_stored(acme, db):
    from falco.storage.db import connect

    token, raw = acme.create_token({"name": "ci"})

    with connect(db) as conn:
        row = dict(conn.execute("SELECT * FROM gateway_tokens").fetchone())
    assert raw not in str(row.values())
    assert row["prefix"] == token.prefix
    assert [t.id for t in acme.list_tokens()] == [token.id]
    assert token.scopes == ["*"]


def test_a_token_can_expire_after_some_days(acme, clock):
    token, _ = acme.create_token({"name": "ci", "expires_in_days": 30})

    assert token.expires_at.startswith("2026-01-31")


def test_a_token_name_is_required(acme):
    with pytest.raises(InvalidRequest, match="name"):
        acme.create_token({"name": " "})


def test_token_scopes_must_be_endpoints_of_the_project(acme, beta, model_endpoint):
    theirs = model_endpoint(beta)

    with pytest.raises(InvalidRequest, match="unknown endpoint"):
        acme.create_token({"name": "ci", "scopes": [theirs.id]})


@pytest.mark.parametrize("days", [0, -1, 3651, "30", True])
def test_token_expiry_must_be_a_sensible_number_of_days(acme, days):
    with pytest.raises(InvalidRequest, match="expires_in_days"):
        acme.create_token({"name": "ci", "expires_in_days": days})


# ---------- authentication and authorization ----------


def test_a_valid_token_authenticates_and_records_its_last_use(acme, authenticator, clock):
    token, raw = acme.create_token({"name": "ci"})

    found = authenticator.authenticate(f"{raw}")

    assert found.id == token.id and found.project_id == "acme"
    assert acme.list_tokens()[0].last_used_at is not None


@pytest.mark.parametrize("raw", [None, "", "Bearer x", "flk_00000000_" + "a" * 43])
def test_unknown_or_malformed_tokens_are_unauthorized(authenticator, raw):
    with pytest.raises(Unauthorized):
        authenticator.authenticate(raw)


def test_a_token_with_the_right_prefix_but_wrong_secret_is_unauthorized(acme, authenticator):
    _, raw = acme.create_token({"name": "ci"})
    forged = raw[:-4] + ("aaaa" if not raw.endswith("aaaa") else "bbbb")

    with pytest.raises(Unauthorized):
        authenticator.authenticate(forged)


def test_a_revoked_token_is_unauthorized(acme, authenticator):
    token, raw = acme.create_token({"name": "ci"})

    acme.revoke_token(token.id)

    with pytest.raises(Unauthorized, match="revoked"):
        authenticator.authenticate(raw)


def test_an_expired_token_is_unauthorized(acme, authenticator, clock):
    _, raw = acme.create_token({"name": "ci", "expires_in_days": 1})
    clock.advance(days=1, seconds=1)

    with pytest.raises(Unauthorized, match="expired"):
        authenticator.authenticate(raw)


def test_a_token_reaches_an_enabled_endpoint_by_slug(acme, model_endpoint):
    endpoint = model_endpoint(acme)
    token, _ = acme.create_token({"name": "ci"})

    assert acme.authorize(token, "sentiment").id == endpoint.id


def test_a_disabled_or_missing_endpoint_is_not_found(acme, model_endpoint):
    endpoint = model_endpoint(acme)
    token, _ = acme.create_token({"name": "ci"})
    acme.update_endpoint(endpoint.id, {"enabled": False})

    with pytest.raises(NotFound):
        acme.authorize(token, "sentiment")
    with pytest.raises(NotFound):
        acme.authorize(token, "missing")


def test_a_scoped_token_is_forbidden_on_other_endpoints(acme, model_endpoint):
    first = model_endpoint(acme, slug="first")
    model_endpoint(acme, slug="second")
    token, _ = acme.create_token({"name": "ci", "scopes": [first.id]})

    assert acme.authorize(token, "first").id == first.id
    with pytest.raises(Forbidden):
        acme.authorize(token, "second")


def test_callable_endpoints_are_the_enabled_ones_in_scope(acme, model_endpoint):
    first = model_endpoint(acme, slug="first")
    second = model_endpoint(acme, slug="second")
    model_endpoint(acme, slug="third")
    acme.update_endpoint(second.id, {"enabled": False})
    token, _ = acme.create_token({"name": "ci", "scopes": [first.id, second.id]})

    assert [e.slug for e in acme.callable_endpoints(token)] == ["first"]


# ---------- request log ----------


def test_a_request_moves_from_queued_to_succeeded(acme, model_endpoint, clock):
    endpoint = model_endpoint(acme)
    token, _ = acme.create_token({"name": "ci"})

    request = acme.log_queued(endpoint, token, {"state": "hi"}, is_async=True)
    assert request.status == "queued"
    acme.log_running(request.id)
    assert acme.get_request(request.id).status == "running"
    clock.advance(seconds=1)
    done = acme.log_finished(request.id, http_status=200, result={"angry": 0.1}, latency_ms=12.5)

    assert done.status == "succeeded" and done.http_status == 200
    assert done.latency_ms == 12.5 and done.finished_at is not None
    assert done.result == {"angry": 0.1}  # async results are kept so the client can poll


def test_a_failed_request_keeps_its_error(acme, model_endpoint):
    endpoint = model_endpoint(acme)
    request = acme.log_queued(endpoint, None, {"state": "hi"})

    done = acme.log_finished(request.id, http_status=422, error="state is required")

    assert done.status == "failed" and done.error == "state is required"


def test_payload_previews_are_off_by_default(acme, model_endpoint):
    endpoint = model_endpoint(acme)

    request = acme.log_queued(endpoint, None, {"state": "secret text"})
    done = acme.log_finished(request.id, http_status=200, result={"answer": "secret answer"})

    assert done.input_preview is None and done.output_preview is None
    assert done.result is None  # a sync result is returned inline, never stored


def test_payload_previews_are_opt_in_and_truncated(acme, model_endpoint):
    endpoint = model_endpoint(acme, log_payloads=True)

    request = acme.log_queued(endpoint, None, {"state": "x" * 5000})
    done = acme.log_finished(request.id, http_status=200, result={"answer": "ok"})

    assert 0 < len(done.input_preview) <= 2048
    assert done.input_preview.endswith("…")
    assert "ok" in done.output_preview


def test_requests_can_be_filtered(acme, model_endpoint):
    first = model_endpoint(acme, slug="first")
    second = model_endpoint(acme, slug="second")
    a = acme.log_queued(first, None, {})
    acme.log_finished(a.id, http_status=200, result={})
    acme.log_queued(second, None, {})

    assert [r.id for r in acme.list_requests(status="succeeded")] == [a.id]
    assert len(acme.list_requests(endpoint_id=second.id)) == 1
    assert len(acme.list_requests(limit=1)) == 1


def test_old_requests_are_purged(acme, model_endpoint, clock):
    endpoint = model_endpoint(acme)
    old = acme.log_queued(endpoint, None, {})
    clock.advance(days=31)
    recent = acme.log_queued(endpoint, None, {})

    removed = acme.purge_requests(retention_days=30)

    assert removed == 1
    assert [r.id for r in acme.list_requests()] == [recent.id]
    with pytest.raises(NotFound):
        acme.get_request(old.id)


def test_request_stats_count_statuses_and_latency(acme, model_endpoint):
    endpoint = model_endpoint(acme)
    for latency in (10.0, 20.0, 30.0, 40.0):
        request = acme.log_queued(endpoint, None, {})
        acme.log_finished(request.id, http_status=200, result={}, latency_ms=latency)
    failed = acme.log_queued(endpoint, None, {})
    acme.log_finished(failed.id, http_status=502, error="boom", latency_ms=5.0)
    acme.log_queued(endpoint, None, {})

    stats = acme.request_stats()

    assert stats["counts"] == {"queued": 1, "running": 0, "succeeded": 4, "failed": 1}
    assert stats["total"] == 6
    assert stats["success_rate"] == pytest.approx(0.8)
    assert stats["p50_latency_ms"] == 20.0
    assert stats["p95_latency_ms"] == 40.0
    assert len(stats["buckets"]) == 24
    assert sum(b["succeeded"] for b in stats["buckets"]) == 4
