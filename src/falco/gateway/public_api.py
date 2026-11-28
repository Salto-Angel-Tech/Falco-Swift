"""The public data plane of the gateway, mounted by `falco serve` under /v1.

    POST /v1/endpoints/{slug}            run an endpoint (add ?async=true to queue it)
    GET  /v1/requests/{request_id}       status and result of a request of your project
    GET  /v1/endpoints                   the endpoints your token may call

Every route needs ``Authorization: Bearer flk_...``; the token decides the project, so a
token of one project can never reach another project's endpoints or requests. Order of
checks: token (401), rate limit (429), endpoint (404) and scope (403), then the payload
(422). Every call that reaches an endpoint is logged; previews only when it opts in.
"""

import json
import logging
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from falco.adk.domain import (
    Conflict,
    InvalidRequest,
    ModelUnavailable,
    NotFound,
    ProviderError,
    SecretsUnavailable,
)
from falco.gateway.domain import (
    ApiRequest,
    ApiToken,
    Endpoint,
    Forbidden,
    Overloaded,
    RateLimited,
    Unauthorized,
)
from falco.gateway.ratelimit import RateLimiter
from falco.gateway.service import (
    DEFAULT_RETENTION_DAYS,
    Clock,
    Gateway,
    build_authenticator,
    build_gateway,
    utcnow,
)
from falco.storage.db import connect

logger = logging.getLogger(__name__)

WORKERS_ENV = "FALCO_GATEWAY_WORKERS"
QUEUE_ENV = "FALCO_GATEWAY_MAX_QUEUE"
RETENTION_ENV = "FALCO_GATEWAY_RETENTION_DAYS"
BODY_ENV = "FALCO_GATEWAY_MAX_BODY_BYTES"
PURGE_EVERY_SECONDS = 3600

STATUSES: tuple[tuple[type[Exception] | tuple[type[Exception], ...], int], ...] = (
    (Unauthorized, 401),
    (Forbidden, 403),
    (NotFound, 404),
    (Conflict, 409),
    (InvalidRequest, 422),
    (RateLimited, 429),
    (ProviderError, 502),
    ((ModelUnavailable, SecretsUnavailable, Overloaded), 503),
)

BODY_EXAMPLES = {
    "decide": {"state": "My order never arrived and nobody answers"},
    "route": {"query": "I want a refund"},
    "invoke": {"query": "I want a refund", "max_tokens": 512},
    "ask": {"query": "How long do refunds take?", "max_tokens": 512},
}


def env_int(name: str, default: int) -> int:
    raw = os.environ.get(name)
    if raw is None:
        return default
    try:
        value = int(raw)
    except ValueError:
        value = 0
    if value < 1:
        raise ValueError(f"{name} must be a positive integer, got {raw!r}")
    return value


def error_status(error: Exception) -> tuple[int, str]:
    """HTTP status and client-safe message of an error; unknown errors become 500."""
    for kinds, status in STATUSES:
        if isinstance(error, kinds):
            return status, str(error)
    return 500, "internal error"


class PublicGateway:
    """Authenticates, rate-limits, runs (now or on a bounded pool) and logs public calls."""

    def __init__(
        self,
        db_path: Path | str,
        executor,
        *,
        limiter: RateLimiter | None = None,
        now: Clock = utcnow,
        workers: int | None = None,
        max_queue: int | None = None,
        retention_days: int | None = None,
    ):
        self.db_path = Path(db_path)
        self.executor = executor
        self.limiter = limiter or RateLimiter.from_env()
        self.now = now
        self.authenticator = build_authenticator(db_path, now=now)
        self.pool = ThreadPoolExecutor(
            max_workers=workers or env_int(WORKERS_ENV, 4), thread_name_prefix="falco-gateway"
        )
        self.slots = threading.BoundedSemaphore(max_queue or env_int(QUEUE_ENV, 100))
        self.retention_days = retention_days or env_int(RETENTION_ENV, DEFAULT_RETENTION_DAYS)
        self.max_body = env_int(BODY_ENV, 1_048_576)
        self._last_purge = 0.0

    def gateway(self, project_id: str) -> Gateway:
        return build_gateway(self.db_path, project_id, now=self.now)

    def shutdown(self) -> None:
        self.pool.shutdown(wait=False, cancel_futures=True)

    # ---------- retention ----------

    def purge_all(self) -> int:
        """Drop every project's requests older than the retention window."""
        self._last_purge = time.monotonic()
        with connect(self.db_path) as conn:
            projects = [row["id"] for row in conn.execute("SELECT id FROM projects")]
        return sum(self.gateway(p).purge_requests(self.retention_days) for p in projects)

    def _maybe_purge(self) -> None:
        if time.monotonic() - self._last_purge >= PURGE_EVERY_SECONDS:
            try:
                self.purge_all()
            except Exception:  # retention must never break a call
                logger.exception("purging old gateway requests failed")

    # ---------- calls ----------

    def authenticate(self, raw: str | None) -> ApiToken:
        token = self.authenticator.authenticate(raw)
        self.limiter.check(token.id)
        return token

    def _execute(self, gateway: Gateway, record: ApiRequest, endpoint: Endpoint, payload: Any):
        """Run the endpoint and close its log row: (http status, result, error message, ms)."""
        gateway.log_running(record.id)
        started = time.perf_counter()
        result, message = None, None
        try:
            result = self.executor.run(endpoint, payload)
            status = 200
        except Exception as error:
            status, message = error_status(error)
            if status == 500:
                logger.exception("gateway request %s failed", record.id)
        latency = round((time.perf_counter() - started) * 1000, 2)
        gateway.log_finished(
            record.id, http_status=status, result=result, error=message, latency_ms=latency
        )
        return status, result, message, latency

    def _run_async(self, gateway: Gateway, record: ApiRequest, endpoint: Endpoint, payload):
        try:
            self._execute(gateway, record, endpoint, payload)
        except Exception:
            logger.exception("gateway request %s could not be logged", record.id)
        finally:
            self.slots.release()

    def call(self, raw: str | None, slug: str, body: bytes, is_async: bool) -> JSONResponse:
        try:
            token = self.authenticate(raw)
            gateway = self.gateway(token.project_id)
            endpoint = gateway.authorize(token, slug)
        except Exception as error:
            return error_response(error)
        self._maybe_purge()
        if len(body) > self.max_body:
            return JSONResponse({"detail": "the request body is too large"}, status_code=413)
        try:
            payload = json.loads(body or b"null")
        except ValueError:
            return JSONResponse({"detail": "the request body must be JSON"}, status_code=422)

        record = gateway.log_queued(endpoint, token, payload, is_async=is_async)
        if is_async:
            if not self.slots.acquire(blocking=False):
                gateway.log_finished(record.id, http_status=503, error="the queue is full")
                return error_response(Overloaded("the queue is full: retry later"), record.id)
            try:
                self.pool.submit(self._run_async, gateway, record, endpoint, payload)
            except RuntimeError:  # shutting down
                self.slots.release()
                gateway.log_finished(record.id, http_status=503, error="the server is stopping")
                return error_response(Overloaded("the server is stopping"), record.id)
            return JSONResponse(
                {"request_id": record.id, "status": "queued"},
                status_code=202,
                headers={"Location": f"/v1/requests/{record.id}"},
            )
        status, result, message, latency = self._execute(gateway, record, endpoint, payload)
        if status != 200:
            return JSONResponse({"detail": message, "request_id": record.id}, status_code=status)
        return JSONResponse(
            {
                "request_id": record.id,
                "status": "succeeded",
                "result": result,
                "latency_ms": latency,
            }
        )

    def request_status(self, raw: str | None, request_id: str) -> JSONResponse:
        try:
            token = self.authenticate(raw)
            record = self.gateway(token.project_id).get_request(request_id)
        except Exception as error:
            return error_response(error)
        return JSONResponse(
            {
                "request_id": record.id,
                "endpoint": record.endpoint_slug,
                "status": record.status,
                "http_status": record.http_status,
                "result": record.result,
                "error": record.error,
                "latency_ms": record.latency_ms,
                "created_at": record.created_at,
                "started_at": record.started_at,
                "finished_at": record.finished_at,
            }
        )

    def endpoints(self, raw: str | None) -> JSONResponse:
        try:
            token = self.authenticate(raw)
            endpoints = self.gateway(token.project_id).callable_endpoints(token)
        except Exception as error:
            return error_response(error)
        return JSONResponse(
            {
                "endpoints": [
                    {
                        "slug": e.slug,
                        "kind": e.kind,
                        "mode": e.mode,
                        "url": f"/v1/endpoints/{e.slug}",
                        "example": BODY_EXAMPLES[e.mode],
                    }
                    for e in endpoints
                ]
            }
        )


def error_response(error: Exception, request_id: str | None = None) -> JSONResponse:
    status, message = error_status(error)
    if status == 500:
        logger.exception("unexpected gateway error")
    headers = {}
    if status == 401:
        headers["WWW-Authenticate"] = "Bearer"
    if isinstance(error, RateLimited):
        headers["Retry-After"] = str(error.seconds)
    body = {"detail": message}
    if request_id:
        body["request_id"] = request_id
    return JSONResponse(body, status_code=status, headers=headers)


# ---------- router ----------

bearer = HTTPBearer(auto_error=False, description="An API key from the studio: flk_...")
Credentials = Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]


def _raw(credentials: HTTPAuthorizationCredentials | None) -> str | None:
    return credentials.credentials if credentials else None


def _runtime(request: Request) -> PublicGateway:
    return request.app.state.public_gateway


CALL_BODY = {
    "requestBody": {
        "required": True,
        "content": {
            "application/json": {
                "schema": {"type": "object"},
                "examples": {mode: {"value": value} for mode, value in BODY_EXAMPLES.items()},
            }
        },
    }
}


def create_public_router(prefix: str = "") -> APIRouter:
    """The public routes; give the prefix here (not to include_router) so ``router.routes``
    carries full paths for the public-only OpenAPI schema."""
    router = APIRouter(prefix=prefix, tags=["public"])

    @router.get("/endpoints", summary="List the endpoints this API key may call")
    def list_endpoints(request: Request, credentials: Credentials):
        return _runtime(request).endpoints(_raw(credentials))

    @router.post(
        "/endpoints/{slug}",
        summary="Call an endpoint",
        openapi_extra=CALL_BODY,
        responses={202: {"description": "Queued (async=true): poll /v1/requests/{id}"}},
    )
    async def call_endpoint(
        slug: str,
        request: Request,
        credentials: Credentials,
        run_async: bool = Query(False, alias="async", description="queue it and return 202"),
    ):
        runtime = _runtime(request)
        length = request.headers.get("content-length")
        if length and length.isdigit() and int(length) > runtime.max_body:
            return JSONResponse({"detail": "the request body is too large"}, status_code=413)
        body = await request.body()
        return await run_in_threadpool(runtime.call, _raw(credentials), slug, body, run_async)

    @router.get("/requests/{request_id}", summary="Status and result of a request")
    def request_status(request_id: str, request: Request, credentials: Credentials):
        return _runtime(request).request_status(_raw(credentials), request_id)

    return router
