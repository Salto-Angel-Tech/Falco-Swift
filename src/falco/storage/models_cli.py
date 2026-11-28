"""Manage where trained models live (see falco.storage.model_store).

    falco models push --project acme      # upload acme's local model folders to S3
    falco models push --all               # every project

`push` needs FALCO_MODEL_STORE=s3 and the FALCO_S3_* settings. It uploads each registered
model whose row is still a local folder, then switches that row to the s3 version (keeping
its base and whether it is active). It is idempotent: models already in s3 are skipped and
publishing the same content again reuses the version already uploaded. Local folders are
left in place; delete them by hand once the Studio loads the models from the bucket.

Models shared on the Hugging Face Hub (see falco.storage.hub):

    falco models hub-push --project demo --name support_v3 --repo org/falco-support-v3
    falco models pull --project acme --repo org/falco-support-v3 --revision <sha> \\
        --name support_v3 --activate

`hub-push` uploads a registered model (fetched from s3 first when it lives there) with a
falco-manifest.json and a model card, and prints the commit sha to pin in a template. It
reads the token from HF_TOKEN or the `hf auth login` cache. `pull` downloads that pinned
revision into the Hugging Face cache (HF_HOME), checks every file's sha256, stores it in
the configured model store and registers it; a revision already pulled is skipped.
`--activate` activates it only when the project has no active model yet.
"""

import argparse
import json
from pathlib import Path

from falco.storage import hub, projects
from falco.storage.db import connect, resolve_db_path
from falco.storage.model_store import (
    LocalModelStore,
    ModelStoreError,
    S3ModelStore,
    folder_meta,
    model_store_from_env,
    ref_from_row,
)


def push_project(conn, project: str, store: S3ModelStore, root: Path) -> None:
    """Upload every local model of one project and switch its row to the s3 version."""
    local = LocalModelStore(root)
    for row in projects.list_models(conn, project):
        label = f"{project}/{row['name']}"
        if row["store"] == store.kind:
            print(f"  {label}: already in s3 ({row['version']})")
            continue
        folder = _local_folder(local, project, row)
        if folder is None or not folder_meta(folder)["complete"]:
            print(f"  skipped {label}: no finished model folder at {row['path']}")
            continue
        ref = store.publish(project, row["name"], folder)
        projects.register_model(
            conn,
            project,
            row["name"],
            ref.uri,
            base=row["base"],
            store=ref.store,
            uri=ref.uri,
            version=ref.version,
            meta=store.read_meta(ref),
        )
        print(f"  pushed {label} -> {ref.uri}")


def _local_folder(local: LocalModelStore, project: str, row: dict) -> Path | None:
    try:
        return local.fetch(ref_from_row(project, row))
    except ModelStoreError:
        return None


def push_projects(conn, args, store: S3ModelStore, root: Path) -> None:
    if args.all:
        ids = [project["id"] for project in projects.list_projects(conn)]
    else:
        ids = [projects.require_project(conn, projects.resolve_project(args.project))["id"]]
    for project in ids:
        print(f"{project}:")
        push_project(conn, project, store, root)


def pull(conn, args, store, root: Path) -> None:
    project = projects.resolve_project(args.project)
    result = hub.pull_model(
        conn,
        project,
        args.name,
        repo_id=args.repo,
        revision=args.revision,
        store=store,
        root=root,
        activate=args.activate,
    )
    label = f"{project}/{args.name}"
    source = hub.hub_source(args.repo, args.revision)
    if result.status == "skipped":
        print(f"  {label}: already pulled from {source}")
    else:
        print(f"  pulled {label} from {source} -> {result.location}")
    if result.activated:
        print(f"  {label} is now the active model")


def hub_push(conn, args, store, root: Path) -> None:
    project = projects.resolve_project(args.project)
    projects.require_project(conn, project)
    revision = hub.push_to_hub(
        conn,
        project,
        args.name,
        repo_id=args.repo,
        store=store,
        root=root,
        private=args.private,
        commit_message=args.commit_message,
    )
    snippet = {"model": {"name": args.name, "hub": args.repo, "revision": revision}}
    print(f"pushed {project}/{args.name} to https://huggingface.co/{args.repo}")
    print(f"revision: {revision}")
    print("pin it in the template (seeds/<template>.json):")
    print(f"  {json.dumps(snippet)}")


def main(argv: list[str] | None = None):
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("--db", help="SQLite database (default: FALCO_DB or falco.db)")
    commands = ap.add_subparsers(dest="command", required=True)
    push = commands.add_parser("push", help="upload local model folders to the S3 store")
    push.add_argument("--project", help="project to push (default: FALCO_PROJECT or default)")
    push.add_argument("--all", action="store_true", help="push every project")

    pulling = commands.add_parser("pull", help="download a pinned model from the Hugging Face Hub")
    pulling.add_argument("--project", help="project to pull into (default: FALCO_PROJECT)")
    pulling.add_argument("--repo", required=True, help="Hub model repo, e.g. org/falco-support")
    pulling.add_argument("--revision", required=True, help="commit sha to pin")
    pulling.add_argument("--name", required=True, help="model name in the project")
    pulling.add_argument(
        "--activate", action="store_true", help="activate it if the project has no active model"
    )

    pushing = commands.add_parser("hub-push", help="upload a model to the Hugging Face Hub")
    pushing.add_argument("--project", help="project of the model (default: FALCO_PROJECT)")
    pushing.add_argument("--name", required=True, help="registered model to upload")
    pushing.add_argument("--repo", required=True, help="Hub model repo, e.g. org/falco-support")
    pushing.add_argument("--private", action="store_true", help="create the repo as private")
    pushing.add_argument("--commit-message", help="message of the Hub commit")
    args = ap.parse_args(argv)

    root = Path.cwd()
    try:
        store = model_store_from_env(root)
    except ValueError as error:
        raise SystemExit(f"falco models: {error}") from error
    if args.command == "push" and not isinstance(store, S3ModelStore):
        raise SystemExit("falco models push: set FALCO_MODEL_STORE=s3 and the FALCO_S3_* settings")
    with connect(resolve_db_path(args.db)) as conn:
        try:
            if args.command == "pull":
                pull(conn, args, store, root)
            elif args.command == "hub-push":
                hub_push(conn, args, store, root)
            else:
                assert isinstance(store, S3ModelStore)
                push_projects(conn, args, store, root)
        except (ValueError, LookupError, ModelStoreError, hub.HubError) as error:
            raise SystemExit(f"falco models {args.command}: {error}") from error


if __name__ == "__main__":
    main()
