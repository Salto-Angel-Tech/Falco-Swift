"""Step 3: serve the trained student model over HTTP.

    falco serve --port 8000

The model folder comes from the MODEL_S1 environment variable, else the active model of
the project (FALCO_PROJECT, else "default") in the database, else model_s1. MODEL_S1 and
the active model may also be an s3://<bucket>/<project>/<name>/<version> uri: with
FALCO_MODEL_STORE=s3 it is fetched into the local model cache before loading.
Request size limits come from FALCO_MAX_QUESTIONS, FALCO_MAX_OPTIONS and
FALCO_MAX_STATE_CHARS.

It serves the public gateway (falco.gateway.public_api) for every project: endpoints
published in the studio, called with per-project API keys. Its docs are at /v1/docs.

The legacy routes (/v1/decide and the ADK admin API at /v1/adk) are only mounted when
FALCO_GATEWAY_TOKEN is set, and then need it as a bearer token. Without the token only the
key-protected gateway (and /health) is served, so the server is safe to expose.
With FALCO_SERVE_ALL_PROJECTS=1 (`falco serve` without --project) a missing default model
is not fatal: /v1/decide answers 503 and gateway endpoints load their models on demand.
"""

import logging
import os
import sqlite3
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from fastapi.openapi.docs import get_swagger_ui_html
from fastapi.openapi.utils import get_openapi
from pydantic import BaseModel, Field

from falco.adk.adapters.falco_router import ClassifierRouter
from falco.adk.api import create_adk_router
from falco.adk.domain import ModelUnavailable
from falco.adk.service import FalcoADK, build_adk
from falco.auth import gateway_token, require_gateway_token
from falco.gateway.executors import DEFAULT_MAX_MODELS, Executor, ModelCache
from falco.gateway.public_api import PublicGateway, create_public_router, env_int
from falco.http_logging import install_error_logging
from falco.inference.model import Classifier
from falco.questions.schema import normalize_state, options_of, validate_question
from falco.storage import repository as repo
from falco.storage.db import connect, resolve_db_path
from falco.storage.model_store import ModelStoreError, fetch_location
from falco.storage.projects import resolve_project

logger = logging.getLogger(__name__)
# uvicorn prints this logger, so the line about mounted surfaces shows at startup
startup_logger = logging.getLogger("uvicorn.error")
ALL_PROJECTS_ENV = "FALCO_SERVE_ALL_PROJECTS"


def env_limit(name: str, default: int) -> int:
    """Read a positive integer limit from the environment."""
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


DEFAULT_MODEL_FOLDER = "model_s1"


def resolve_model_folder(db_path: Path | str, project: str) -> str:
    """MODEL_S1, else the project's active model (its folder or s3:// uri), else model_s1.

    The database is opened read-only: picking a model never creates or migrates it, so a
    database older than the model-store columns is read by its path alone.
    """
    if os.environ.get("MODEL_S1"):
        return os.environ["MODEL_S1"]
    try:
        conn = sqlite3.connect(f"{Path(db_path).resolve().as_uri()}?mode=ro", uri=True)
        try:
            try:
                row = conn.execute(
                    "SELECT COALESCE(NULLIF(uri, ''), path) FROM models"
                    " WHERE project_id = ? AND active = 1",
                    (project,),
                ).fetchone()
            except sqlite3.OperationalError:  # no uri column yet
                row = conn.execute(
                    "SELECT path FROM models WHERE project_id = ? AND active = 1", (project,)
                ).fetchone()
        finally:
            conn.close()
    except sqlite3.Error:
        row = None
    return row[0] if row else DEFAULT_MODEL_FOLDER


MAX_QUESTIONS = env_limit("FALCO_MAX_QUESTIONS", 20)
MAX_OPTIONS = env_limit("FALCO_MAX_OPTIONS", 20)
MAX_STATE_CHARS = env_limit("FALCO_MAX_STATE_CHARS", 20_000)


def all_projects() -> bool:
    return os.environ.get(ALL_PROJECTS_ENV) == "1"


def build_public_gateway(db_path: Path) -> PublicGateway:
    """The gateway of every project: models load lazily per project, relative to the cwd."""
    models = ModelCache(
        db_path,
        # looked up per call so tests can replace it; s3:// models go through the cache
        lambda folder: Classifier(fetch_location(folder, Path.cwd())),
        base_dir=Path.cwd(),
        max_models=env_int("FALCO_GATEWAY_MAX_MODELS", DEFAULT_MAX_MODELS),
    )

    def adk_for(project: str) -> FalcoADK:
        return build_adk(db_path, project, lambda: ClassifierRouter(models.get(project, None)))

    def questions_for(project: str, name: str) -> dict:
        with connect(db_path) as conn:
            return repo.load_question_set(conn, project, name)

    executor = Executor(
        adk_for=adk_for,
        classifier_for=models.get,
        questions_for=questions_for,
        check_limits=lambda state, questions: check_limits(state, questions),
    )
    return PublicGateway(db_path, executor)


def surfaces_line(legacy: bool) -> str:
    """One startup line saying which HTTP surfaces this server mounts."""
    state = (
        "enabled (need FALCO_GATEWAY_TOKEN)"
        if legacy
        else "disabled (set FALCO_GATEWAY_TOKEN to enable)"
    )
    return f"public gateway /v1/endpoints: enabled; legacy /v1/adk and /v1/decide: {state}"


def load_default_model(app: FastAPI, db_path: Path) -> None:
    """Load the model /v1/decide and /v1/adk route with; fatal unless serving all projects."""
    folder = resolve_model_folder(db_path, resolve_project())
    try:
        app.state.classifier = Classifier(fetch_location(folder, Path.cwd()))
        app.state.model_folder = folder
    except (OSError, KeyError, ValueError, ModelStoreError) as error:
        if not all_projects():
            raise RuntimeError(
                f"cannot load the model from {folder!r}: run `falco train` first "
                f"or point MODEL_S1 at a trained folder ({type(error).__name__}: {error})"
            ) from error
        logger.warning("no default model (%s): /v1/decide answers 503", type(error).__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Load the model once at startup instead of on every import of this module."""
    db_path = resolve_db_path()
    app.state.classifier, app.state.model_folder = None, None
    startup_logger.info(surfaces_line(app.state.legacy))
    if app.state.legacy:  # only the legacy routes use the default model
        load_default_model(app, db_path)
    app.state.public_gateway = build_public_gateway(db_path)
    app.state.public_gateway.purge_all()
    yield
    app.state.public_gateway.shutdown()
    app.state.classifier = None


def serve_adk(request: Request) -> FalcoADK:
    """FalcoADK of the FALCO_PROJECT project in the FALCO_DB database, routing with the served
    model."""
    state = request.app.state

    def get_router() -> ClassifierRouter:
        classifier = getattr(state, "classifier", None)
        if classifier is None:
            raise ModelUnavailable("the model is not loaded")
        return ClassifierRouter(classifier)

    return build_adk(resolve_db_path(), resolve_project(), get_router)


public_router = create_public_router(prefix="/v1")


def public_openapi():
    """The OpenAPI schema of the public gateway routes only."""
    return get_openapi(
        title="Falco public API",
        version="1",
        description="Call the models, agents and graphs published in Falco Studio. "
        "Send your API key as `Authorization: Bearer flk_...`.",
        routes=public_router.routes,
    )


def public_docs():
    return get_swagger_ui_html(openapi_url="/v1/openapi.json", title="Falco public API")


def create_app(legacy: bool | None = None) -> FastAPI:
    """The `falco serve` app. legacy (default: FALCO_GATEWAY_TOKEN is set) mounts /v1/decide,
    /v1/adk and the full /docs; without it only the gateway and /health are served."""
    legacy = gateway_token() is not None if legacy is None else legacy
    app = FastAPI(
        title="Falco",
        lifespan=lifespan,
        # the full schema documents the legacy routes; without them only /v1/docs exists
        openapi_url="/openapi.json" if legacy else None,
        docs_url="/docs" if legacy else None,
        redoc_url="/redoc" if legacy else None,
    )
    app.state.legacy = legacy
    if legacy:
        app.include_router(create_adk_router(serve_adk), prefix="/v1/adk")
        app.include_router(legacy_router)
    app.include_router(public_router)
    app.add_api_route("/v1/openapi.json", public_openapi, include_in_schema=False)
    app.add_api_route("/v1/docs", public_docs, include_in_schema=False)
    app.add_api_route("/health", health, methods=["GET"])
    install_error_logging(app)
    return app


class DecideRequest(BaseModel):
    state: Any = Field(description="the text (or JSON) to judge")
    questions: dict[str, dict] = Field(description="question name -> question definition")


def health(request: Request):
    """Liveness for anyone; model details only for holders of FALCO_GATEWAY_TOKEN."""
    try:
        require_gateway_token(request)
    except HTTPException:
        return {"status": "ok"}
    if gateway_token() is None:
        return {"status": "ok"}  # no token: the server may be public, so no details
    classifier = request.app.state.classifier
    if classifier is None:
        return {"status": "ok", "model": None}
    return {
        "status": "ok",
        "model": request.app.state.model_folder,
        "device": classifier.device,
        "max_len": classifier.max_len,
        "temperature": round(float(classifier.model.temperature), 4),
    }


def check_limits(state: Any, questions: dict[str, dict]) -> None:
    """Reject requests big enough to exhaust memory or stall the model."""
    if len(questions) > MAX_QUESTIONS:
        raise ValueError(f"too many questions: {len(questions)} (max {MAX_QUESTIONS})")
    state_chars = len(normalize_state(state))
    if state_chars > MAX_STATE_CHARS:
        raise ValueError(f"state is too long: {state_chars} characters (max {MAX_STATE_CHARS})")
    for name, question in questions.items():
        validate_question(name, question)
        count = len(options_of(question))
        if count > MAX_OPTIONS:
            raise ValueError(f"{name}: too many options: {count} (max {MAX_OPTIONS})")


legacy_router = APIRouter(dependencies=[Depends(require_gateway_token)])


@legacy_router.post("/v1/decide")
def decide(payload: DecideRequest, request: Request):
    classifier = request.app.state.classifier
    if classifier is None:
        raise HTTPException(status_code=503, detail="no default model is loaded")
    try:
        check_limits(payload.state, payload.questions)
        return classifier.prediction(payload.state, payload.questions)
    except (ValueError, KeyError) as error:
        raise HTTPException(status_code=400, detail=str(error)) from error


app = create_app()
