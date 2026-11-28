"""Log why HTTP requests fail, for every route of `falco serve` and the studio.

uvicorn's access log only prints the status line ("POST /api/evaluate 409"), and the reason
travels in the response body alone. ``install_error_logging(app)`` adds exception handlers
that log the request line, status and detail of every 4xx/5xx raised as an HTTPException
and of every malformed body (422), then answer exactly as FastAPI would.

The logger is ``falco.http``; FALCO_LOG_LEVEL sets its level (default INFO).
"""

import logging
import os

from fastapi import FastAPI, Request
from fastapi.exception_handlers import (
    http_exception_handler,
    request_validation_exception_handler,
)
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException as StarletteHTTPException

LOG_LEVEL_ENV = "FALCO_LOG_LEVEL"
LOGGER_NAME = "falco.http"

logger = logging.getLogger(LOGGER_NAME)


def configure_logging() -> None:
    """Give the logger a uvicorn-like stderr handler once; level from FALCO_LOG_LEVEL.

    uvicorn only configures its own loggers, so without a handler these records would be
    printed bare (or dropped below WARNING). The logger keeps propagating, so an application
    that configures logging itself still receives them.
    """
    logger.setLevel(os.environ.get(LOG_LEVEL_ENV, "INFO").upper())
    if logger.handlers:
        return
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("%(levelname)-9s [%(name)s] %(message)s"))
    logger.addHandler(handler)


def _request_line(request: Request) -> str:
    return f"{request.method} {request.url.path}"


def describe_http_error(request: Request, error: StarletteHTTPException) -> str:
    """Request line, status, the error that caused it and every detail it carries."""
    cause = error.__cause__
    kind = type(cause).__name__ if cause is not None else "HTTPException"
    lines = [f"{_request_line(request)} -> {error.status_code} {kind}: {error.detail}"]
    details = getattr(cause, "errors", None)  # e.g. every rule an invalid graph broke
    if isinstance(details, list) and all(isinstance(item, str) for item in details):
        lines += [f"  - {item}" for item in details]
    return "\n".join(lines)


def install_error_logging(app: FastAPI) -> None:
    """Log every failed request with its reason; responses are unchanged."""
    configure_logging()

    # Starlette types every handler as (Request, Exception); narrow inside instead.
    async def log_http_error(request: Request, error: Exception):
        assert isinstance(error, StarletteHTTPException)
        if error.status_code >= 500:
            # The traceback of the original error (provider timeout, missing key...).
            logger.error(describe_http_error(request, error), exc_info=error.__cause__ or error)
        elif error.status_code >= 400:
            logger.warning(describe_http_error(request, error))
        return await http_exception_handler(request, error)

    async def log_validation_error(request: Request, error: Exception):
        assert isinstance(error, RequestValidationError)
        lines = [f"{_request_line(request)} -> 422 RequestValidationError"]
        for item in error.errors():
            where = ".".join(str(part) for part in item.get("loc", ()))
            lines.append(f"  - {where}: {item.get('msg')}")
        logger.warning("\n".join(lines))
        return await request_validation_exception_handler(request, error)

    app.add_exception_handler(StarletteHTTPException, log_http_error)
    app.add_exception_handler(RequestValidationError, log_validation_error)
