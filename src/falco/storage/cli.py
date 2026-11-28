"""Manage the Falco SQLite database: import and export datasets, list what is stored.

    falco db import questions questions.json --name default
    falco db import data data.jsonl --name default
    falco db import states states.txt --name support
    falco db import cases cases/ --name default
    falco db export data --name default data.jsonl
    falco db ls --project acme

The database is --db, else FALCO_DB, else falco.db in the current directory. Every
command works inside one project: --project, else FALCO_PROJECT, else "default".
"""

import argparse

from falco.storage import interchange
from falco.storage import repository as repo
from falco.storage.db import connect, resolve_db_path
from falco.storage.project_args import add_project_flag, parse_with_project

LABELS = {
    "questions": "questions set",
    "data": "dataset",
    "states": "state pool",
    "cases": "case set",
}
UNITS = {"questions": "questions", "data": "rows", "states": "states", "cases": "cases"}


def run_import(conn, project: str, kind: str, source: str, name: str) -> str:
    where = f"{LABELS[kind]} {name}"
    if kind == "questions":
        count = interchange.import_questions(conn, project, source, name)
        return f"Imported {count} questions into {where}"
    if kind == "data":
        report = interchange.import_data(conn, project, source, name)
        return (
            f"Imported {report['imported']} rows into {where} "
            f"({report['duplicates']} duplicates, {report['invalid']} invalid)"
        )
    if kind == "states":
        count = interchange.import_states(conn, project, source, name)
        return f"Imported {count} new states into {where}"
    report = interchange.import_cases(conn, project, source, name)
    skipped = f" (skipped: {', '.join(report['skipped'])})" if report["skipped"] else ""
    return f"Imported {report['imported']} cases into {where}{skipped}"


EXPORTERS = {
    "questions": interchange.export_questions,
    "data": interchange.export_data,
    "states": interchange.export_states,
    "cases": interchange.export_cases,
}


def main(argv: list[str] | None = None):
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("--db", help="SQLite database (default: FALCO_DB or falco.db)")
    add_project_flag(ap)
    commands = ap.add_subparsers(dest="command", required=True)

    importer = commands.add_parser("import", help="load a file (or cases folder) into the db")
    importer.add_argument("kind", choices=list(repo.KINDS))
    importer.add_argument("source", help="file to read (a folder of *.json for cases)")
    importer.add_argument("--name", default=repo.DEFAULT_NAME, help="collection name")

    exporter = commands.add_parser("export", help="write a collection back to a file")
    exporter.add_argument("kind", choices=list(repo.KINDS))
    exporter.add_argument("dest", help="file to write (a folder for cases)")
    exporter.add_argument("--name", default=repo.DEFAULT_NAME, help="collection name")

    commands.add_parser("ls", help="list every collection name per kind")
    args = parse_with_project(ap, argv)

    path = resolve_db_path(args.db)
    with connect(path) as conn:
        try:
            if args.command == "import":
                print(
                    run_import(
                        conn, args.project, args.kind, args.source, repo.check_name(args.name)
                    )
                )
            elif args.command == "export":
                count = EXPORTERS[args.kind](
                    conn, args.project, repo.check_name(args.name), args.dest
                )
                where = f"{LABELS[args.kind]} {args.name}"
                print(f"Exported {count} {UNITS[args.kind]} of {where} -> {args.dest}")
            else:
                print(f"Database: {path} | project: {args.project}")
                for kind, names in repo.all_names(conn, args.project).items():
                    print(f"{kind}: {', '.join(names) if names else '-'}")
        except (OSError, ValueError, LookupError) as error:
            raise SystemExit(f"falco db: {error}") from error


if __name__ == "__main__":
    main()
