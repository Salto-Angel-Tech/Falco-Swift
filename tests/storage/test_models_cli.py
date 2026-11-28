"""`falco models push`: upload local model folders to the S3 store and switch their rows."""

import pytest

from falco.storage import models_cli, projects
from falco.storage.db import connect

BUCKET = "falco-models"


@pytest.fixture
def workdir(tmp_path, monkeypatch, fake_model):
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("FALCO_PROJECT", raising=False)
    with connect(tmp_path / "falco.db") as conn:
        projects.create_project(conn, "acme")
        for project, name in (("default", "m1"), ("acme", "a1")):
            fake_model(tmp_path / "models" / project / name)
            projects.register_model(conn, project, name, f"models/{project}/{name}", base="bert")
        projects.activate_model(conn, "default", "m1")
        projects.register_model(conn, "default", "gone", "models/default/gone")
    return tmp_path


def run(workdir, *args):
    models_cli.main(["--db", str(workdir / "falco.db"), "push", *args])


def test_push_uploads_the_projects_models_and_switches_their_rows(
    workdir, s3_env, s3_client, capsys
):
    run(workdir, "--project", "default")

    with connect(workdir / "falco.db") as conn:
        m1 = projects.get_model(conn, "default", "m1")
        gone = projects.get_model(conn, "default", "gone")
        a1 = projects.get_model(conn, "acme", "a1")
    assert (m1["store"], m1["active"], m1["base"]) == ("s3", True, "bert")
    assert m1["uri"].startswith(f"s3://{BUCKET}/default/m1/")
    assert m1["meta"]["complete"] is True
    assert gone["store"] == "local"  # no folder on disk: skipped, reported
    assert a1["store"] == "local"  # another project
    keys = s3_client.list_objects_v2(Bucket=BUCKET, Prefix="default/m1/")["KeyCount"]
    assert keys == 5
    out = capsys.readouterr().out
    assert "pushed default/m1" in out and "skipped default/gone" in out


def test_push_all_covers_every_project_and_is_idempotent(workdir, s3_env, s3_client, capsys):
    run(workdir, "--all")
    with connect(workdir / "falco.db") as conn:
        first = projects.get_model(conn, "acme", "a1")["uri"]

    run(workdir, "--all")

    with connect(workdir / "falco.db") as conn:
        assert projects.get_model(conn, "acme", "a1")["uri"] == first
    assert "already in s3" in capsys.readouterr().out
    assert s3_client.list_objects_v2(Bucket=BUCKET, Prefix="acme/")["KeyCount"] == 5


def test_push_needs_the_s3_store(workdir, monkeypatch):
    monkeypatch.delenv("FALCO_MODEL_STORE", raising=False)

    with pytest.raises(SystemExit, match="FALCO_MODEL_STORE=s3"):
        run(workdir)
