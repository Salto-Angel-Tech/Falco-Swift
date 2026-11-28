"""Command line plumbing shared by every stage: --project and its stored defaults.

Precedence for any flag: given on the command line > the project's settings > the
flag's own default (which may read an environment variable).
"""

import argparse

from falco.storage.db import connect, resolve_db_path
from falco.storage.projects import ENV_VAR, ProjectNotFound, require_project, resolve_project


def add_project_flag(ap: argparse.ArgumentParser) -> None:
    ap.add_argument(
        "--project",
        help=f"project that owns the data (default: {ENV_VAR} or 'default')",
    )


def parse_with_project(ap: argparse.ArgumentParser, argv: list[str] | None) -> argparse.Namespace:
    """Parse argv with the project's settings as defaults; args.project is always set."""
    pre = argparse.ArgumentParser(add_help=False)
    pre.add_argument("--db")
    pre.add_argument("--project")
    known, _ = pre.parse_known_args(argv)
    try:
        project = resolve_project(known.project)
        with connect(resolve_db_path(known.db)) as conn:
            settings = require_project(conn, project)["settings"]
    except (ValueError, ProjectNotFound) as error:
        raise SystemExit(str(error)) from error

    flags = {action.dest for action in ap._actions}
    ap.set_defaults(**{key: value for key, value in settings.items() if key in flags})
    args = ap.parse_args(argv)
    args.project = project
    return args
