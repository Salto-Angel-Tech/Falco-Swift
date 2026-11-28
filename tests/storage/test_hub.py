"""`falco models pull` and `falco models hub-push`: models published on the Hugging Face Hub.

The Hub is never contacted: snapshot_download, create_repo and upload_folder are fakes that
read from and write to a folder under tmp_path.
"""

import hashlib
import json
import shutil
from pathlib import Path

import httpx
import huggingface_hub
import pytest
from huggingface_hub import errors as hub_errors

from falco.storage import hub, models_cli, projects
from falco.storage import repository as repo
from falco.storage.db import connect

BUCKET = "falco-models"
REPO = "acme-org/falco-support"
QUESTIONS = {
    "urgente": {"type": "noul", "instructions": "needs an answer today"},
    "categoria": {
        "type": "choice",
        "instructions": "what the message is about",
        "options": ["billing", "bug", "other"],
    },
}


def hub_error(cls, message: str, status: int):
    """A Hub HTTP error as huggingface_hub raises it, without any network."""
    request = httpx.Request("GET", "https://huggingface.co/api/models")
    return cls(message, response=httpx.Response(status, request=request))


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def publish_folder(folder: Path, fake_model, weights: bytes = b"weights") -> Path:
    """What the Hub serves for one revision: the model, its manifest, a card and git files."""
    fake_model(folder, weights)
    files = [
        {"path": p.relative_to(folder).as_posix(), "size": p.stat().st_size, "sha256": sha256(p)}
        for p in sorted(folder.rglob("*"))
        if p.is_file()
    ]
    manifest = {"format": 1, "base": "microsoft/mdeberta-v3-base", "files": files}
    (folder / hub.HUB_MANIFEST).write_text(json.dumps(manifest), encoding="utf-8")
    (folder / "README.md").write_text("---\nlicense: mit\n---\n# card\n", encoding="utf-8")
    (folder / ".gitattributes").write_text("*.pt filter=lfs\n", encoding="utf-8")
    return folder


@pytest.fixture
def workdir(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("FALCO_PROJECT", raising=False)
    monkeypatch.delenv("FALCO_MODEL_STORE", raising=False)
    with connect(tmp_path / "falco.db") as conn:
        projects.create_project(conn, "acme")
    return tmp_path


@pytest.fixture
def hub_snapshots(tmp_path, monkeypatch, fake_model):
    """A fake snapshot_download over revisions published under tmp_path/hub/<revision>."""
    root = tmp_path / "hub"
    calls = []

    def add(revision: str, weights: bytes = b"weights") -> Path:
        return publish_folder(root / revision, fake_model, weights)

    def snapshot_download(repo_id, *, revision=None, **kwargs):
        calls.append({"repo_id": repo_id, "revision": revision, **kwargs})
        folder = root / str(revision)
        if not folder.is_dir():
            raise hub_error(hub_errors.RevisionNotFoundError, f"404: no {revision}", 404)
        return str(folder)

    monkeypatch.setattr(huggingface_hub, "snapshot_download", snapshot_download)
    add.calls = calls  # type: ignore[attr-defined]
    add.root = root  # type: ignore[attr-defined]
    return add


def pull(workdir, *args):
    models_cli.main(
        [
            "--db",
            str(workdir / "falco.db"),
            "pull",
            "--project",
            "acme",
            "--repo",
            REPO,
            "--name",
            "support_v3",
            *args,
        ]
    )


def model_row(workdir, name="support_v3"):
    with connect(workdir / "falco.db") as conn:
        return projects.get_model(conn, "acme", name)


# ---------- pull ----------


def test_pull_downloads_the_pinned_revision_into_the_local_store(workdir, hub_snapshots, capsys):
    hub_snapshots("abc123")

    pull(workdir, "--revision", "abc123", "--activate")

    assert hub_snapshots.calls[0]["repo_id"] == REPO
    assert hub_snapshots.calls[0]["revision"] == "abc123"
    row = model_row(workdir)
    assert (row["store"], row["active"]) == ("local", True)
    assert row["base"] == "microsoft/mdeberta-v3-base"
    assert row["meta"]["source"] == f"hf://{REPO}@abc123"
    folder = workdir / row["path"]
    assert folder == workdir / "models" / "acme" / "support_v3"
    assert sorted(p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file()) == [
        "config.json",
        "encoder/model.safetensors",
        "head.pt",
        "metrics.json",
    ]
    assert "pulled acme/support_v3" in capsys.readouterr().out
    # a copy, not a hard link: training into the folder later never touches the HF cache
    assert not (folder / "head.pt").samefile(hub_snapshots.root / "abc123" / "head.pt")


def test_pull_skips_a_revision_it_already_pulled(workdir, hub_snapshots, capsys):
    hub_snapshots("abc123")
    pull(workdir, "--revision", "abc123")

    pull(workdir, "--revision", "abc123")

    assert len(hub_snapshots.calls) == 1
    assert "already pulled" in capsys.readouterr().out


def test_pull_of_a_new_revision_replaces_the_one_it_pulled_before(workdir, hub_snapshots):
    hub_snapshots("abc123")
    hub_snapshots("def456", weights=b"better weights")
    pull(workdir, "--revision", "abc123")

    pull(workdir, "--revision", "def456")

    row = model_row(workdir)
    assert row["meta"]["source"] == f"hf://{REPO}@def456"
    weights = workdir / row["path"] / "encoder" / "model.safetensors"
    assert weights.read_bytes() == b"better weights"


def test_pull_rejects_a_file_that_does_not_match_the_manifest(workdir, hub_snapshots):
    folder = hub_snapshots("abc123")
    (folder / "head.pt").write_bytes(b"tampered")

    with pytest.raises(SystemExit, match="head.pt.*does not match"):
        pull(workdir, "--revision", "abc123")

    assert model_row(workdir) is None
    assert not (workdir / "models" / "acme" / "support_v3").exists()


def test_pull_rejects_a_snapshot_without_a_manifest(workdir, hub_snapshots):
    folder = hub_snapshots("abc123")
    (folder / hub.HUB_MANIFEST).unlink()

    with pytest.raises(SystemExit, match=hub.HUB_MANIFEST):
        pull(workdir, "--revision", "abc123")


def test_pull_activates_only_when_the_project_has_no_active_model(
    workdir, hub_snapshots, fake_model
):
    hub_snapshots("abc123")
    fake_model(workdir / "models" / "acme" / "mine")
    with connect(workdir / "falco.db") as conn:
        projects.register_model(conn, "acme", "mine", "models/acme/mine")
        projects.activate_model(conn, "acme", "mine")

    pull(workdir, "--revision", "abc123", "--activate")

    assert model_row(workdir)["active"] is False
    assert model_row(workdir, "mine")["active"] is True


def test_pull_never_overwrites_a_model_it_did_not_pull(workdir, hub_snapshots, fake_model):
    hub_snapshots("abc123")
    fake_model(workdir / "models" / "acme" / "support_v3", b"my own training")
    with connect(workdir / "falco.db") as conn:
        projects.register_model(conn, "acme", "support_v3", "models/acme/support_v3")

    with pytest.raises(SystemExit, match="already exists"):
        pull(workdir, "--revision", "abc123")

    weights = workdir / "models" / "acme" / "support_v3" / "encoder" / "model.safetensors"
    assert weights.read_bytes() == b"my own training"
    assert hub_snapshots.calls == []


def test_pull_reports_a_download_failure(workdir, hub_snapshots):
    with pytest.raises(SystemExit, match=f"could not download {REPO}@nope"):
        pull(workdir, "--revision", "nope")


def test_pull_publishes_to_the_s3_store(workdir, hub_snapshots, s3_env, s3_client):
    hub_snapshots("abc123")

    pull(workdir, "--revision", "abc123", "--activate")

    row = model_row(workdir)
    assert (row["store"], row["active"]) == ("s3", True)
    assert row["uri"].startswith(f"s3://{BUCKET}/acme/support_v3/")
    assert row["meta"]["source"] == f"hf://{REPO}@abc123"
    assert row["meta"]["complete"] is True
    keys = {
        item["Key"].split("/", 3)[3]
        for item in s3_client.list_objects_v2(Bucket=BUCKET, Prefix="acme/")["Contents"]
    }
    assert keys == {
        "config.json",
        "encoder/model.safetensors",
        "head.pt",
        "metrics.json",
        "manifest.json",
    }
    assert not (workdir / "models").exists()  # the staging folder is gone


# ---------- hub-push ----------


@pytest.fixture
def hub_uploads(tmp_path, monkeypatch):
    """Fake create_repo and upload_folder: each upload copies the folder as a new commit."""
    uploads = []
    repos = []

    def create_repo(repo_id, **kwargs):
        repos.append({"repo_id": repo_id, **kwargs})
        return f"https://huggingface.co/{repo_id}"

    def upload_folder(*, repo_id, folder_path, **kwargs):
        sha = f"{len(uploads) + 1:040x}"
        target = tmp_path / "hub" / sha
        shutil.copytree(folder_path, target)
        uploads.append({"repo_id": repo_id, "folder": target, "sha": sha, **kwargs})
        return huggingface_hub.CommitInfo(
            commit_url=f"https://huggingface.co/{repo_id}/commit/{sha}",
            commit_message=kwargs.get("commit_message") or "",
            commit_description="",
            oid=sha,
        )

    monkeypatch.setattr(huggingface_hub, "create_repo", create_repo)
    monkeypatch.setattr(huggingface_hub, "upload_folder", upload_folder)
    uploads_repos = (uploads, repos)
    return uploads_repos


@pytest.fixture
def trained(workdir, fake_model):
    """A trained local model in project acme, with the question set it answers."""
    fake_model(workdir / "models" / "acme" / "support_v3")
    with connect(workdir / "falco.db") as conn:
        repo.save_question_set(conn, "acme", "default", QUESTIONS)
        projects.register_model(conn, "acme", "support_v3", "models/acme/support_v3")
    return workdir


def hub_push(workdir, *args):
    models_cli.main(
        [
            "--db",
            str(workdir / "falco.db"),
            "hub-push",
            "--project",
            "acme",
            "--name",
            "support_v3",
            "--repo",
            REPO,
            *args,
        ]
    )


def test_hub_push_uploads_the_model_with_its_manifest_and_card(trained, hub_uploads, capsys):
    uploads, repos = hub_uploads

    hub_push(trained, "--commit-message", "support v3")

    assert repos == [{"repo_id": REPO, "exist_ok": True, "repo_type": "model", "private": False}]
    upload = uploads[0]
    assert upload["repo_id"] == REPO
    assert upload["repo_type"] == "model"
    assert upload["commit_message"] == "support v3"
    folder = upload["folder"]
    manifest = json.loads((folder / hub.HUB_MANIFEST).read_text(encoding="utf-8"))
    assert [entry["path"] for entry in manifest["files"]] == [
        "config.json",
        "encoder/model.safetensors",
        "head.pt",
        "metrics.json",
    ]
    for entry in manifest["files"]:
        assert entry["sha256"] == sha256(folder / entry["path"])
        assert entry["size"] == (folder / entry["path"]).stat().st_size
    assert manifest["base"] == "microsoft/mdeberta-v3-base"

    out = capsys.readouterr().out
    assert upload["sha"] in out
    snippet = {"model": {"name": "support_v3", "hub": REPO, "revision": upload["sha"]}}
    assert json.dumps(snippet) in out


def test_hub_push_writes_a_model_card(trained, hub_uploads):
    uploads, _ = hub_uploads

    hub_push(trained)

    card = (uploads[0]["folder"] / "README.md").read_text(encoding="utf-8")
    front = card.split("---")[1]
    for line in (
        "license: mit",
        "base_model: microsoft/mdeberta-v3-base",
        "library_name: transformers",
        "pipeline_tag: text-classification",
        "tags: [falco]",
    ):
        assert line in front
    assert "`urgente`" in card and "`categoria`" in card and "billing" in card
    assert "accuracy" in card and "0.9" in card
    assert f"falco models pull --project <project> --repo {REPO}" in card
    assert "synthetic" in card


def test_hub_push_private_creates_a_private_repo(trained, hub_uploads):
    _, repos = hub_uploads

    hub_push(trained, "--private")

    assert repos[0]["private"] is True


def test_a_pushed_model_can_be_pulled_back(trained, hub_uploads, monkeypatch, capsys):
    uploads, _ = hub_uploads
    hub_push(trained)
    sha = uploads[0]["sha"]
    monkeypatch.setattr(
        huggingface_hub,
        "snapshot_download",
        lambda repo_id, *, revision=None, **kwargs: str(uploads[0]["folder"]),
    )
    with connect(trained / "falco.db") as conn:
        projects.create_project(conn, "other")

    models_cli.main(
        ["--db", str(trained / "falco.db"), "pull", "--project", "other", "--repo", REPO]
        + ["--revision", sha, "--name", "support_v3", "--activate"]
    )

    with connect(trained / "falco.db") as conn:
        row = projects.get_model(conn, "other", "support_v3")
    assert row["active"] is True
    head = trained / row["path"] / "head.pt"
    assert head.read_bytes() == b"head"


def test_hub_push_fetches_an_s3_model_first(trained, hub_uploads, s3_env, s3_client):
    uploads, _ = hub_uploads
    with connect(trained / "falco.db") as conn:
        store = models_cli.model_store_from_env(trained)
        assert isinstance(store, models_cli.S3ModelStore)
        models_cli.push_project(conn, "acme", store, trained)
    shutil.rmtree(trained / "models")

    hub_push(trained)

    folder = uploads[0]["folder"]
    assert (folder / "head.pt").read_bytes() == b"head"
    assert not (folder / "manifest.json").exists()  # the s3 manifest stays in s3


def test_hub_push_reports_an_unknown_model(workdir, hub_uploads):
    with pytest.raises(SystemExit, match="support_v3"):
        hub_push(workdir)


def test_hub_push_reports_a_hub_error(trained, monkeypatch):
    def create_repo(repo_id, **kwargs):
        raise hub_error(hub_errors.HfHubHTTPError, "401 Unauthorized", 401)

    monkeypatch.setattr(huggingface_hub, "create_repo", create_repo)

    with pytest.raises(SystemExit, match="401.*HF_TOKEN"):
        hub_push(trained)
