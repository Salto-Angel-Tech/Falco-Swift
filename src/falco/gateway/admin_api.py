"""Studio admin routes of the gateway (local, no login), under /api/[projects/{p}/]gateway.

    GET/POST          /endpoints              list / publish
    GET/PATCH/DELETE  /endpoints/{id}         read / toggle, rename, logging / remove
    POST              /endpoints/{id}/try     run it once from the studio (logged, no token)
    GET/POST          /tokens                 list / issue (the raw token is returned once)
    POST              /tokens/{id}/revoke
    GET               /requests               ?endpoint=&status=&since=&limit=
    GET               /requests/stats         counts, success rate, p50/p95, hourly buckets
    GET               /requests/stream        SSE of new and updated rows
    GET               /requests/{id}
    GET               /info                   where the public API lives, its rate limit

Admin responses never carry a token hash or a stored async result: only previews, and
those only for endpoints that opted in.
"""

import asyncio
import json
import os
import time
from collections.abc import Callable
from dataclasses import asdict
from datetime import timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Body, Depends, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

from falco.adk.api import domain_errors
from falco.gateway.domain import ApiRequest, Endpoint
from falco.gateway.executors import Executor
from falco.gateway.public_api import error_status
from falco.gateway.ratelimit import RATE_ENV, RateLimiter
from falco.gateway.service import Gateway, stamp

PUBLIC_URL_ENV = "FALCO_PUBLIC_API_URL"
DEFAULT_PUBLIC_URL = "http://127.0.0.1:8000"
SSE_POLL_SECONDS = 0.5
SSE_HEARTBEAT_SECONDS = 15.0
SSE_LOOKBACK_SECONDS = 2.0  # rows committed late with an older updated_at are still sent
MAX_STREAM_SECONDS = 300.0


def current_gateway(request: Request) -> Gateway:
    """The project Gateway, from the getter bound by create_admin_router."""
    return request.state.gateway_getter(request)


Gw = Annotated[Gateway, Depends(current_gateway)]


class EndpointBody(BaseModel):
    slug: str
    kind: str
    target_id: str
    mode: str | None = None
    config: dict = Field(default_factory=dict)
    enabled: bool = True
    log_payloads: bool = False


class EndpointPatch(BaseModel):
    slug: str | None = None
    enabled: bool | None = None
    log_payloads: bool | None = None
    config: dict | None = None


class TokenBody(BaseModel):
    name: str
    scopes: list[str] | None = None
    expires_in_days: int | None = None


def endpoint_out(endpoint: Endpoint) -> dict:
    return asdict(endpoint)


def request_out(request: ApiRequest) -> dict:
    out = request.public()
    del out["result"]
    return out


def sse(event: str, data: Any, event_id: str | None = None) -> str:
    head = f"id: {event_id}\n" if event_id else ""
    return f"{head}event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def create_admin_router(
    get_gateway: Callable[[Request], Gateway],
    get_executor: Callable[[Request], Executor],
) -> APIRouter:
    def bind_gateway(request: Request) -> None:
        request.state.gateway_getter = get_gateway

    # Router-level dependencies run before the route's own, so Gw can resolve the getter.
    router = APIRouter(tags=["gateway"], dependencies=[Depends(bind_gateway)])

    # ----- endpoints -----

    @router.get("/endpoints")
    def list_endpoints(gateway: Gw):
        return [endpoint_out(e) for e in gateway.list_endpoints()]

    @router.post("/endpoints", status_code=201)
    def create_endpoint(body: EndpointBody, gateway: Gw):
        with domain_errors():
            return endpoint_out(gateway.create_endpoint(body.model_dump()))

    @router.get("/endpoints/{endpoint_id}")
    def get_endpoint(endpoint_id: str, gateway: Gw):
        with domain_errors():
            return endpoint_out(gateway.get_endpoint(endpoint_id))

    @router.patch("/endpoints/{endpoint_id}")
    def update_endpoint(endpoint_id: str, body: EndpointPatch, gateway: Gw):
        with domain_errors():
            changes = body.model_dump(exclude_none=True)
            return endpoint_out(gateway.update_endpoint(endpoint_id, changes))

    @router.delete("/endpoints/{endpoint_id}", status_code=204)
    def delete_endpoint(endpoint_id: str, gateway: Gw):
        with domain_errors():
            gateway.delete_endpoint(endpoint_id)
        return Response(status_code=204)

    @router.post("/endpoints/{endpoint_id}/try")
    def try_endpoint(
        endpoint_id: str, payload: Annotated[Any, Body()], request: Request, gateway: Gw
    ):
        with domain_errors():
            endpoint = gateway.get_endpoint(endpoint_id)
        record = gateway.log_queued(endpoint, None, payload)
        gateway.log_running(record.id)
        started = time.perf_counter()
        result, message, status = None, None, 200
        try:
            result = get_executor(request).run(endpoint, payload)
        except Exception as error:
            status, message = error_status(error)
        latency = round((time.perf_counter() - started) * 1000, 2)
        gateway.log_finished(
            record.id, http_status=status, result=result, error=message, latency_ms=latency
        )
        if status != 200:
            return JSONResponse({"detail": message, "request_id": record.id}, status_code=status)
        return {
            "request_id": record.id,
            "status": "succeeded",
            "result": result,
            "latency_ms": latency,
        }

    # ----- tokens -----

    @router.get("/tokens")
    def list_tokens(gateway: Gw):
        return [token.public() for token in gateway.list_tokens()]

    @router.post("/tokens", status_code=201)
    def create_token(body: TokenBody, gateway: Gw):
        with domain_errors():
            token, raw = gateway.create_token(body.model_dump(exclude_none=True))
        return {**token.public(), "token": raw}

    @router.post("/tokens/{token_id}/revoke")
    def revoke_token(token_id: str, gateway: Gw):
        with domain_errors():
            return gateway.revoke_token(token_id).public()

    # ----- requests -----

    @router.get("/requests")
    def list_requests(
        gateway: Gw,
        endpoint: str | None = None,
        status: str | None = None,
        since: str | None = None,
        limit: int = 100,
    ):
        with domain_errors():
            rows = gateway.list_requests(
                endpoint_id=endpoint, status=status, since=since, limit=limit
            )
        return [request_out(row) for row in rows]

    @router.get("/requests/stats")
    def request_stats(gateway: Gw):
        return gateway.request_stats()

    @router.get("/requests/stream")
    async def request_stream(
        request: Request,
        gateway: Gw,
        since: str | None = None,
        max_seconds: float = MAX_STREAM_SECONDS,
    ):
        cursor = since or request.headers.get("last-event-id") or stamp(gateway.now())
        deadline = time.monotonic() + max(0.0, min(max_seconds, MAX_STREAM_SECONDS))

        async def stream():
            nonlocal cursor
            seen: dict[str, str] = {}  # request id -> updated_at already sent
            idle = 0.0
            yield "retry: 2000\n\n"
            while True:
                lookback = gateway.now() - timedelta(seconds=SSE_LOOKBACK_SECONDS)
                start = min(cursor, stamp(lookback))
                rows = await run_in_threadpool(gateway.requests_updated_since, start)
                fresh = [r for r in rows if seen.get(r.id) != r.updated_at]
                for row in fresh:
                    seen[row.id] = row.updated_at
                    cursor = max(cursor, row.updated_at)
                    yield sse("request", request_out(row), cursor)
                floor = stamp(lookback)
                seen = {k: v for k, v in seen.items() if v >= floor}
                if fresh:
                    idle = 0.0
                elif idle >= SSE_HEARTBEAT_SECONDS:
                    idle = 0.0
                    yield ": ping\n\n"
                if time.monotonic() >= deadline or await request.is_disconnected():
                    return
                await asyncio.sleep(SSE_POLL_SECONDS)
                idle += SSE_POLL_SECONDS

        return StreamingResponse(
            stream(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    @router.get("/requests/{request_id}")
    def get_request(request_id: str, gateway: Gw):
        with domain_errors():
            return request_out(gateway.get_request(request_id))

    # ----- info -----

    @router.get("/info")
    def info():
        try:
            per_minute = RateLimiter.from_env().per_minute
        except ValueError:
            per_minute = None
        return {
            "public_url": (os.environ.get(PUBLIC_URL_ENV) or DEFAULT_PUBLIC_URL).rstrip("/"),
            "rate_limit_per_minute": per_minute,
            "rate_limit_env": RATE_ENV,
        }

    return router
