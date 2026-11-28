"""Shared FastAPI dependencies and helpers of the studio route modules.

Only what two or more route modules use lives here; everything else stays with its only
user under falco.studio.routes.
"""

from collections.abc import Iterator
from contextlib import contextmanager
from types import ModuleType
from typing import Annotated

from fastapi import Depends, HTTPException, Request

from falco.storage import projects
from falco.storage import repository as repo
from falco.storage.db import Connection, connect
from falco.storage.projects import DEFAULT_PROJECT

DEFAULT_NAME = repo.DEFAULT_NAME


def hooks() -> ModuleType:
    """The falco.studio.app module, looked up at call time.

    It owns the patchable hooks (load_classifier and the request limits used by
    check_limits) that tests replace on falco.studio.app, so routes must resolve them there
    on every request instead of binding them at import time. Imported lazily because
    falco.studio.app imports the route modules.
    """
    import falco.studio.app as studio

    return studio


def named(raw: str) -> str:
    """A dataset name (A-Z a-z 0-9 _ -) or fail with 400."""
    try:
        return repo.check_name(raw)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error


def current_project(request: Request) -> str:
    """The project of the request: {project} in the path, else the default one (400/404)."""
    project_id = request.path_params.get("project", DEFAULT_PROJECT)
    try:
        projects.check_project_id(project_id)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    with connect(request.app.state.db_path) as conn:
        if projects.get_project(conn, project_id) is None:
            raise HTTPException(status_code=404, detail=f"unknown project: {project_id}")
    return project_id


Project = Annotated[str, Depends(current_project)]


@contextmanager
def database(request: Request) -> Iterator[Connection]:
    """A connection to the studio database, closed when the request is done."""
    with connect(request.app.state.db_path) as conn:
        yield conn


def active_classifier(request: Request, project: str):
    from falco.studio.autoload import ensure_classifier

    classifier = ensure_classifier(request.app, project)
    if classifier is None:
        raise HTTPException(status_code=409, detail="no model loaded: POST models/load")
    return classifier
