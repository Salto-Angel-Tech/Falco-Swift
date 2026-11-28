"""Studio routes that manage the projects (tenants) themselves, under /api/projects."""

from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, model_validator

from falco.storage import projects
from falco.storage.model_store import LocalModelStore, ModelStoreError
from falco.storage.projects import DEFAULT_PROJECT
from falco.studio.deps import Project, database

projects_router = APIRouter(prefix="/api/projects", tags=["projects"])


class ProjectBody(BaseModel):
    """Without an id, the server generates one from the (then required) name."""

    id: str | None = None
    name: str | None = None
    settings: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def _id_or_name(self) -> "ProjectBody":
        if self.id is None and not (self.name and self.name.strip()):
            raise ValueError("a project needs a name when no id is given")
        return self


class SettingsBody(BaseModel):
    settings: dict[str, Any]


def project_details(conn, project_id: str) -> dict:
    return {
        **projects.require_project(conn, project_id),
        "models": projects.list_models(conn, project_id),
    }


@projects_router.get("")
def list_projects(request: Request):
    with database(request) as conn:
        return projects.list_projects(conn)


@projects_router.post("", status_code=201)
def create_project(body: ProjectBody, request: Request):
    with database(request) as conn:
        try:
            return projects.create_project(conn, body.id, body.name, body.settings)
        except projects.ProjectExists as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        except ValueError as error:
            raise HTTPException(status_code=400, detail=str(error)) from error


@projects_router.get("/{project}")
def get_project(request: Request, project: Project):
    with database(request) as conn:
        return project_details(conn, project)


@projects_router.patch("/{project}/settings")
def update_settings(body: SettingsBody, request: Request, project: Project):
    with database(request) as conn:
        projects.update_settings(conn, project, body.settings)
        return project_details(conn, project)


@projects_router.delete("/{project}")
def delete_project(request: Request, project: Project):
    """Delete the project, every row it owns and its models (the models/<project>/ folder,
    and its prefix in the bucket with a remote model store)."""
    if project == DEFAULT_PROJECT:
        raise HTTPException(status_code=400, detail="the default project cannot be deleted")
    app = request.app
    if any(job["status"] in ("queued", "running") for job in app.state.jobs.list(project)):
        raise HTTPException(status_code=409, detail="the project has running jobs: cancel them")
    with database(request) as conn:
        projects.delete_project(conn, project)
    app.state.classifiers.pop(project, None)
    app.state.active_models.pop(project, None)
    LocalModelStore(app.state.root).delete_project(project)
    store = app.state.model_store
    if store.kind != "local":
        try:
            store.delete_project(project)
        except ModelStoreError as error:
            raise HTTPException(
                status_code=502,
                detail=f"project deleted, but its stored models were not: {error}",
            ) from error
    return {"deleted": project}
