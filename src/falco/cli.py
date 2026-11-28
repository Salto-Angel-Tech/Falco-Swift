"""The falco command line: one entry point for every pipeline stage.

    falco <command> [args...]

The first argument picks the command; the rest is forwarded untouched to that
stage, so `falco tag --help` shows the labelling flags. Stage modules are
imported lazily, so `falco --help` does not load torch.
"""

import argparse
import importlib
import os
import sys

STAGES = {
    "tag": ("falco.labelling.tag", "label states with the teacher LLM"),
    "train": ("falco.training.train", "train and calibrate the student model"),
    "evaluate": ("falco.evaluation.evaluate", "print the model's answers for hand-written cases"),
    "db": ("falco.storage.cli", "import, export and list the datasets in the SQLite db"),
    "project": ("falco.storage.project_cli", "create, list, configure and remove projects"),
    "models": ("falco.storage.models_cli", "move models to S3 or the Hugging Face Hub and back"),
    "seed": ("falco.seeding.seed", "load default data, agents and graphs into a project"),
    "bootstrap": ("falco.seeding.bootstrap", "seed a project and pull its template's model"),
}
SERVERS = {
    "serve": ("falco.inference.api:app", "127.0.0.1", 8000, "serve the model over HTTP"),
    "studio": ("falco.studio.app:app", "127.0.0.1", 8001, "run the Falco Studio backend"),
}


def usage() -> str:
    lines = ["usage: falco <command> [args...]", "", "commands:"]
    for name, (_, help_text) in STAGES.items():
        lines.append(f"  {name:<10}{help_text}")
    for name, (_, _, _, help_text) in SERVERS.items():
        lines.append(f"  {name:<10}{help_text}")
    lines += ["", "Run `falco <command> --help` for the options of a command."]
    return "\n".join(lines)


def check_exposure(ap: argparse.ArgumentParser, name: str, args: argparse.Namespace) -> None:
    """Refuse to expose the studio, which has no login, beyond this machine by accident.

    `serve` may listen anywhere: without FALCO_GATEWAY_TOKEN it mounts only the gateway,
    which needs a per-project API key, and with the token its legacy routes need that token.
    """
    from falco.auth import is_loopback

    if name == "studio" and not args.allow_remote and not is_loopback(args.host):
        ap.error(
            f"--host {args.host} exposes the studio, which has no login; "
            "pass --allow-remote to do it on purpose"
        )


def serve(name: str, argv: list[str]) -> None:
    """Run uvicorn on the app of a server command, forwarding --host, --port and --reload."""
    target, host, port, help_text = SERVERS[name]
    ap = argparse.ArgumentParser(prog=f"falco {name}", description=help_text)
    ap.add_argument("--host", default=host)
    ap.add_argument("--port", type=int, default=port)
    ap.add_argument("--reload", action="store_true", help="restart when the code changes")
    if name == "serve":
        ap.add_argument("--project", help="project whose agents and graphs are served")
        ap.add_argument(
            "--all-projects",
            action="store_true",
            help="do not require a default model at startup; the gateway (/v1/endpoints) "
            "loads each project's models on demand (the default without --project)",
        )
    if name == "studio":
        ap.add_argument(
            "--allow-remote",
            action="store_true",
            help="listen on a non-loopback host; the console has no login, use a trusted network",
        )
    args = ap.parse_args(argv)
    check_exposure(ap, name, args)
    if getattr(args, "project", None):
        from falco.storage.projects import check_project_id

        os.environ["FALCO_PROJECT"] = check_project_id(args.project)
    if name == "serve" and (args.all_projects or not args.project):
        os.environ["FALCO_SERVE_ALL_PROJECTS"] = "1"

    import uvicorn

    uvicorn.run(target, host=args.host, port=args.port, reload=args.reload)


def main(argv: list[str] | None = None) -> None:
    argv = sys.argv[1:] if argv is None else argv
    if not argv or argv[0] in ("-h", "--help", "help"):
        print(usage())
        return
    command, rest = argv[0], argv[1:]
    if command in STAGES:
        module = importlib.import_module(STAGES[command][0])
        sys.argv[0] = f"falco {command}"  # argparse derives the usage "prog" from argv[0]
        module.main(rest)
    elif command in SERVERS:
        serve(command, rest)
    else:
        print(f"falco: unknown command {command!r}\n", file=sys.stderr)
        print(usage(), file=sys.stderr)
        raise SystemExit(2)


if __name__ == "__main__":
    main()
