import logging

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from falco.adk.api import create_adk_router
from falco.adk.domain import ProviderError
from falco.http_logging import LOGGER_NAME, install_error_logging


@pytest.fixture
def client(adk, monkeypatch):
    monkeypatch.delenv("FALCO_GATEWAY_TOKEN", raising=False)
    app = FastAPI()
    app.include_router(create_adk_router(lambda request: adk), prefix="/adk")
    install_error_logging(app)
    return TestClient(app)


def adk_records(caplog):
    return [r for r in caplog.records if r.name == LOGGER_NAME]


def test_invalid_graph_logs_request_status_and_every_error(client, caplog):
    caplog.set_level(logging.INFO, logger=LOGGER_NAME)
    body = {"name": "broken", "nodes": [{"id": "r", "kind": "router"}], "edges": []}

    response = client.post("/adk/graphs", json=body)

    assert response.status_code == 400
    [record] = adk_records(caplog)
    assert record.levelno == logging.WARNING
    message = record.getMessage()
    assert "POST /adk/graphs" in message
    assert "400" in message
    assert "InvalidGraph" in message
    assert "the graph needs exactly one input node, found 0" in message
    assert "router 'r' needs instructions" in message


def test_not_found_is_logged_with_path(client, caplog):
    caplog.set_level(logging.INFO, logger=LOGGER_NAME)

    assert client.get("/adk/agents/missing").status_code == 404

    [record] = adk_records(caplog)
    assert "GET /adk/agents/missing" in record.getMessage()
    assert "404" in record.getMessage()


def test_provider_failure_is_logged_as_error_with_traceback(client, adk, caplog, monkeypatch):
    caplog.set_level(logging.INFO, logger=LOGGER_NAME)

    def boom(*args, **kwargs):
        try:
            raise TimeoutError("upstream timed out")
        except TimeoutError as cause:
            raise ProviderError("gemini failed") from cause

    monkeypatch.setattr(adk, "list_agents", boom)

    assert client.get("/adk/agents").status_code == 502

    [record] = adk_records(caplog)
    assert record.levelno == logging.ERROR
    assert "502" in record.getMessage()
    assert "gemini failed" in record.getMessage()
    assert record.exc_info is not None


def test_malformed_body_logs_each_validation_error(client, caplog):
    caplog.set_level(logging.INFO, logger=LOGGER_NAME)

    response = client.post("/adk/graphs", json={"nodes": "nope"})

    assert response.status_code == 422
    [record] = adk_records(caplog)
    message = record.getMessage()
    assert "POST /adk/graphs" in message
    assert "422" in message
    assert "body.name" in message
    assert "body.nodes" in message


def test_rejected_gateway_token_is_logged_without_the_token(client, caplog, monkeypatch):
    caplog.set_level(logging.INFO, logger=LOGGER_NAME)
    monkeypatch.setenv("FALCO_GATEWAY_TOKEN", "s3cret")

    response = client.get("/adk/agents", headers={"Authorization": "Bearer wrong-token"})

    assert response.status_code == 401
    [record] = adk_records(caplog)
    assert "401" in record.getMessage()
    assert "wrong-token" not in record.getMessage()
    assert "s3cret" not in record.getMessage()
