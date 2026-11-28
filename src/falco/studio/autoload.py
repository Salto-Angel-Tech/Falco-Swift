"""Load a project's active model on first use, so a restart does not leave it unloaded.

The classifier lives only in app.state; the database remembers which model is active.
The first request that needs it loads that model from its folder, once, under a lock. A
model kept in a remote store (s3) is fetched into the local cache first.
"""

import threading
from pathlib import Path

from falco.storage import projects
from falco.storage.db import connect
from falco.storage.model_store import logical_folder, ref_from_row

_LOAD_LOCK = threading.Lock()


def active_folder(root: Path, project: str, stored: str) -> Path | None:
    """The stored path of the active model as one of the project's model folders, else None."""
    from falco.studio.routes.models import model_folders

    path = Path(stored)
    folder = (path if path.is_absolute() else root / path).resolve()
    allowed = {candidate.resolve() for candidate in model_folders(root, project)}
    return folder if folder in allowed else None


def trained_questions(app, project: str) -> list[tuple[str, list[str]]] | None:
    """(instructions, options) of the choice questions the active model was trained on.

    None when that is unknown: no active model, a folder outside the project, or a model
    trained before ``metrics.json`` recorded its dataset.
    """
    import json

    from falco.storage import repository as repo

    with connect(app.state.db_path) as conn:
        active = projects.active_model(conn, project)
        if active is None:
            return None
        if active["store"] != "local":
            metrics = (active["meta"] or {}).get("metrics")
        else:
            folder = active_folder(app.state.root, project, active["path"])
            if folder is None:
                return None
            try:
                metrics = json.loads((folder / "metrics.json").read_text(encoding="utf-8"))
            except (OSError, ValueError):
                return None
        dataset = metrics.get("dataset") if isinstance(metrics, dict) else None
        if not isinstance(dataset, str):
            return None
        try:
            return repo.dataset_choice_questions(conn, project, dataset)
        except ValueError:
            return None


def ensure_classifier(app, project: str):
    """The loaded classifier of project, loading its active model first when needed.

    Returns None when the project has no active model, or its folder is gone, outside the
    project's model folders or unloadable; callers keep answering 409 in that case.
    """
    classifier = app.state.classifiers.get(project)
    if classifier is not None:
        return classifier
    with _LOAD_LOCK:
        classifier = app.state.classifiers.get(project)
        if classifier is not None:
            return classifier
        with connect(app.state.db_path) as conn:
            active = projects.active_model(conn, project)
        if active is None:
            return None

        from falco.studio.deps import hooks
        from falco.studio.routes.models import model_info

        root: Path = app.state.root
        if active["store"] != "local":
            store = app.state.model_store
            if store.kind != active["store"]:
                return None  # e.g. an s3 model while the studio runs on local folders
            try:
                folder = store.fetch(ref_from_row(project, active))
                classifier = hooks().load_classifier(str(folder))
            except (OSError, KeyError, ValueError, RuntimeError):
                return None
            relative = logical_folder(project, active["name"])
        else:
            folder = active_folder(root, project, active["path"])
            if folder is None:
                return None
            try:
                classifier = hooks().load_classifier(str(folder))
            except (OSError, KeyError, ValueError, RuntimeError):
                return None
            relative = folder.relative_to(root.resolve()).as_posix()
        app.state.classifiers[project] = classifier
        app.state.active_models[project] = model_info(classifier, relative)
        return classifier
