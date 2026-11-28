"""Endpoints, tokens and requests never cross from one project to another."""

import pytest

from falco.adk.domain import NotFound
from falco.gateway.domain import Forbidden


def test_endpoints_are_listed_only_in_their_project(acme, beta, model_endpoint):
    model_endpoint(acme)

    assert len(acme.list_endpoints()) == 1
    assert beta.list_endpoints() == []


@pytest.mark.parametrize(
    "action",
    [
        lambda gw, endpoint_id: gw.get_endpoint(endpoint_id),
        lambda gw, endpoint_id: gw.update_endpoint(endpoint_id, {"enabled": False}),
        lambda gw, endpoint_id: gw.delete_endpoint(endpoint_id),
    ],
)
def test_another_project_cannot_reach_an_endpoint_by_id(acme, beta, model_endpoint, action):
    endpoint = model_endpoint(acme)

    with pytest.raises(NotFound):
        action(beta, endpoint.id)

    assert acme.get_endpoint(endpoint.id).enabled is True


def test_another_project_cannot_list_or_revoke_a_token(acme, beta):
    token, _ = acme.create_token({"name": "ci"})

    assert beta.list_tokens() == []
    with pytest.raises(NotFound):
        beta.revoke_token(token.id)
    assert acme.list_tokens()[0].revoked_at is None


def test_a_token_of_project_a_cannot_call_project_b(acme, beta, authenticator, model_endpoint):
    model_endpoint(beta)  # only beta has "sentiment"
    _, raw = acme.create_token({"name": "ci"})
    token = authenticator.authenticate(raw)

    assert token.project_id == "acme"
    with pytest.raises(NotFound):
        acme.authorize(token, "sentiment")
    with pytest.raises(Forbidden):
        beta.authorize(token, "sentiment")  # even handed to beta's gateway


def test_another_project_cannot_read_a_request(acme, beta, model_endpoint):
    endpoint = model_endpoint(acme)
    request = acme.log_queued(endpoint, None, {})

    assert beta.list_requests() == []
    with pytest.raises(NotFound):
        beta.get_request(request.id)
    assert beta.request_stats()["total"] == 0


def test_another_project_cannot_log_against_an_endpoint(acme, beta, model_endpoint):
    endpoint = model_endpoint(acme)

    with pytest.raises(NotFound):
        beta.log_queued(endpoint, None, {})
