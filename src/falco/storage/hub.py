"""Models published on the Hugging Face Hub: pull a pinned revision, push a trained model.

A published revision holds the model folder exactly as training writes it (``encoder/``,
``head.pt``, ``config.json``, ``metrics.json``), plus:

* ``falco-manifest.json``: every model file with its size and sha256 (the same file list
  as the S3 manifest) and the base encoder. Pulling checks every file against it.
* ``README.md``: the model card. It, ``.gitattributes`` and the manifest itself are never
  part of the stored model.

``huggingface_hub`` is imported inside the functions that use it, so tests can replace
``snapshot_download``, ``create_repo`` and ``upload_folder`` and nothing ever reaches the
network. Downloads go to the Hugging Face cache (``HF_HOME``); the token comes from
``HF_TOKEN`` or the ``hf auth login`` cache, never from a flag.
"""

import json
import os
import shutil
import sqlite3
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from falco.questions.schema import options_of
from falco.storage import projects
from falco.storage import repository as repo
from falco.storage.model_store import (
    MANIFEST,
    LocalModelStore,
    ModelStore,
    ModelStoreError,
    _model_files,
    _safe_relative,
    _sha256,
    folder_meta,
    ref_from_row,
)

HUB_MANIFEST = "falco-manifest.json"
CARD_FILE = "README.md"
HUB_EXCLUDED = frozenset({CARD_FILE, ".gitattributes", HUB_MANIFEST, MANIFEST})
MANIFEST_FORMAT = 1
SOURCE_PREFIX = "hf://"
DEFAULT_BASE = "microsoft/mdeberta-v3-base"
SCRATCH_DIR = ".falco_tmp"


class HubError(RuntimeError):
    """A model cannot be pulled from or pushed to the Hub; ``reason`` says why."""

    def __init__(self, message: str, reason: str | None = None):
        super().__init__(message)
        self.reason = reason or message


class ModelConflict(HubError):
    """A model with that name exists and was not pulled from the Hub: never overwritten."""


@dataclass(frozen=True)
class PullResult:
    status: str  # "pulled" or "skipped"
    location: str  # the local folder or the s3:// uri the row points to
    activated: bool


def hub_source(repo_id: str, revision: str) -> str:
    """What a pulled model records in its meta: ``hf://<repo>@<revision>``."""
    return f"{SOURCE_PREFIX}{repo_id}@{revision}"


def _link_or_copy(source: Path, target: Path, *, link: bool = True) -> None:
    """A hard link when both live on one volume (no second 1 GB copy), else a copy.

    Only folders that are read and then removed are linked: a folder that stays (a local
    model) gets its own copy, so writing into it later never changes the HF cache.
    """
    target.parent.mkdir(parents=True, exist_ok=True)
    if link:
        try:
            os.link(source, target)
            return
        except OSError:
            pass
    shutil.copyfile(source, target)


# ---------- pull ----------


def download_snapshot(repo_id: str, revision: str) -> Path:
    """The local folder of one pinned revision, downloaded into the HF cache once."""
    import huggingface_hub

    try:
        path = huggingface_hub.snapshot_download(repo_id, revision=revision, repo_type="model")
    except Exception as error:  # network, 404, auth, disk: all end the same way
        reason = str(error) or type(error).__name__
        raise HubError(f"could not download {repo_id}@{revision}: {reason}", reason) from error
    if not isinstance(path, str):
        raise HubError(f"could not download {repo_id}@{revision}: no snapshot folder returned")
    return Path(path)


def read_hub_manifest(folder: Path) -> dict:
    """The ``falco-manifest.json`` of a downloaded revision, checked for shape."""
    path = folder / HUB_MANIFEST
    try:
        manifest = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise HubError(f"the revision has no readable {HUB_MANIFEST}: {error}") from error
    if not isinstance(manifest, dict) or not isinstance(manifest.get("files"), list):
        raise HubError(f"malformed {HUB_MANIFEST}: it needs a files list")
    return manifest


def _stage_verified(
    snapshot: Path, manifest: dict, staging: Path, source: str, *, link: bool
) -> None:
    """Copy every manifest file into staging and check its size and sha256 there."""
    for entry in manifest["files"]:
        try:
            relative = _safe_relative(entry.get("path") if isinstance(entry, dict) else None)
        except ModelStoreError as error:
            raise HubError(f"{HUB_MANIFEST} of {source}: {error}") from error
        if relative in HUB_EXCLUDED:
            continue
        origin, local = snapshot / relative, staging / relative
        if not origin.is_file():
            raise HubError(f"{relative} of {source} is missing from the download")
        _link_or_copy(origin, local, link=link)
        if local.stat().st_size != entry.get("size") or _sha256(local) != entry.get("sha256"):
            raise HubError(f"{relative} of {source} does not match its {HUB_MANIFEST}")
    if not folder_meta(staging)["complete"]:
        raise HubError(f"{source} is not a finished model (config.json, head.pt)")


def _activate_if_none(conn: sqlite3.Connection, project: str, name: str) -> bool:
    if projects.active_model(conn, project) is not None:
        return False
    projects.activate_model(conn, project, name)
    return True


def _relative_to(path: Path, root: Path) -> str:
    try:
        return path.resolve().relative_to(root.resolve()).as_posix()
    except ValueError:
        return path.as_posix()


def pull_model(
    conn: sqlite3.Connection,
    project: str,
    name: str,
    *,
    repo_id: str,
    revision: str,
    store: ModelStore,
    root: Path | str,
    activate: bool = False,
) -> PullResult:
    """Download a pinned revision, verify it, store it and register it in the project.

    Idempotent: a row that already came from this exact revision is left as it is, so a
    restart never downloads again. A row from another Hub revision is replaced; a row
    that did not come from the Hub raises ModelConflict and is never touched. With
    ``activate`` the model becomes active only when the project has no active model.
    """
    projects.require_project(conn, project)
    projects.check_project_id(name)
    if not repo_id or not revision:
        raise ValueError("pulling a model needs a repo and a pinned revision")
    root = Path(root)
    source = hub_source(repo_id, revision)
    existing = projects.get_model(conn, project, name)
    if existing is not None:
        previous = (existing["meta"] or {}).get("source")
        if previous == source:
            activated = activate and _activate_if_none(conn, project, name)
            return PullResult("skipped", existing["uri"] or existing["path"], activated)
        if not (isinstance(previous, str) and previous.startswith(SOURCE_PREFIX)):
            raise ModelConflict(
                f"a model named {name!r} already exists in project {project!r} and was not"
                " pulled from the Hub; it is left untouched (pick another --name)"
            )

    snapshot = download_snapshot(repo_id, revision)
    manifest = read_hub_manifest(snapshot)
    base = manifest.get("base") if isinstance(manifest.get("base"), str) else DEFAULT_BASE
    if store.kind == "local":
        target = projects.model_dir(root, project, name)
        scratch = target.parent
    else:
        target = None
        scratch = root / SCRATCH_DIR / project
    scratch.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=".tmp-pull-", dir=scratch))
    try:
        _stage_verified(snapshot, manifest, staging, source, link=target is None)
        if target is not None:
            shutil.rmtree(target, ignore_errors=True)
            os.replace(staging, target)
            location = _relative_to(target, root)
            meta = {**folder_meta(target), "source": source}
            projects.register_model(conn, project, name, location, base=base, meta=meta)
        else:
            ref = store.publish(project, name, staging)
            location = ref.uri
            meta = {**store.read_meta(ref), "source": source}
            projects.register_model(
                conn,
                project,
                name,
                ref.uri,
                base=base,
                store=ref.store,
                uri=ref.uri,
                version=ref.version,
                meta=meta,
            )
    finally:
        shutil.rmtree(staging, ignore_errors=True)
        if target is None:
            _remove_empty(scratch, stop=root)
    activated = activate and _activate_if_none(conn, project, name)
    return PullResult("pulled", location, activated)


def _remove_empty(folder: Path, stop: Path) -> None:
    """Remove empty scratch folders up to (not including) ``stop``."""
    stop = stop.resolve()
    while folder.resolve() != stop and folder.is_dir() and not any(folder.iterdir()):
        folder.rmdir()
        folder = folder.parent


# ---------- push ----------


def _card_questions(conn: sqlite3.Connection, project: str, metrics: dict | None) -> dict:
    """The questions the model answers: its dataset's question set, else 'default', else
    the project's first question set."""
    names = repo.list_names(conn, project, "questions")
    candidates = [(metrics or {}).get("dataset"), "default", *names]
    for name in candidates:
        if isinstance(name, str) and name in names:
            return repo.load_question_set(conn, project, name)
    return {}


def _metric(value: Any) -> str:
    if isinstance(value, float):
        return f"{value:.4g}"
    return str(value)


def model_card(repo_id: str, name: str, questions: dict, metrics: dict | None) -> str:
    """The README.md of a published model: Hub metadata, questions, metrics and usage."""
    lines = [
        "---",
        "license: mit",
        f"base_model: {DEFAULT_BASE}",
        "library_name: transformers",
        "pipeline_tag: text-classification",
        "tags: [falco]",
        "---",
        "",
        f"# {name}",
        "",
        f"A [Falco](https://github.com/Salto-Angel-Tech/falco) student model: `{DEFAULT_BASE}`"
        " fine-tuned with a small head that answers a fixed set of questions about a"
        " customer-support message, with calibrated probabilities for every option.",
        "",
        "It was trained on synthetic conversations labelled by a teacher LLM. It is the seed"
        " model of Falco's `support` template, for demos and development; check it on your"
        " own data before relying on it.",
        "",
        "## Questions",
        "",
    ]
    if questions:
        for question_name, question in questions.items():
            options = ", ".join(options_of(question))
            lines.append(
                f"- `{question_name}` ({question['type']}): {question['instructions']}"
                f" (options: {options})"
            )
    else:
        lines.append("- (the question set was not found in the project)")
    lines += ["", "## Metrics", ""]
    if metrics:
        lines += ["| metric | value |", "| --- | --- |"]
        lines += [f"| {key} | {_metric(value)} |" for key, value in metrics.items()]
    else:
        lines.append("No metrics.json was recorded for this model.")
    lines += [
        "",
        "## Usage",
        "",
        "Pull a pinned revision into a Falco project (every file is checked against"
        f" `{HUB_MANIFEST}`):",
        "",
        "```bash",
        f"falco models pull --project <project> --repo {repo_id} --revision <revision>"
        f" --name {name} --activate",
        "```",
        "",
        "Or run `docker compose up` in the Falco repository: the `bootstrap` service seeds"
        " the `support` template and pulls this model.",
        "",
    ]
    return "\n".join(lines)


def _model_folder(row: dict, project: str, store: ModelStore, root: Path) -> Path:
    """The local folder of a registered model, fetched into the cache for s3 rows."""
    ref = ref_from_row(project, row)
    if ref.store == "local":
        return LocalModelStore(root).fetch(ref)
    if store.kind != ref.store:
        raise ModelStoreError(f"{ref.uri} needs FALCO_MODEL_STORE=s3 and the FALCO_S3_* settings")
    return store.fetch(ref)


def stage_for_hub(folder: Path, staging: Path, base: str, card: str) -> dict:
    """Lay out what gets uploaded: the model files, the manifest and the card."""
    files = [entry for entry in _model_files(folder) if entry["path"] not in HUB_EXCLUDED]
    for entry in files:
        _link_or_copy(folder / entry["path"], staging / entry["path"])
    manifest = {"format": MANIFEST_FORMAT, "base": base, "files": files}
    (staging / HUB_MANIFEST).write_text(json.dumps(manifest, indent=1), encoding="utf-8")
    (staging / CARD_FILE).write_text(card, encoding="utf-8")
    return manifest


def push_to_hub(
    conn: sqlite3.Connection,
    project: str,
    name: str,
    *,
    repo_id: str,
    store: ModelStore,
    root: Path | str,
    private: bool = False,
    commit_message: str | None = None,
) -> str:
    """Upload a registered model to a Hub model repo (created when missing).

    Returns the commit sha: the revision a template pins.
    """
    import huggingface_hub

    root = Path(root)
    row = projects.get_model(conn, project, name)
    if row is None:
        raise LookupError(f"unknown model {name!r} in project {project!r}")
    folder = _model_folder(row, project, store, root)
    meta = folder_meta(folder)
    if not meta["complete"]:
        raise ModelStoreError(f"{folder} is not a finished model (config.json, head.pt)")
    questions = _card_questions(conn, project, meta["metrics"])
    card = model_card(repo_id, name, questions, meta["metrics"])
    scratch = root / SCRATCH_DIR
    scratch.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=".tmp-hub-", dir=scratch))
    try:
        stage_for_hub(folder, staging, row["base"] or DEFAULT_BASE, card)
        try:
            huggingface_hub.create_repo(repo_id, exist_ok=True, repo_type="model", private=private)
            info = huggingface_hub.upload_folder(
                repo_id=repo_id,
                folder_path=staging,
                repo_type="model",
                commit_message=commit_message or f"Upload {name}",
            )
        except Exception as error:  # auth, network, quota: report them all the same way
            reason = str(error) or type(error).__name__
            raise HubError(
                f"could not push to {repo_id}: {reason} (needs HF_TOKEN with write access,"
                " or `hf auth login`)",
                reason,
            ) from error
    finally:
        shutil.rmtree(staging, ignore_errors=True)
        _remove_empty(scratch, stop=root)
    oid = getattr(info, "oid", None)
    if not isinstance(oid, str):
        raise HubError(f"the Hub did not return a commit for {repo_id}")
    return oid
