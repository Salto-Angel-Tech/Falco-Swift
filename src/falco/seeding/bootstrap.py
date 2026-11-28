"""Get a project ready in one step: seed it from its template, then pull the template's model.

    falco bootstrap --project default --template support

It runs `falco seed` (see falco.seeding.seed), then, when the template pins a model
("model": {"name", "hub", "revision"}), pulls that revision from the Hugging Face Hub into
the configured model store and activates it if the project has no active model yet (see
`falco models pull`). Both steps are idempotent, so running it again takes seconds.

    FALCO_SEED_MODEL=off     seed only, never download the model (offline use, CI)

A template whose model has an empty hub or revision is not published yet: bootstrap only
seeds and warns. A failed download exits non-zero. A model with that name that did not
come from the Hub (one you trained) is left untouched, with a warning.
"""

import argparse
import json
import logging
import os
from pathlib import Path

from falco.adk.domain import AdkError
from falco.seeding.seed import DEFAULT_TEMPLATES, TEMPLATES_ENV, load_template, seed_project
from falco.storage import hub
from falco.storage.db import connect, resolve_db_path
from falco.storage.model_store import ModelStoreError, model_store_from_env
from falco.storage.projects import resolve_project

SEED_MODEL_ENV = "FALCO_SEED_MODEL"
OFF_VALUES = ("off", "0", "false", "no")
NOT_PUBLISHED = "seed model not published yet; see README 'Publishing the seed model'"

log = logging.getLogger(__name__)


def seed_model_enabled(environ=None) -> bool:
    environ = os.environ if environ is None else environ
    return (environ.get(SEED_MODEL_ENV) or "on").strip().lower() not in OFF_VALUES


def pull_seed_model(db_path: Path, project: str, model: dict, root: Path) -> None:
    """Pull the template's pinned model and activate it when the project has none."""
    name, repo_id, revision = model["name"], model["hub"], model["revision"]
    if not repo_id or not revision:
        log.warning(NOT_PUBLISHED)
        return
    try:
        store = model_store_from_env(root)
    except ValueError as error:
        raise SystemExit(f"falco bootstrap: {error}") from error
    with connect(db_path) as conn:
        try:
            result = hub.pull_model(
                conn,
                project,
                name,
                repo_id=repo_id,
                revision=revision,
                store=store,
                root=root,
                activate=True,
            )
        except hub.ModelConflict as error:
            log.warning("%s", error)
            return
        except (hub.HubError, ModelStoreError) as error:
            reason = error.reason if isinstance(error, hub.HubError) else str(error)
            raise SystemExit(
                f"could not download the seed model {repo_id}@{revision}: {reason};"
                f" retry or set {SEED_MODEL_ENV}=off"
            ) from error
    label, source = f"{project}/{name}", hub.hub_source(repo_id, revision)
    if result.status == "skipped":
        print(f"Model {label}: already pulled from {source}")
    else:
        print(f"Model: pulled {label} from {source} -> {result.location}")
    if result.activated:
        print(f"Model {label} is now the active model")


def main(argv: list[str] | None = None):
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("--db", help="SQLite database (default: FALCO_DB or falco.db)")
    ap.add_argument("--project", help="project to bootstrap (default: FALCO_PROJECT or 'default')")
    ap.add_argument("--template", default="support", help="template name (default: support)")
    ap.add_argument(
        "--templates",
        default=os.environ.get(TEMPLATES_ENV, DEFAULT_TEMPLATES),
        help=f"folder of <template>.json files (default: {TEMPLATES_ENV} or ./seeds)",
    )
    args = ap.parse_args(argv)

    db_path = resolve_db_path(args.db)
    try:
        project = resolve_project(args.project)
        template = load_template(args.template, args.templates)
        report = seed_project(db_path, project, template)
    except (ValueError, LookupError, AdkError, json.JSONDecodeError) as error:
        raise SystemExit(f"falco bootstrap: {error}") from error
    counts = ", ".join(f"{count} {kind}" for kind, count in report.items())
    print(f"Seeded project {project} from {args.template}: {counts}")

    model = template.get("model")
    if model is None:
        return
    if not seed_model_enabled():
        print(f"{SEED_MODEL_ENV}=off: the seed model {model['name']} is not downloaded")
        return
    pull_seed_model(db_path, project, model, Path.cwd())


if __name__ == "__main__":
    main()
