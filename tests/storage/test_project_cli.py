import pytest

from falco.storage import projects
from falco.storage.db import connect
from falco.storage.project_cli import main


@pytest.fixture
def db(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    return str(tmp_path / "falco.db")


def run(db, *args):
    main(["--db", db, *args])


def test_new_creates_a_project_with_typed_settings(db, capsys):
    run(db, "new", "acme", "--name", "Acme", "--set", "provider=groq", "--set", "max_len=256")

    with connect(db) as conn:
        project = projects.get_project(conn, "acme")
    assert project["name"] == "Acme"
    assert project["settings"] == {"provider": "groq", "max_len": 256}
    assert "Created project acme" in capsys.readouterr().out


def test_new_on_an_existing_project_fails(db):
    run(db, "new", "acme")

    with pytest.raises(SystemExit, match="already exists"):
        run(db, "new", "acme")


def test_ls_lists_every_project(db, capsys):
    run(db, "new", "acme")
    capsys.readouterr()

    run(db, "ls")

    out = capsys.readouterr().out
    assert "acme" in out and "default" in out


def test_show_prints_settings_and_models(db, capsys):
    run(db, "new", "acme", "--set", "provider=groq")
    with connect(db) as conn:
        projects.register_model(conn, "acme", "m1", "models/acme/m1")
        projects.activate_model(conn, "acme", "m1")
    capsys.readouterr()

    run(db, "show", "acme")

    out = capsys.readouterr().out
    assert '"provider": "groq"' in out
    assert "* m1" in out  # the active model is starred


def test_set_merges_settings(db):
    run(db, "new", "acme", "--set", "provider=groq")

    run(db, "set", "acme", "pooling=mean")

    with connect(db) as conn:
        assert projects.get_project(conn, "acme")["settings"] == {
            "provider": "groq",
            "pooling": "mean",
        }


def test_a_malformed_setting_is_rejected(db):
    with pytest.raises(SystemExit, match="key=value"):
        run(db, "new", "acme", "--set", "provider")


def test_activate_switches_the_active_model(db):
    run(db, "new", "acme")
    with connect(db) as conn:
        projects.register_model(conn, "acme", "m1", "p1")

    run(db, "activate", "acme", "m1")

    with connect(db) as conn:
        assert projects.active_model(conn, "acme")["name"] == "m1"


def test_rm_needs_confirmation(db):
    run(db, "new", "acme")

    with pytest.raises(SystemExit, match="--yes"):
        run(db, "rm", "acme")


def test_rm_deletes_rows_and_only_the_projects_own_model_folders(db, tmp_path):
    run(db, "new", "acme")
    own = tmp_path / "models" / "acme" / "m1"
    outside = tmp_path / "shared_model"
    own.mkdir(parents=True)
    outside.mkdir()
    with connect(db) as conn:
        projects.register_model(conn, "acme", "m1", "models/acme/m1")
        projects.register_model(conn, "acme", "shared", "shared_model")

    run(db, "rm", "acme", "--yes")

    with connect(db) as conn:
        assert projects.get_project(conn, "acme") is None
    assert not own.exists()
    assert outside.exists(), "a folder outside models/<project>/ is never deleted"


def test_the_default_project_cannot_be_removed(db):
    with pytest.raises(SystemExit, match="default"):
        run(db, "rm", "default", "--yes")


def test_rm_deletes_the_projects_prefix_in_the_s3_store(
    db, tmp_path, fake_model, s3_env, s3_client, capsys
):
    from falco.storage.model_store import model_store_from_env

    run(db, "new", "acme")
    store = model_store_from_env(tmp_path)
    ref = store.publish("acme", "m1", fake_model(tmp_path / "work" / "m1"))
    store.publish("default", "m1", fake_model(tmp_path / "work" / "m1"))
    with connect(db) as conn:
        projects.register_model(conn, "acme", "m1", ref.uri, store="s3", uri=ref.uri)

    run(db, "rm", "acme", "--yes")

    assert s3_client.list_objects_v2(Bucket="falco-models", Prefix="acme/")["KeyCount"] == 0
    assert s3_client.list_objects_v2(Bucket="falco-models", Prefix="default/")["KeyCount"] > 0
    assert "kept" not in capsys.readouterr().out
