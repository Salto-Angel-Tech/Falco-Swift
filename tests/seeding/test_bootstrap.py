"""`falco bootstrap`: seed a project from its template, then pull the model it pins.

The Hub is a fake snapshot_download over a folder under tmp_path; nothing reaches the network.
"""

import json
import logging

import huggingface_hub
import pytest

from falco.seeding import bootstrap
from falco.storage import hub, projects
from falco.storage import repository as repo
from falco.storage.db import connect

REPO = "org/falco-support"
REVISION = "abc123"
TEMPLATE = {
    "name": "Acme",
    "questions": {"default": {"urgent": {"type": "noul", "instructions": "needs it today"}}},
    "states": {"support": ["my invoice is wrong"]},
    "model": {"name": "support_v3", "hub": REPO, "revision": REVISION},
}


@pytest.fixture
def workdir(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    for name in ("FALCO_PROJECT", "FALCO_MODEL_STORE", "FALCO_DB", "FALCO_SEEDS_DIR"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.delenv(bootstrap.SEED_MODEL_ENV, raising=False)
    return tmp_path


@pytest.fixture
def downloads(tmp_path, monkeypatch, fake_model):
    """A fake Hub serving REVISION as `hub-push` would publish it; records every call."""
    model = fake_model(tmp_path / "trained")
    published = tmp_path / "hub" / REVISION
    published.mkdir(parents=True)
    hub.stage_for_hub(model, published, hub.DEFAULT_BASE, "# card\n")
    calls = []

    def snapshot_download(repo_id, *, revision=None, **kwargs):
        calls.append((repo_id, revision))
        folder = tmp_path / "hub" / str(revision)
        if not folder.is_dir():
            raise OSError(f"no revision {revision}")
        return str(folder)

    monkeypatch.setattr(huggingface_hub, "snapshot_download", snapshot_download)
    return calls


def write_template(workdir, template=TEMPLATE, name="custom"):
    folder = workdir / "seeds"
    folder.mkdir(exist_ok=True)
    (folder / f"{name}.json").write_text(json.dumps(template), encoding="utf-8")
    return folder


def run(workdir, template=TEMPLATE):
    folder = write_template(workdir, template)
    bootstrap.main(
        ["--db", str(workdir / "falco.db"), "--project", "acme", "--template", "custom"]
        + ["--templates", str(folder)]
    )


def models(workdir):
    with connect(workdir / "falco.db") as conn:
        return {row["name"]: row for row in projects.list_models(conn, "acme")}


def test_bootstrap_seeds_the_project_and_activates_its_model(workdir, downloads, capsys):
    run(workdir)

    with connect(workdir / "falco.db") as conn:
        assert list(repo.load_question_set(conn, "acme", "default")) == ["urgent"]
    row = models(workdir)["support_v3"]
    assert row["active"] is True
    assert row["meta"]["source"] == f"hf://{REPO}@{REVISION}"
    assert downloads == [(REPO, REVISION)]
    out = capsys.readouterr().out
    assert "Seeded project acme" in out and "pulled acme/support_v3" in out


def test_bootstrapping_again_downloads_nothing(workdir, downloads, capsys):
    run(workdir)

    run(workdir)

    assert downloads == [(REPO, REVISION)]
    assert "already pulled" in capsys.readouterr().out


@pytest.mark.parametrize("value", ["off", "OFF", "0", "false", "no"])
def test_seed_model_off_only_seeds(workdir, downloads, monkeypatch, value):
    monkeypatch.setenv(bootstrap.SEED_MODEL_ENV, value)

    run(workdir)

    assert downloads == []
    assert models(workdir) == {}
    with connect(workdir / "falco.db") as conn:
        assert projects.get_project(conn, "acme") is not None


def test_an_unpublished_model_only_seeds_with_a_warning(workdir, downloads, caplog):
    template = {**TEMPLATE, "model": {"name": "support_v3", "hub": "", "revision": ""}}

    with caplog.at_level(logging.WARNING):
        run(workdir, template)

    assert downloads == []
    assert models(workdir) == {}
    assert "seed model not published yet; see README 'Publishing the seed model'" in caplog.text


def test_a_template_without_a_model_only_seeds(workdir, downloads):
    template = {key: value for key, value in TEMPLATE.items() if key != "model"}

    run(workdir, template)

    assert downloads == []
    assert models(workdir) == {}


def test_a_download_failure_fails_with_a_clear_message(workdir, downloads):
    template = {**TEMPLATE, "model": {"name": "support_v3", "hub": REPO, "revision": "gone"}}

    with pytest.raises(SystemExit) as exit_info:
        run(workdir, template)

    assert str(exit_info.value) == (
        f"could not download the seed model {REPO}@gone: no revision gone;"
        " retry or set FALCO_SEED_MODEL=off"
    )
    assert models(workdir) == {}


def test_a_model_the_user_trained_with_that_name_is_kept(workdir, downloads, fake_model, caplog):
    run(workdir, {key: value for key, value in TEMPLATE.items() if key != "model"})
    fake_model(workdir / "models" / "acme" / "support_v3", b"mine")
    with connect(workdir / "falco.db") as conn:
        projects.register_model(conn, "acme", "support_v3", "models/acme/support_v3")

    with caplog.at_level(logging.WARNING):
        run(workdir)

    assert downloads == []
    assert models(workdir)["support_v3"]["meta"] is None
    assert "left untouched" in caplog.text


def test_flags_fall_back_to_the_environment(workdir, downloads, monkeypatch):
    folder = write_template(workdir, name="support")
    monkeypatch.setenv("FALCO_DB", str(workdir / "other.db"))
    monkeypatch.setenv("FALCO_PROJECT", "acme")
    monkeypatch.setenv("FALCO_SEEDS_DIR", str(folder))

    bootstrap.main([])

    with connect(workdir / "other.db") as conn:
        assert projects.get_model(conn, "acme", "support_v3")["active"] is True


def test_an_unknown_template_is_reported(workdir):
    with pytest.raises(SystemExit, match="falco bootstrap: unknown template"):
        bootstrap.main(["--db", str(workdir / "falco.db"), "--template", "nope"])
