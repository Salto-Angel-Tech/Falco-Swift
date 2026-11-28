"""Studio routes for a project's trained models (list, delete, load, decide) and the
project-independent model catalog (/api/models/catalog).

Model loading goes through hooks().load_classifier, so torch is only imported when a model
is actually loaded.

Where the weights live is app.state.model_store (falco.storage.model_store). With local
folders the models are read from disk as always; with a remote store (s3) they are listed
from the database rows, fetched into the local cache to load, and deleted from the bucket.
Either way a model is shown as the folder ``models/<project>/<name>``.
"""

import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from falco.catalog import UnknownModelKind, UnknownModelProvider, default_model, merge_models
from falco.storage import projects
from falco.storage.model_store import (
    ModelRef,
    ModelStore,
    ModelStoreError,
    logical_folder,
    ref_from_row,
)
from falco.storage.projects import DEFAULT_PROJECT, MODELS_DIR
from falco.studio.autoload import ensure_classifier
from falco.studio.deps import Project, active_classifier, database, hooks, named
from falco.studio.jobs import resolve_in_root, scoped_output

METRICS_FILE = "metrics.json"  # written by falco train next to the weights
ACTIVE_JOB_STATUSES = ("queued", "running")

router = APIRouter()


class LoadRequest(BaseModel):
    folder: str


class DecideRequest(BaseModel):
    state: Any = Field(description="the text (or JSON) to judge")
    questions: dict[str, dict] = Field(description="question name -> question definition")


def confined(request: Request, raw: str, suffix: str | None = None) -> Path:
    """Resolve a path inside the studio root or fail with 400."""
    try:
        path = resolve_in_root(request.app.state.root, raw)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    if suffix and path.suffix.lower() != suffix:
        raise HTTPException(status_code=400, detail=f"path must end with {suffix}: {raw!r}")
    return path


def relative(request: Request, path: Path) -> str:
    return path.relative_to(request.app.state.root).as_posix()


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def model_info(classifier, folder: str) -> dict:
    return {
        "folder": folder,
        "device": classifier.device,
        "max_len": classifier.max_len,
        "temperature": round(float(classifier.model.temperature), 4),
    }


def model_folders(root: Path, project: str) -> list[Path]:
    """The folders a project may load: models/<project>/*, plus the legacy model folders
    at the root for the default project."""
    own = root / MODELS_DIR / project
    folders = sorted(p for p in own.iterdir() if p.is_dir()) if own.is_dir() else []
    if project == DEFAULT_PROJECT:
        legacy = []
        for folder in sorted(p for p in root.iterdir() if p.is_dir() and p.name != MODELS_DIR):
            complete = (folder / "config.json").is_file() and (folder / "head.pt").is_file()
            if folder.name.startswith("model_") or complete:
                legacy.append(folder)
        folders = legacy + folders
    return folders


def model_store(request: Request) -> ModelStore:
    return request.app.state.model_store


def is_remote(store: ModelStore) -> bool:
    return store.kind != "local"


def remote_row(conn, store: ModelStore, project: str, name: str) -> dict | None:
    """The row of a model kept in the (remote) store, else None."""
    row = projects.get_model(conn, project, name)
    return row if row is not None and row["store"] == store.kind else None


def remote_entry(project: str, row: dict, active: dict | None) -> dict:
    """The /models entry of a stored model, from its row alone (no disk or bucket reads)."""
    meta = row["meta"] or {}
    config, metrics = meta.get("config"), meta.get("metrics")
    folder = logical_folder(project, row["name"])
    return {
        "folder": folder,
        "name": row["name"],
        "base": row["base"] or (config.get("base") if isinstance(config, dict) else None),
        "config": config if isinstance(config, dict) else None,
        "metrics": metrics if isinstance(metrics, dict) else None,
        "complete": bool(meta.get("complete")),
        "mtime": float(meta.get("mtime") or 0.0),
        "active": active is not None and active["folder"] == folder,
    }


def read_optional_json(path: Path) -> Any:
    """The JSON content of path, or None when it is missing or unreadable."""
    try:
        return read_json(path) if path.is_file() else None
    except (OSError, ValueError):
        return None


@router.get("/models")
def list_models(request: Request, project: Project):
    root: Path = request.app.state.root
    ensure_classifier(request.app, project)
    active = request.app.state.active_models.get(project)
    store = model_store(request)
    with database(request) as conn:
        rows = projects.list_models(conn, project)
    if is_remote(store):
        return [remote_entry(project, row, active) for row in rows if row["store"] == store.kind]
    bases = {model["name"]: model["base"] for model in rows}
    models = []
    for folder in model_folders(root, project):
        config_path = folder / "config.json"
        complete = config_path.is_file() and (folder / "head.pt").is_file()
        config = read_optional_json(config_path)
        metrics = read_optional_json(folder / METRICS_FILE)
        stamp = config_path if config_path.is_file() else folder
        name = relative(request, folder)
        base = bases.get(folder.name) or (config.get("base") if isinstance(config, dict) else None)
        models.append(
            {
                "folder": name,
                "name": folder.name,
                "base": base,
                "config": config,
                "metrics": metrics if isinstance(metrics, dict) else None,
                "complete": complete,
                "mtime": stamp.stat().st_mtime,
                "active": active is not None and active["folder"] == name,
            }
        )
    return models


@router.delete("/models/{name}")
def delete_model(name: str, request: Request, project: Project):
    """Delete one trained model of the project: its folder under models/<project>/ (or its
    objects in the store) and its row. The loaded or active model and models of a project
    that is training are kept."""
    name = named(name)
    root: Path = request.app.state.root
    store = model_store(request)
    if is_remote(store):
        with database(request) as conn:
            row = remote_row(conn, store, project, name)
        if row is None:
            raise HTTPException(status_code=404, detail=f"unknown model: {name}")
        ref = ref_from_row(project, row)
        shown = logical_folder(project, name)
    else:
        try:
            folder = root / scoped_output(root, project, name)
        except ValueError as error:
            raise HTTPException(status_code=400, detail=str(error)) from error
        if not folder.is_dir() or folder not in model_folders(root, project):
            raise HTTPException(status_code=404, detail=f"unknown model: {name}")
        ref = ModelRef("local", project, name, str(folder))
        shown = relative(request, folder)
    loaded = request.app.state.active_models.get(project)
    if loaded is not None and loaded["folder"] == shown:
        raise HTTPException(status_code=409, detail="the loaded model cannot be deleted")
    jobs = request.app.state.jobs.list(project=project)
    if any(job["kind"] == "train" and job["status"] in ACTIVE_JOB_STATUSES for job in jobs):
        raise HTTPException(status_code=409, detail="a training is running: wait or cancel it")
    with database(request) as conn:
        active = projects.active_model(conn, project)
        if active is not None and active["name"] == name:
            raise HTTPException(
                status_code=409, detail="the active model cannot be deleted: load another first"
            )
        if is_remote(store):
            try:
                store.delete(ref)  # objects first: a failure keeps the row to retry
            except ModelStoreError as error:
                raise HTTPException(status_code=502, detail=str(error)) from error
        projects.delete_model(conn, project, name)
    if not is_remote(store):
        store.delete(ref)
    return {"deleted": name}


@router.get("/models/active")
def active_model(request: Request, project: Project):
    ensure_classifier(request.app, project)
    return {"active": request.app.state.active_models.get(project)}


def load_remote_model(body: LoadRequest, request: Request, project: str, store: ModelStore):
    """Load a model registered in the remote store: fetch it into the cache, then load."""
    prefix = f"{MODELS_DIR}/{project}/"
    name = body.folder.removeprefix(prefix) if body.folder.startswith(prefix) else ""
    with database(request) as conn:
        row = remote_row(conn, store, project, name) if name and "/" not in name else None
    if row is None:
        raise HTTPException(
            status_code=400,
            detail=f"{body.folder!r} is not a stored model of project {project} "
            f"(they are {prefix}<name>)",
        )
    try:
        folder = store.fetch(ref_from_row(project, row))
        classifier = hooks().load_classifier(str(folder))
    except (OSError, KeyError, ValueError, RuntimeError) as error:
        raise HTTPException(
            status_code=400, detail=f"cannot load {body.folder!r}: {type(error).__name__}: {error}"
        ) from error
    info = model_info(classifier, logical_folder(project, name))
    request.app.state.classifiers[project] = classifier
    request.app.state.active_models[project] = info
    with database(request) as conn:
        projects.activate_model(conn, project, name)
    return info


@router.post("/models/load")
def load_model(body: LoadRequest, request: Request, project: Project):
    store = model_store(request)
    if is_remote(store):
        return load_remote_model(body, request, project, store)
    folder = confined(request, body.folder)
    if not folder.is_dir():
        raise HTTPException(status_code=400, detail=f"not a model folder: {body.folder!r}")
    if folder not in model_folders(request.app.state.root, project):
        raise HTTPException(
            status_code=400,
            detail=f"{body.folder!r} is not a model of project {project} "
            f"(they live in {MODELS_DIR}/{project}/)",
        )
    try:
        classifier = hooks().load_classifier(str(folder))
    except (OSError, KeyError, ValueError, RuntimeError) as error:
        raise HTTPException(
            status_code=400, detail=f"cannot load {body.folder!r}: {type(error).__name__}: {error}"
        ) from error
    info = model_info(classifier, relative(request, folder))
    request.app.state.classifiers[project] = classifier
    request.app.state.active_models[project] = info
    with database(request) as conn:
        projects.register_model(conn, project, folder.name, info["folder"])
        projects.activate_model(conn, project, folder.name)
    return info


@router.post("/decide")
def decide(body: DecideRequest, request: Request, project: Project):
    classifier = active_classifier(request, project)
    try:
        hooks().check_limits(body.state, body.questions)
        return classifier.prediction(body.state, body.questions)
    except (ValueError, KeyError) as error:
        raise HTTPException(status_code=400, detail=str(error)) from error


# ---------- model catalog (not per project) ----------

catalog_router = APIRouter(prefix="/api/models", tags=["models"])


@catalog_router.get("/catalog")
def model_catalog(request: Request, kind: str, provider: str | None = None, refresh: bool = False):
    """The models a select offers: default, curated entries, then live provider ids."""
    if kind == "encoder":
        provider = None
    try:
        default = default_model(kind, provider)
    except (UnknownModelKind, UnknownModelProvider) as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    live_ids, warning = request.app.state.model_catalog.models(kind, provider, refresh=refresh)
    return {
        "kind": kind,
        "provider": provider,
        "models": merge_models(kind, provider, live_ids),
        "default": default,
        "live": live_ids is not None,
        "warning": warning,
    }
