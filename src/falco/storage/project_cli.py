"""Manage projects (tenants): everything in Falco belongs to exactly one project.

    falco project new acme --name "Acme Corp" --set provider=groq --set max_len=256
    falco project ls
    falco project show acme
    falco project set acme pooling=mean
    falco project activate acme model_s1
    falco project rm acme --yes

Settings are the default flags of every stage run in the project (an explicit flag still
wins). Values are read as JSON when they parse (256, true, "x"), else as plain text.
`rm` deletes every row of the project, its model folders under models/<project>/ and, for
models kept in S3 (FALCO_MODEL_STORE=s3), the project's prefix in the bucket.
"""

import argparse
import json
import shutil
from pathlib import Path

from falco.storage import projects
from falco.storage.db import connect, resolve_db_path
from falco.storage.model_store import ModelStoreError, model_store_from_env


def parse_settings(pairs: list[str]) -> dict:
    settings = {}
    for pair in pairs:
        key, sep, raw = pair.partition("=")
        if not sep or not key.strip():
            raise ValueError(f"settings are key=value, got {pair!r}")
        try:
            value = json.loads(raw)
        except json.JSONDecodeError:
            value = raw
        settings[key.strip().replace("-", "_")] = value
    return settings


def remove_model_folders(paths: list[str], project_id: str, root: Path) -> list[str]:
    """Delete the model folders that live under models/<project>/; never anything else."""
    own = (root / projects.MODELS_DIR / project_id).resolve()
    kept = []
    for raw in paths:
        folder = (root / raw).resolve()
        if folder.is_relative_to(own) and folder != own:
            shutil.rmtree(folder, ignore_errors=True)
        else:
            kept.append(raw)
    if own.is_dir() and not any(own.iterdir()):
        own.rmdir()
    return kept


def show(conn, project_id: str) -> str:
    project = projects.require_project(conn, project_id)
    lines = [
        f"{project['id']}  ({project['name']}, created {project['created_at']})",
        "settings: " + json.dumps(project["settings"], ensure_ascii=False, sort_keys=True),
        "models:",
    ]
    models = projects.list_models(conn, project_id)
    lines += [f"  {'*' if m['active'] else ' '} {m['name']}  {m['path']}" for m in models]
    if not models:
        lines.append("  -")
    return "\n".join(lines)


def main(argv: list[str] | None = None):
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("--db", help="SQLite database (default: FALCO_DB or falco.db)")
    commands = ap.add_subparsers(dest="command", required=True)

    new = commands.add_parser("new", help="create a project")
    new.add_argument("id", help="project id (A-Z a-z 0-9 _ -)")
    new.add_argument("--name", help="display name (default: the id)")
    new.add_argument("--set", action="append", default=[], metavar="KEY=VALUE")

    commands.add_parser("ls", help="list the projects")

    shower = commands.add_parser("show", help="settings and models of a project")
    shower.add_argument("id")

    setter = commands.add_parser("set", help="merge settings into a project")
    setter.add_argument("id")
    setter.add_argument("pairs", nargs="+", metavar="KEY=VALUE")

    activate = commands.add_parser("activate", help="make a model the project's active one")
    activate.add_argument("id")
    activate.add_argument("model")

    remover = commands.add_parser("rm", help="delete a project and everything it owns")
    remover.add_argument("id")
    remover.add_argument("--yes", action="store_true", help="confirm the deletion")
    args = ap.parse_args(argv)

    with connect(resolve_db_path(args.db)) as conn:
        try:
            if args.command == "new":
                projects.create_project(conn, args.id, args.name, parse_settings(args.set))
                print(f"Created project {args.id}")
            elif args.command == "ls":
                for project in projects.list_projects(conn):
                    print(f"{project['id']:<20}{project['name']}")
            elif args.command == "show":
                print(show(conn, args.id))
            elif args.command == "set":
                project = projects.update_settings(conn, args.id, parse_settings(args.pairs))
                print(json.dumps(project["settings"], ensure_ascii=False, sort_keys=True))
            elif args.command == "activate":
                projects.activate_model(conn, args.id, args.model)
                print(f"Active model of {args.id}: {args.model}")
            else:
                if args.id == projects.DEFAULT_PROJECT:
                    raise ValueError("the default project cannot be removed")
                if not args.yes:
                    raise ValueError(f"this deletes all data of {args.id!r}: add --yes")
                paths = projects.delete_project(conn, args.id)
                stored = [path for path in paths if path.startswith("s3://")]
                local = [path for path in paths if not path.startswith("s3://")]
                kept = remove_model_folders(local, args.id, Path.cwd())
                if stored:
                    store = model_store_from_env(Path.cwd())
                    if store.kind == "local":
                        kept += stored  # no S3 settings here: those objects stay
                    else:
                        store.delete_project(args.id)
                print(f"Removed project {args.id}")
                for path in kept:
                    print(f"  kept {path} (outside models/{args.id}/): delete it by hand")
        except (ValueError, LookupError, ModelStoreError) as error:
            raise SystemExit(f"falco project: {error}") from error


if __name__ == "__main__":
    main()
