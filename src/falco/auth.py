"""Inbound bearer auth shared by every Falco HTTP surface.

When FALCO_GATEWAY_TOKEN is set, protected endpoints need ``Authorization: Bearer <token>``.
When it is unset they are open: the studio refuses a non-loopback host without
--allow-remote (see falco.cli), and `falco serve` does not mount them at all.
"""

import hmac
import ipaddress
import os

from fastapi import HTTPException, Request

GATEWAY_TOKEN_ENV = "FALCO_GATEWAY_TOKEN"


def gateway_token() -> str | None:
    """The configured token, read per call so tests and reloads see changes; None when unset."""
    return os.environ.get(GATEWAY_TOKEN_ENV) or None


def require_gateway_token(request: Request) -> None:
    """FastAPI dependency: open without a configured token, else a matching bearer token."""
    expected = gateway_token()
    if expected is None:
        return
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not hmac.compare_digest(
        token.strip().encode("utf-8"), expected.encode("utf-8")
    ):
        raise HTTPException(
            status_code=401,
            detail="missing or invalid gateway token",
            headers={"WWW-Authenticate": "Bearer"},
        )


def is_loopback(host: str) -> bool:
    """True when a server bound to `host` is reachable only from this machine."""
    if host.lower() == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False
