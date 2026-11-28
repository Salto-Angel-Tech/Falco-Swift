"""Gateway domain: published endpoints, API tokens and the request log. Pure, no I/O.

An endpoint exposes one target of a project (a trained model, an agent or a graph) in one
mode under a slug. A token belongs to one project and may call all of its endpoints ("*")
or a listed few. Tokens look like ``flk_<prefix>_<secret>``: only the 8-character prefix
(to find the row) and the sha256 of the whole token are stored, so a database leak does
not leak usable tokens.
"""

import hashlib
import json
import math
import re
import secrets
from dataclasses import asdict, dataclass, field
from typing import Any

from falco.adk.domain import AdkError

# kind -> the modes it supports, the first being the default.
MODES: dict[str, tuple[str, ...]] = {
    "model": ("decide",),
    "agent": ("ask",),
    "graph": ("route", "invoke"),
}
KINDS = tuple(MODES)
STATUSES = ("queued", "running", "succeeded", "failed")
ALL_ENDPOINTS = "*"
SLUG_PATTERN = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,62})$")

TOKEN_SCHEME = "flk"
TOKEN_PATTERN = re.compile(r"^flk_([0-9a-f]{8})_[A-Za-z0-9_-]{43}$")
PREVIEW_LIMIT = 2048


# ---------- errors ----------


class Unauthorized(AdkError):
    """The bearer token is missing, malformed, unknown, revoked or expired (HTTP 401)."""


class Forbidden(AdkError):
    """The token is valid but may not call this endpoint (HTTP 403)."""


class RateLimited(AdkError):
    """The token sent too many requests (HTTP 429)."""

    def __init__(self, retry_after: float):
        self.retry_after = retry_after
        self.seconds = max(1, math.ceil(retry_after))  # the Retry-After header says the same
        super().__init__(f"rate limit exceeded: retry in {self.seconds} s")


class Overloaded(AdkError):
    """The asynchronous queue is full (HTTP 503)."""


# ---------- tokens ----------


def hash_token(raw: str) -> str:
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def generate_token() -> tuple[str, str, str]:
    """A new random token: (raw token, prefix, sha256 hex). Show the raw token once."""
    prefix = secrets.token_hex(4)
    raw = f"{TOKEN_SCHEME}_{prefix}_{secrets.token_urlsafe(32)}"
    return raw, prefix, hash_token(raw)


def token_prefix(raw: Any) -> str | None:
    """The lookup prefix of a well-formed token, else None."""
    if not isinstance(raw, str):
        return None
    match = TOKEN_PATTERN.match(raw)
    return match.group(1) if match else None


@dataclass
class ApiToken:
    id: str
    project_id: str
    name: str
    prefix: str
    hash: str
    scopes: list[str] = field(default_factory=lambda: [ALL_ENDPOINTS])
    created_at: str = ""
    expires_at: str | None = None
    revoked_at: str | None = None
    last_used_at: str | None = None

    def allows(self, endpoint_id: str) -> bool:
        return ALL_ENDPOINTS in self.scopes or endpoint_id in self.scopes

    def active_at(self, now: str) -> bool:
        return self.revoked_at is None and (self.expires_at is None or now < self.expires_at)

    def public(self) -> dict:
        """Everything but the hash: what the admin API shows."""
        out = asdict(self)
        del out["hash"]
        return out


# ---------- endpoints ----------


@dataclass
class Endpoint:
    id: str
    project_id: str
    slug: str
    kind: str
    target_id: str
    mode: str
    config: dict = field(default_factory=dict)
    enabled: bool = True
    log_payloads: bool = False
    created_at: str = ""
    updated_at: str = ""


# ---------- requests ----------


@dataclass
class ApiRequest:
    id: str
    project_id: str
    endpoint_id: str | None
    endpoint_slug: str
    token_id: str | None
    status: str
    is_async: bool = False
    http_status: int | None = None
    latency_ms: float | None = None
    input_preview: str | None = None
    output_preview: str | None = None
    result: Any = None
    error: str | None = None
    created_at: str = ""
    started_at: str | None = None
    finished_at: str | None = None
    updated_at: str = ""
    token_name: str | None = None

    def public(self) -> dict:
        return asdict(self)


def preview(value: Any, limit: int = PREVIEW_LIMIT) -> str:
    """A JSON preview of a payload, cut to at most `limit` characters (ending with …)."""
    try:
        text = json.dumps(value, ensure_ascii=False, default=str)
    except (TypeError, ValueError):
        text = repr(value)
    return text if len(text) <= limit else text[: limit - 1] + "…"


def percentile(values: list[float], fraction: float) -> float | None:
    """Nearest-rank percentile; None for no values."""
    if not values:
        return None
    ordered = sorted(values)
    rank = max(1, math.ceil(len(ordered) * fraction))
    return ordered[rank - 1]
