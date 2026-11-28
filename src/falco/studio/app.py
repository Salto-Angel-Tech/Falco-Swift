"""Falco Studio: a local web UI backend to edit questions, run tag/train jobs and try models.

    uv run falco studio --host 127.0.0.1 --port 8001

Everything belongs to a project (tenant): /api/projects/{id}/... works inside project
{id} and sees nothing of the others (datasets, agents, graphs, jobs, models and the loaded
model); the plain /api/... routes are the "default" project. /api/projects manages the
projects themselves.

Every dataset (question sets, labelled data, state pools, case sets) lives in the SQLite
database FALCO_DB (default: falco.db, relative to the root) and is addressed by name. Every
file the API touches is confined to FALCO_STUDIO_ROOT (default: the current directory) and
job history lives in FALCO_STUDIO_STATE (default: .falco_studio, relative to the root).
The model module (torch) is imported lazily, only when a model is loaded. If web/dist
exists (relative to the root, or FALCO_STUDIO_WEB_DIST when set) it is served at "/" after
the API routes.

This module builds the app from the per-domain routers in falco.studio.routes. It also owns
the patchable hooks (load_classifier and the request limits) that the routes resolve here
at call time through falco.studio.deps.hooks().
"""

import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import APIRouter, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from falco.adk.adapters.falco_router import ClassifierRouter
from falco.adk.api import create_adk_router
from falco.adk.domain import ModelUnavailable
from falco.adk.service import FalcoADK, build_adk
from falco.catalog.live import LiveCatalog
from falco.http_logging import install_error_logging
from falco.questions.schema import normalize_state, options_of, validate_question
from falco.storage.db import resolve_db_path
from falco.storage.model_store import ModelStore, model_store_from_env
from falco.studio.autoload import ensure_classifier, trained_questions
from falco.studio.deps import current_project
from falco.studio.gateway import gateway_router
from falco.studio.jobs import JobManager
from falco.studio.routes import datasets, evaluate, jobs, models
from falco.studio.routes.models import catalog_router
from falco.studio.routes.projects import projects_router

WEB_DIST = Path("web") / "dist"  # relative to the studio root
CORS_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"]


# ---------- limits (identical to the API, which cannot be imported without torch) ----------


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


MAX_QUESTIONS = env_limit("FALCO_MAX_QUESTIONS", 20)
MAX_OPTIONS = env_limit("FALCO_MAX_OPTIONS", 20)
MAX_STATE_CHARS = env_limit("FALCO_MAX_STATE_CHARS", 20_000)


def check_limits(state: Any, questions: dict[str, dict]) -> None:
    """Reject requests big enough to exhaust memory or stall the model (as the API does)."""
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


def load_classifier(folder: str):
    """Load a trained model. Imported lazily: torch is heavy and tests replace this."""
    from falco.inference.model import Classifier

    return Classifier(folder)


# ---------- routers ----------

# The per-project routes, in their original registration order.
router = APIRouter()
router.include_router(datasets.router)
router.include_router(jobs.router)
router.include_router(models.router)
router.include_router(evaluate.router)


def studio_adk(request: Request) -> FalcoADK:
    """FalcoADK of the request's project, routing with its loaded model (409 when none)."""
    app = request.app
    project = current_project(request)

    def get_router() -> ClassifierRouter:
        classifier = ensure_classifier(app, project)
        if classifier is None:
            raise ModelUnavailable("no model loaded: POST models/load")
        return ClassifierRouter(classifier)

    return build_adk(
        app.state.db_path,
        project,
        get_router,
        trained_questions=lambda: trained_questions(app, project),
    )


# ---------- app ----------


def create_app(
    root: Path | str | None = None,
    state_dir: Path | str | None = None,
    scripts: dict[str, Path] | None = None,
    web_dist: Path | str | None = WEB_DIST,
    db_path: Path | str | None = None,
    model_store: ModelStore | None = None,
) -> FastAPI:
    """Build the studio app.

    Defaults come from FALCO_STUDIO_ROOT, FALCO_STUDIO_STATE, FALCO_DB (the SQLite database),
    FALCO_STUDIO_WEB_DIST (the built UI) and FALCO_MODEL_STORE with its FALCO_S3_* settings
    (where model weights live; local folders by default); relative paths resolve from the
    root. Explicit arguments win.
    """
    root = Path(root or os.environ.get("FALCO_STUDIO_ROOT") or Path.cwd()).resolve()
    state_dir = Path(state_dir or os.environ.get("FALCO_STUDIO_STATE") or ".falco_studio")
    if not state_dir.is_absolute():
        state_dir = root / state_dir
    db_path = resolve_db_path(str(db_path) if db_path else None, base=root)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        yield
        app.state.jobs.shutdown()
        app.state.classifiers.clear()

    app = FastAPI(title="Falco Studio", lifespan=lifespan)
    app.state.root = root
    app.state.db_path = db_path
    app.state.model_store = model_store or model_store_from_env(root)
    app.state.jobs = JobManager(root, state_dir, scripts=scripts, db_path=db_path)
    # The loaded model of each project: projects never share one.
    app.state.classifiers = {}
    app.state.active_models = {}
    app.state.model_catalog = LiveCatalog()
    app.add_middleware(
        CORSMiddleware,
        allow_origins=CORS_ORIGINS,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(projects_router)
    app.include_router(catalog_router)
    # The same routes per project, and unprefixed for the default project.
    app.include_router(router, prefix="/api/projects/{project}")
    app.include_router(router, prefix="/api")
    adk_router = create_adk_router(studio_adk)
    app.include_router(adk_router, prefix="/api/projects/{project}/adk")
    app.include_router(adk_router, prefix="/api/adk")
    app.include_router(gateway_router, prefix="/api/projects/{project}/gateway")
    app.include_router(gateway_router, prefix="/api/gateway")
    install_error_logging(app)
    if web_dist is WEB_DIST:
        web_dist = os.environ.get("FALCO_STUDIO_WEB_DIST") or WEB_DIST
    if web_dist is not None and not Path(web_dist).is_absolute():
        web_dist = root / web_dist
    if web_dist is not None and Path(web_dist).is_dir():
        app.mount("/", StaticFiles(directory=web_dist, html=True), name="web")
    return app


app = create_app()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8001)
