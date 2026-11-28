import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from falco.auth import GATEWAY_TOKEN_ENV, is_loopback, require_gateway_token


@pytest.fixture
def client():
    app = FastAPI()

    @app.get("/private", dependencies=[Depends(require_gateway_token)])
    def private():
        return {"ok": True}

    return TestClient(app)


def test_open_when_no_token_is_configured(client, monkeypatch):
    monkeypatch.delenv(GATEWAY_TOKEN_ENV, raising=False)

    assert client.get("/private").status_code == 200


def test_rejects_a_request_without_a_token(client, monkeypatch):
    monkeypatch.setenv(GATEWAY_TOKEN_ENV, "s3cret")

    response = client.get("/private")

    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"


@pytest.mark.parametrize("header", ["Bearer wrong", "Basic s3cret", "s3cret"])
def test_rejects_a_wrong_token_or_scheme(client, monkeypatch, header):
    monkeypatch.setenv(GATEWAY_TOKEN_ENV, "s3cret")

    assert client.get("/private", headers={"Authorization": header}).status_code == 401


def test_accepts_the_right_bearer_token(client, monkeypatch):
    monkeypatch.setenv(GATEWAY_TOKEN_ENV, "s3cret")

    response = client.get("/private", headers={"Authorization": "bearer s3cret"})

    assert response.status_code == 200


@pytest.mark.parametrize("host", ["127.0.0.1", "127.0.0.5", "::1", "localhost", "LOCALHOST"])
def test_loopback_hosts(host):
    assert is_loopback(host)


@pytest.mark.parametrize("host", ["0.0.0.0", "::", "192.168.1.10", "example.com", ""])
def test_non_loopback_hosts(host):
    assert not is_loopback(host)
