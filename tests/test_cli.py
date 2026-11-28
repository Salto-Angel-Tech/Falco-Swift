import sys
from types import SimpleNamespace

import pytest

from falco import cli
from falco.auth import GATEWAY_TOKEN_ENV


@pytest.fixture
def uvicorn_calls(monkeypatch):
    """Replaces uvicorn so serve() records how it would start instead of starting."""
    calls = []
    # serve() sets it; setenv first so monkeypatch restores it even when it was unset
    monkeypatch.setenv("FALCO_SERVE_ALL_PROJECTS", "")
    monkeypatch.delenv("FALCO_SERVE_ALL_PROJECTS")
    monkeypatch.setitem(
        sys.modules, "uvicorn", SimpleNamespace(run=lambda *a, **k: calls.append(k))
    )
    return calls


@pytest.mark.parametrize("name", ["serve", "studio"])
def test_loopback_starts_without_a_token(monkeypatch, uvicorn_calls, name):
    monkeypatch.delenv(GATEWAY_TOKEN_ENV, raising=False)

    cli.serve(name, [])

    assert uvicorn_calls[0]["host"] == "127.0.0.1"


def test_serve_starts_on_a_public_host_without_a_token(monkeypatch, uvicorn_calls):
    # without the token only the key-protected gateway is mounted, so nothing is open
    monkeypatch.delenv(GATEWAY_TOKEN_ENV, raising=False)

    cli.serve("serve", ["--host", "0.0.0.0"])

    assert uvicorn_calls[0]["host"] == "0.0.0.0"


def test_serve_starts_on_a_public_host_with_a_token(monkeypatch, uvicorn_calls):
    monkeypatch.setenv(GATEWAY_TOKEN_ENV, "s3cret")

    cli.serve("serve", ["--host", "0.0.0.0"])

    assert uvicorn_calls[0]["host"] == "0.0.0.0"


def test_studio_refuses_a_public_host_without_allow_remote(monkeypatch, uvicorn_calls, capsys):
    monkeypatch.setenv(GATEWAY_TOKEN_ENV, "s3cret")

    with pytest.raises(SystemExit) as exit_info:
        cli.serve("studio", ["--host", "0.0.0.0"])

    assert exit_info.value.code != 0
    assert "--allow-remote" in capsys.readouterr().err
    assert uvicorn_calls == []


def test_studio_starts_on_a_public_host_with_allow_remote(monkeypatch, uvicorn_calls):
    monkeypatch.delenv(GATEWAY_TOKEN_ENV, raising=False)

    cli.serve("studio", ["--host", "0.0.0.0", "--allow-remote"])

    assert uvicorn_calls[0]["host"] == "0.0.0.0"


def test_bootstrap_runs_the_bootstrap_stage(monkeypatch):
    calls = []
    module = SimpleNamespace(main=lambda argv: calls.append(argv))
    monkeypatch.setitem(sys.modules, "falco.seeding.bootstrap", module)
    monkeypatch.setattr(sys, "argv", ["falco"])  # main() renames argv[0]

    cli.main(["bootstrap", "--project", "acme"])

    assert calls == [["--project", "acme"]]
    assert "bootstrap" in cli.usage()
