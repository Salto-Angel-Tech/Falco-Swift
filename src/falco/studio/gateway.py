"""Studio wiring of the gateway admin routes (falco.gateway.admin_api).

The studio manages endpoints, tokens and the request log of the request's project, and
can run an endpoint once ("Try it") with its own model loading: graphs route with the
project's loaded model (ensure_classifier) and model endpoints load their named model,
confined to the project's model folders, through the patchable hooks().load_classifier.
"""

import threading
from pathlib import Path

from fastapi import Request

from falco.adk.adapters.falco_router import ClassifierRouter
from falco.adk.domain import ModelUnavailable
from falco.adk.service import FalcoADK, build_adk
from falco.gateway.admin_api import create_admin_router
from falco.gateway.executors import Executor, ModelCache
from falco.gateway.service import Gateway, build_gateway
from falco.storage import repository as repo
from falco.storage.db import connect
from falco.storage.model_store import ref_from_uri
from falco.studio.autoload import active_folder, ensure_classifier, trained_questions
from falco.studio.deps import current_project, hooks

_CACHE_LOCK = threading.Lock()


def studio_gateway(request: Request) -> Gateway:
    return build_gateway(request.app.state.db_path, current_project(request))


def _model_cache(app) -> ModelCache:
    """One cache per app; model folders must be the project's own (as autoload checks)."""
    with _CACHE_LOCK:
        cache = getattr(app.state, "gateway_models", None)
        if cache is None:
            root: Path = app.state.root

            def load(folder: str):
                if folder.startswith("s3://"):  # a model of the remote store: cache it first
                    folder = str(app.state.model_store.fetch(ref_from_uri(folder)))
                return hooks().load_classifier(folder)

            cache = ModelCache(app.state.db_path, load, base_dir=root)
            app.state.gateway_models = cache
        return cache


def _is_stored(app, path: str) -> bool:
    """An s3:// model while the studio runs on that remote store."""
    return path.startswith("s3://") and app.state.model_store.kind == "s3"


def studio_executor(request: Request) -> Executor:
    app = request.app

    def adk_for(project: str) -> FalcoADK:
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

    def classifier_for(project: str, name: str):
        with connect(app.state.db_path) as conn:
            row = conn.execute(
                "SELECT path FROM models WHERE project_id = ? AND name = ?", (project, name)
            ).fetchone()
        stored = row is not None and _is_stored(app, row["path"])
        if not stored and (
            row is None or active_folder(app.state.root, project, row["path"]) is None
        ):
            raise ModelUnavailable(f"model {name!r} is not one of this project's model folders")
        return _model_cache(app).get(project, name)

    def questions_for(project: str, name: str) -> dict:
        with connect(app.state.db_path) as conn:
            return repo.load_question_set(conn, project, name)

    return Executor(
        adk_for=adk_for,
        classifier_for=classifier_for,
        questions_for=questions_for,
        check_limits=lambda state, questions: hooks().check_limits(state, questions),
    )


gateway_router = create_admin_router(studio_gateway, studio_executor)
