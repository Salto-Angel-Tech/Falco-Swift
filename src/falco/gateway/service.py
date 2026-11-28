"""Gateway application service: endpoints, tokens, authorization and the request log.

``Gateway`` manages one project and only talks to ports. ``TokenAuthenticator`` is the one
piece that works across projects: it turns a bearer token into the ``ApiToken`` (and so
the project) it belongs to. ``build_gateway`` / ``build_authenticator`` wire SQLite.
"""

import hmac
import json
import uuid
from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from falco.adk.domain import InvalidRequest, NotFound
from falco.gateway.adapters.sqlite_store import (
    SqliteEndpointRepository,
    SqliteRequestLog,
    SqliteTargetCatalog,
    SqliteTokenLookup,
    SqliteTokenRepository,
)
from falco.gateway.domain import (
    ALL_ENDPOINTS,
    KINDS,
    MODES,
    SLUG_PATTERN,
    STATUSES,
    ApiRequest,
    ApiToken,
    Endpoint,
    Forbidden,
    Unauthorized,
    generate_token,
    hash_token,
    percentile,
    preview,
    token_prefix,
)
from falco.gateway.ports import (
    EndpointRepository,
    RequestLog,
    TargetCatalog,
    TokenLookup,
    TokenRepository,
)

Clock = Callable[[], datetime]
MAX_TOKEN_DAYS = 3650
MAX_NAME_CHARS = 100
MAX_SCOPES = 200
MAX_LIST_LIMIT = 500
DEFAULT_RETENTION_DAYS = 30
# Compared against when a prefix is unknown, so a miss costs about as much as a hit.
_DUMMY_HASH = hash_token("flk_00000000_" + "0" * 43)


def utcnow() -> datetime:
    return datetime.now(UTC)


STAMP_FORMAT = "%Y-%m-%dT%H:%M:%S.%fZ"


def stamp(moment: datetime) -> str:
    return moment.astimezone(UTC).strftime(STAMP_FORMAT)


def _flag(data: dict, key: str, default: bool) -> bool:
    value = data.get(key, default)
    if not isinstance(value, bool):
        raise InvalidRequest(f"{key} must be true or false")
    return value


class TokenAuthenticator:
    """Bearer token -> its ApiToken; every failure is Unauthorized (HTTP 401)."""

    def __init__(self, lookup: TokenLookup, now: Clock = utcnow):
        self.lookup = lookup
        self.now = now

    def authenticate(self, raw: Any) -> ApiToken:
        prefix = token_prefix(raw)
        token = self.lookup.by_prefix(prefix) if prefix else None
        expected = token.hash if token else _DUMMY_HASH
        given = hash_token(raw) if isinstance(raw, str) else ""
        if not hmac.compare_digest(given.encode(), expected.encode()) or token is None:
            raise Unauthorized("invalid API token")
        moment = stamp(self.now())
        if token.revoked_at is not None:
            raise Unauthorized("this API token was revoked")
        if not token.active_at(moment):
            raise Unauthorized("this API token expired")
        self.lookup.touch(token.id, moment)
        return replace(token, last_used_at=moment)


class Gateway:
    def __init__(
        self,
        project_id: str,
        endpoints: EndpointRepository,
        tokens: TokenRepository,
        requests: RequestLog,
        targets: TargetCatalog,
        now: Clock = utcnow,
    ):
        self.project_id = project_id
        self.endpoints = endpoints
        self.tokens = tokens
        self.requests = requests
        self.targets = targets
        self.now = now

    def _stamp(self) -> str:
        return stamp(self.now())

    # ---------- endpoints ----------

    def _check_target(self, kind: str, target_id: str, config: dict) -> dict:
        exists = {
            "model": self.targets.has_model,
            "agent": self.targets.has_agent,
            "graph": self.targets.has_graph,
        }[kind]
        if not exists(target_id):
            raise InvalidRequest(f"unknown {kind} in this project: {target_id!r}")
        if not isinstance(config, dict):
            raise InvalidRequest("config must be an object")
        if kind != "model":
            return {}
        question_set = config.get("question_set")
        if question_set is None:
            return {}
        if not isinstance(question_set, str) or not self.targets.has_question_set(question_set):
            raise InvalidRequest(f"unknown question set in this project: {question_set!r}")
        return {"question_set": question_set}

    @staticmethod
    def _check_slug(slug: Any) -> str:
        if not isinstance(slug, str) or not SLUG_PATTERN.match(slug):
            raise InvalidRequest(
                "slug must be 1-63 characters of a-z, 0-9 and -, starting with a letter or digit"
            )
        return slug

    def create_endpoint(self, data: dict[str, Any]) -> Endpoint:
        kind = data.get("kind")
        if kind not in KINDS:
            raise InvalidRequest(f"kind must be one of {list(KINDS)}")
        mode = data.get("mode") or MODES[kind][0]
        if mode not in MODES[kind]:
            raise InvalidRequest(f"mode of a {kind} endpoint must be one of {list(MODES[kind])}")
        target_id = data.get("target_id")
        if not isinstance(target_id, str) or not target_id.strip():
            raise InvalidRequest("target_id is required")
        slug = self._check_slug(data.get("slug"))
        config = self._check_target(kind, target_id.strip(), data.get("config") or {})
        moment = self._stamp()
        endpoint = Endpoint(
            id=uuid.uuid4().hex,
            project_id=self.project_id,
            slug=slug,
            kind=kind,
            target_id=target_id.strip(),
            mode=mode,
            config=config,
            enabled=_flag(data, "enabled", True),
            log_payloads=_flag(data, "log_payloads", False),
            created_at=moment,
            updated_at=moment,
        )
        self.endpoints.add(endpoint)
        return endpoint

    def get_endpoint(self, endpoint_id: str) -> Endpoint:
        endpoint = self.endpoints.get(endpoint_id)
        if endpoint is None:
            raise NotFound(f"unknown endpoint: {endpoint_id}")
        return endpoint

    def list_endpoints(self) -> list[Endpoint]:
        return self.endpoints.list()

    def update_endpoint(self, endpoint_id: str, data: dict[str, Any]) -> Endpoint:
        """Change an endpoint's slug, enabled flag, payload logging or config."""
        current = self.get_endpoint(endpoint_id)
        changes: dict[str, Any] = {}
        if "slug" in data:
            changes["slug"] = self._check_slug(data["slug"])
        if "enabled" in data:
            changes["enabled"] = _flag(data, "enabled", current.enabled)
        if "log_payloads" in data:
            changes["log_payloads"] = _flag(data, "log_payloads", current.log_payloads)
        if "config" in data:
            changes["config"] = self._check_target(
                current.kind, current.target_id, data["config"] or {}
            )
        endpoint = replace(current, **changes, updated_at=self._stamp())
        self.endpoints.update(endpoint)
        return endpoint

    def delete_endpoint(self, endpoint_id: str) -> None:
        if not self.endpoints.delete(endpoint_id):
            raise NotFound(f"unknown endpoint: {endpoint_id}")

    # ---------- tokens ----------

    def create_token(self, data: dict[str, Any]) -> tuple[ApiToken, str]:
        """A new token and its raw value, which is returned here once and never stored."""
        name = data.get("name")
        if not isinstance(name, str) or not name.strip():
            raise InvalidRequest("name is required")
        if len(name.strip()) > MAX_NAME_CHARS:
            raise InvalidRequest(f"name is too long (max {MAX_NAME_CHARS} characters)")
        scopes = data.get("scopes") or [ALL_ENDPOINTS]
        if not isinstance(scopes, list) or not all(isinstance(s, str) for s in scopes):
            raise InvalidRequest("scopes must be a list of endpoint ids, or ['*']")
        if len(scopes) > MAX_SCOPES:
            raise InvalidRequest(f"too many scopes (max {MAX_SCOPES})")
        if ALL_ENDPOINTS in scopes:
            scopes = [ALL_ENDPOINTS]
        else:
            known = {endpoint.id for endpoint in self.endpoints.list()}
            missing = [s for s in scopes if s not in known]
            if missing:
                raise InvalidRequest(f"unknown endpoint in this project: {missing[0]!r}")
            scopes = list(dict.fromkeys(scopes))
        days = data.get("expires_in_days")
        now = self.now()
        expires_at = None
        if days is not None:
            if isinstance(days, bool) or not isinstance(days, int):
                raise InvalidRequest("expires_in_days must be a whole number of days")
            if not 1 <= days <= MAX_TOKEN_DAYS:
                raise InvalidRequest(f"expires_in_days must be between 1 and {MAX_TOKEN_DAYS}")
            expires_at = stamp(now + timedelta(days=days))
        raw, prefix, digest = generate_token()
        token = ApiToken(
            id=uuid.uuid4().hex,
            project_id=self.project_id,
            name=name.strip(),
            prefix=prefix,
            hash=digest,
            scopes=scopes,
            created_at=stamp(now),
            expires_at=expires_at,
        )
        self.tokens.add(token)
        return token, raw

    def list_tokens(self) -> list[ApiToken]:
        return self.tokens.list()

    def revoke_token(self, token_id: str) -> ApiToken:
        if not self.tokens.revoke(token_id, self._stamp()):
            raise NotFound(f"unknown token: {token_id}")
        token = self.tokens.get(token_id)
        if token is None:  # deleted between the update and the read
            raise NotFound(f"unknown token: {token_id}")
        return token

    # ---------- authorization ----------

    def authorize(self, token: ApiToken, slug: str) -> Endpoint:
        """The enabled endpoint `slug` that `token` may call (404 missing, 403 out of scope)."""
        if token.project_id != self.project_id:
            raise Forbidden("this API token belongs to another project")
        endpoint = self.endpoints.get_by_slug(slug) if isinstance(slug, str) else None
        if endpoint is None or not endpoint.enabled:
            raise NotFound(f"unknown endpoint: {slug}")
        if not token.allows(endpoint.id):
            raise Forbidden(f"this API token may not call {slug!r}")
        return endpoint

    def callable_endpoints(self, token: ApiToken) -> list[Endpoint]:
        if token.project_id != self.project_id:
            return []
        return [e for e in self.endpoints.list() if e.enabled and token.allows(e.id)]

    # ---------- request log ----------

    def log_queued(
        self,
        endpoint: Endpoint,
        token: ApiToken | None,
        payload: Any,
        is_async: bool = False,
    ) -> ApiRequest:
        """Record a request as received; previews only when the endpoint logs payloads."""
        if self.endpoints.get(endpoint.id) is None:
            raise NotFound(f"unknown endpoint: {endpoint.id}")
        moment = self._stamp()
        request = ApiRequest(
            id=uuid.uuid4().hex,
            project_id=self.project_id,
            endpoint_id=endpoint.id,
            endpoint_slug=endpoint.slug,
            token_id=token.id if token else None,
            status="queued",
            is_async=is_async,
            input_preview=preview(payload) if endpoint.log_payloads else None,
            created_at=moment,
            updated_at=moment,
            token_name=token.name if token else None,
        )
        self.requests.add(request)
        return request

    def log_running(self, request_id: str) -> ApiRequest:
        moment = self._stamp()
        return self._update(
            request_id, {"status": "running", "started_at": moment, "updated_at": moment}
        )

    def log_finished(
        self,
        request_id: str,
        *,
        http_status: int,
        result: Any = None,
        error: str | None = None,
        latency_ms: float | None = None,
    ) -> ApiRequest:
        """Close a request: succeeded for a 2xx status, else failed."""
        current = self.get_request(request_id)
        endpoint = self.endpoints.get(current.endpoint_id) if current.endpoint_id else None
        succeeded = 200 <= http_status < 300
        moment = self._stamp()
        fields: dict[str, Any] = {
            "status": "succeeded" if succeeded else "failed",
            "http_status": http_status,
            "latency_ms": latency_ms,
            "error": None if succeeded else (error or "request failed"),
            "finished_at": moment,
            "updated_at": moment,
        }
        if succeeded and endpoint is not None and endpoint.log_payloads:
            fields["output_preview"] = preview(result)
        if succeeded and current.is_async:
            fields["result_json"] = json.dumps(result, ensure_ascii=False, default=str)
        return self._update(request_id, fields)

    def _update(self, request_id: str, fields: dict[str, Any]) -> ApiRequest:
        request = self.requests.update(request_id, fields)
        if request is None:
            raise NotFound(f"unknown request: {request_id}")
        return request

    def get_request(self, request_id: str) -> ApiRequest:
        request = self.requests.get(request_id)
        if request is None:
            raise NotFound(f"unknown request: {request_id}")
        return request

    def list_requests(
        self,
        endpoint_id: str | None = None,
        status: str | None = None,
        since: str | None = None,
        limit: int = 100,
    ) -> list[ApiRequest]:
        if status is not None and status not in STATUSES:
            raise InvalidRequest(f"status must be one of {list(STATUSES)}")
        limit = max(1, min(int(limit), MAX_LIST_LIMIT))
        return self.requests.list(endpoint_id=endpoint_id, status=status, since=since, limit=limit)

    def requests_updated_since(self, since: str) -> list[ApiRequest]:
        return self.requests.updated_since(since)

    def purge_requests(self, retention_days: int = DEFAULT_RETENTION_DAYS) -> int:
        """Delete requests older than retention_days; returns how many were removed."""
        return self.requests.purge(stamp(self.now() - timedelta(days=retention_days)))

    def request_stats(self, hours: int = 24) -> dict[str, Any]:
        """Counts per status, success rate, p50/p95 latency and hourly buckets."""
        now = self.now()
        start = now - timedelta(hours=hours)
        rows = self.requests.list(since=stamp(start), limit=1_000_000)
        counts: dict[str, int] = dict.fromkeys(STATUSES, 0)
        for row in rows:
            counts[row.status] += 1
        finished = counts["succeeded"] + counts["failed"]
        latencies = [
            r.latency_ms
            for r in rows
            if r.status in ("succeeded", "failed") and r.latency_ms is not None
        ]
        top = now.replace(minute=0, second=0, microsecond=0)
        buckets = [
            {"start": stamp(top - timedelta(hours=hours - 1 - i)), "succeeded": 0, "failed": 0}
            for i in range(hours)
        ]
        for row in rows:
            if row.status not in ("succeeded", "failed"):
                continue
            created = datetime.strptime(row.created_at, STAMP_FORMAT).replace(tzinfo=UTC)
            hour = created.replace(minute=0, second=0, microsecond=0)
            index = hours - 1 - int((top - hour).total_seconds() // 3600)
            if 0 <= index < hours:
                buckets[index][row.status] += 1
        return {
            "hours": hours,
            "total": len(rows),
            "counts": counts,
            "success_rate": counts["succeeded"] / finished if finished else None,
            "p50_latency_ms": percentile(latencies, 0.5),
            "p95_latency_ms": percentile(latencies, 0.95),
            "buckets": buckets,
        }


def build_gateway(db_path: Path | str, project_id: str, *, now: Clock = utcnow) -> Gateway:
    """The default wiring: one project's SQLite stores at db_path."""
    return Gateway(
        project_id,
        endpoints=SqliteEndpointRepository(db_path, project_id),
        tokens=SqliteTokenRepository(db_path, project_id),
        requests=SqliteRequestLog(db_path, project_id),
        targets=SqliteTargetCatalog(db_path, project_id),
        now=now,
    )


def build_authenticator(db_path: Path | str, *, now: Clock = utcnow) -> TokenAuthenticator:
    return TokenAuthenticator(SqliteTokenLookup(db_path), now=now)
