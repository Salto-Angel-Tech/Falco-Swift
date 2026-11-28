"""Run a published endpoint with the existing inference code.

| kind  | mode   | runs                                         |
|-------|--------|----------------------------------------------|
| model | decide | ``Classifier.prediction(state, questions)``  |
| graph | route  | ``FalcoADK.route``                           |
| graph | invoke | ``FalcoADK.invoke``                          |
| agent | ask    | ``FalcoADK.ask``                             |

Every dependency is injected, so the public API (`falco serve`, every project) and the
studio ("Try it") wire their own model loading. ``ModelCache`` loads trained models
lazily per (project, model) and keeps the most recently used few in memory.
"""

import threading
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import asdict
from pathlib import Path
from typing import Any

from falco.adk.domain import InvalidRequest, ModelUnavailable
from falco.adk.service import FalcoADK
from falco.gateway.domain import Endpoint
from falco.storage.db import connect
from falco.storage.projects import check_project_id

DEFAULT_MAX_TOKENS = 1024
DEFAULT_MAX_MODELS = 4


class Executor:
    def __init__(
        self,
        adk_for: Callable[[str], FalcoADK],
        classifier_for: Callable[[str, str], Any],
        questions_for: Callable[[str, str], dict],
        check_limits: Callable[[Any, dict], None],
    ):
        self.adk_for = adk_for
        self.classifier_for = classifier_for
        self.questions_for = questions_for
        self.check_limits = check_limits

    def run(self, endpoint: Endpoint, payload: Any) -> Any:
        """The endpoint's answer to payload, as JSON-ready data."""
        if not isinstance(payload, dict):
            raise InvalidRequest("the request body must be a JSON object")
        if endpoint.mode == "decide":
            return self._decide(endpoint, payload)
        query = payload.get("query")
        if not isinstance(query, str):
            raise InvalidRequest("query is required and must be a string")
        adk = self.adk_for(endpoint.project_id)
        if endpoint.mode == "route":
            return asdict(adk.route(endpoint.target_id, query))
        max_tokens = payload.get("max_tokens", DEFAULT_MAX_TOKENS)
        if endpoint.mode == "invoke":
            return asdict(adk.invoke(endpoint.target_id, query, max_tokens))
        if endpoint.mode == "ask":
            return asdict(adk.ask(endpoint.target_id, query, max_tokens))
        raise InvalidRequest(f"unsupported mode: {endpoint.mode}")

    def _decide(self, endpoint: Endpoint, payload: dict) -> dict:
        state = payload.get("state")
        if state is None or state == "":
            raise InvalidRequest("state is required")
        questions = payload.get("questions")
        if questions is None:
            question_set = endpoint.config.get("question_set")
            questions = (
                self.questions_for(endpoint.project_id, question_set) if question_set else {}
            )
            if not questions:
                raise InvalidRequest(
                    "questions are required: this endpoint has no question set to fall back on"
                )
        if not isinstance(questions, dict) or not questions:
            raise InvalidRequest("questions must be a non-empty object of name -> question")
        try:
            self.check_limits(state, questions)
        except (ValueError, KeyError) as error:
            raise InvalidRequest(str(error)) from error
        classifier = self.classifier_for(endpoint.project_id, endpoint.target_id)
        try:
            return classifier.prediction(state, questions)
        except (ValueError, KeyError) as error:
            raise InvalidRequest(str(error)) from error


class ModelCache:
    """Trained classifiers by (project, model name), loaded on first use.

    The path comes from the project's ``models`` row (relative paths resolve from
    base_dir); a model of another project is as unknown as a missing one. At most
    max_models stay loaded: the least recently used is dropped first.
    """

    def __init__(
        self,
        db_path: Path | str,
        loader: Callable[[str], Any],
        base_dir: Path | str,
        max_models: int = DEFAULT_MAX_MODELS,
    ):
        self.db_path = Path(db_path)
        self.loader = loader
        self.base_dir = Path(base_dir)
        self.max_models = max(1, max_models)
        self._models: OrderedDict[tuple[str, str, str], Any] = OrderedDict()
        self._lock = threading.Lock()

    def _row(self, project: str, name: str | None):
        with connect(self.db_path) as conn:
            if name is None:
                return conn.execute(
                    "SELECT name, path FROM models WHERE project_id = ? AND active = 1",
                    (project,),
                ).fetchone()
            return conn.execute(
                "SELECT name, path FROM models WHERE project_id = ? AND name = ?",
                (project, name),
            ).fetchone()

    def folder(self, path: str) -> Path:
        folder = Path(path)
        return folder if folder.is_absolute() else self.base_dir / folder

    def get(self, project: str, name: str | None) -> Any:
        """The classifier of model `name` (None: the project's active model)."""
        check_project_id(project)
        row = self._row(project, name)
        if row is None:
            if name is None:
                raise ModelUnavailable(f"project {project!r} has no active model")
            raise ModelUnavailable(f"unknown model in this project: {name!r}")
        key = (project, row["name"], row["path"])
        with self._lock:
            if key in self._models:
                self._models.move_to_end(key)
                return self._models[key]
            location = row["path"]  # an s3:// uri passes through; the loader fetches it
            target = location if location.startswith("s3://") else str(self.folder(location))
            try:
                classifier = self.loader(target)
            except (OSError, KeyError, ValueError, RuntimeError) as error:
                raise ModelUnavailable(
                    f"cannot load model {row['name']!r}: {type(error).__name__}"
                ) from error
            self._models[key] = classifier
            while len(self._models) > self.max_models:
                self._models.popitem(last=False)
            return classifier

    def clear(self) -> None:
        with self._lock:
            self._models.clear()
