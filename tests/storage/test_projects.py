import pytest

from falco.storage import projects
from falco.storage.db import connect


@pytest.fixture
def conn(tmp_path):
    with connect(tmp_path / "falco.db") as conn:
        yield conn


# ---------- resolution ----------


def test_resolve_prefers_the_flag_then_the_environment_then_default(monkeypatch):
    monkeypatch.delenv("FALCO_PROJECT", raising=False)
    assert projects.resolve_project(None) == "default"

    monkeypatch.setenv("FALCO_PROJECT", "from-env")
    assert projects.resolve_project(None) == "from-env"
    assert projects.resolve_project("flag") == "flag"


def test_resolve_rejects_unsafe_ids():
    with pytest.raises(ValueError):
        projects.resolve_project("../etc")


# ---------- projects ----------


def test_create_get_and_list(conn):
    created = projects.create_project(conn, "acme", name="Acme Corp", settings={"provider": "groq"})

    assert created == {
        "id": "acme",
        "name": "Acme Corp",
        "settings": {"provider": "groq"},
        "created_at": created["created_at"],
    }
    assert projects.get_project(conn, "acme") == created
    assert [p["id"] for p in projects.list_projects(conn)] == ["acme", "default"]


def test_name_defaults_to_the_id(conn):
    assert projects.create_project(conn, "beta")["name"] == "beta"


def test_creating_an_existing_project_fails(conn):
    projects.create_project(conn, "acme")

    with pytest.raises(projects.ProjectExists):
        projects.create_project(conn, "acme")


@pytest.mark.parametrize(
    ("name", "slug"),
    [
        ("Acme Corp", "acme-corp"),
        ("  Café  Niño! ", "cafe-nino"),
        ("a__b//c", "a-b-c"),
        ("---", "project"),
        ("", "project"),
        ("日本", "project"),
    ],
)
def test_slugify(name, slug):
    assert projects.slugify(name) == slug


def test_slugify_caps_the_length_without_a_trailing_dash():
    slug = projects.slugify("word " * 20)

    assert len(slug) <= 40
    assert not slug.endswith("-")
    assert projects.ID_PATTERN.match(slug)


def test_unique_project_id_appends_a_counter_on_collision(conn):
    assert projects.unique_project_id(conn, "Acme Corp") == "acme-corp"
    projects.create_project(conn, "acme-corp")
    assert projects.unique_project_id(conn, "Acme Corp") == "acme-corp-2"
    projects.create_project(conn, "acme-corp-2")
    assert projects.unique_project_id(conn, "Acme Corp") == "acme-corp-3"


def test_create_project_without_an_id_generates_one_from_the_name(conn):
    first = projects.create_project(conn, name="Acme Corp")
    second = projects.create_project(conn, name="Acme Corp")

    assert (first["id"], first["name"]) == ("acme-corp", "Acme Corp")
    assert second["id"] == "acme-corp-2"


def test_create_project_needs_an_id_or_a_name(conn):
    with pytest.raises(ValueError):
        projects.create_project(conn)


def test_ensure_project_is_idempotent(conn):
    first = projects.ensure_project(conn, "acme", name="Acme")
    again = projects.ensure_project(conn, "acme", name="Ignored")

    assert again == first


def test_get_missing_project_returns_none(conn):
    assert projects.get_project(conn, "ghost") is None


def test_require_project_raises_for_a_missing_one(conn):
    with pytest.raises(projects.ProjectNotFound, match="ghost"):
        projects.require_project(conn, "ghost")


def test_update_settings_merges_keys(conn):
    projects.create_project(conn, "acme", settings={"provider": "groq", "max_len": 384})

    updated = projects.update_settings(conn, "acme", {"max_len": 256, "pooling": "mean"})

    assert updated["settings"] == {"provider": "groq", "max_len": 256, "pooling": "mean"}


def test_settings_must_be_an_object(conn):
    with pytest.raises(ValueError, match="settings"):
        projects.create_project(conn, "acme", settings=["not", "a", "dict"])


def test_delete_project_reports_its_model_paths_and_removes_rows(conn):
    projects.create_project(conn, "acme")
    projects.register_model(conn, "acme", "m1", "models/acme/m1")
    conn.execute(
        "INSERT INTO cases (project_id, case_set, name, state_json) VALUES ('acme', 's', 'c', '1')"
    )

    removed = projects.delete_project(conn, "acme")

    assert removed == ["models/acme/m1"]
    assert projects.get_project(conn, "acme") is None
    assert conn.execute("SELECT COUNT(*) FROM cases").fetchone()[0] == 0


def test_deleting_a_missing_project_raises(conn):
    with pytest.raises(projects.ProjectNotFound):
        projects.delete_project(conn, "ghost")


# ---------- models ----------


def test_register_and_list_models(conn):
    projects.register_model(conn, "default", "m1", "models/default/m1", base="bert")

    [model] = projects.list_models(conn, "default")
    assert (model["name"], model["path"], model["base"], model["active"]) == (
        "m1",
        "models/default/m1",
        "bert",
        False,
    )


def test_registering_again_updates_the_path(conn):
    projects.register_model(conn, "default", "m1", "old")
    projects.register_model(conn, "default", "m1", "new")

    assert [m["path"] for m in projects.list_models(conn, "default")] == ["new"]


def test_activating_a_model_deactivates_the_previous_one(conn):
    projects.register_model(conn, "default", "m1", "p1")
    projects.register_model(conn, "default", "m2", "p2")

    projects.activate_model(conn, "default", "m1")
    projects.activate_model(conn, "default", "m2")

    assert projects.active_model(conn, "default")["name"] == "m2"
    assert [m["name"] for m in projects.list_models(conn, "default") if m["active"]] == ["m2"]


def test_activating_an_unknown_model_raises(conn):
    with pytest.raises(KeyError, match="ghost"):
        projects.activate_model(conn, "default", "ghost")


def test_models_are_scoped_to_their_project(conn):
    projects.create_project(conn, "acme")
    projects.register_model(conn, "acme", "m1", "p1")
    projects.activate_model(conn, "acme", "m1")

    assert projects.list_models(conn, "default") == []
    assert projects.active_model(conn, "default") is None
    with pytest.raises(KeyError):
        projects.activate_model(conn, "default", "m1")


def test_model_dir_lives_under_the_project_id(tmp_path):
    assert projects.model_dir(tmp_path, "acme", "m1") == tmp_path / "models" / "acme" / "m1"


# ---------- model resolution ----------


def test_resolve_model_uses_the_active_one_when_none_is_given(conn):
    projects.register_model(conn, "default", "m1", "models/default/m1")
    projects.activate_model(conn, "default", "m1")

    assert projects.resolve_model_path(conn, "default", None) == "models/default/m1"


def test_resolve_model_by_registered_name(conn):
    projects.register_model(conn, "default", "m1", "models/default/m1")

    assert projects.resolve_model_path(conn, "default", "m1") == "models/default/m1"


def test_an_unregistered_value_is_taken_as_a_path(conn):
    assert projects.resolve_model_path(conn, "default", "some/folder") == "some/folder"


def test_resolve_without_an_active_model_explains_what_to_do(conn):
    with pytest.raises(LookupError, match="falco train"):
        projects.resolve_model_path(conn, "default", None)


def test_resolve_never_returns_another_projects_model(conn):
    projects.create_project(conn, "acme")
    projects.register_model(conn, "acme", "m1", "models/acme/m1")
    projects.activate_model(conn, "acme", "m1")

    assert projects.resolve_model_path(conn, "default", "m1") == "m1"  # just a path
    with pytest.raises(LookupError):
        projects.resolve_model_path(conn, "default", None)


# ---------- stored models (local or s3) ----------


def test_register_model_records_store_uri_version_and_meta(conn):
    meta = {"config": {"base": "bert"}, "metrics": {"accuracy": 0.9}, "complete": True}
    projects.register_model(
        conn,
        "default",
        "m1",
        "s3://b/default/m1/v1",
        base="bert",
        store="s3",
        uri="s3://b/default/m1/v1",
        version="v1",
        meta=meta,
    )

    [model] = projects.list_models(conn, "default")
    assert (model["store"], model["uri"], model["version"]) == ("s3", "s3://b/default/m1/v1", "v1")
    assert model["meta"] == meta


def test_a_plain_registration_is_a_local_model_without_meta(conn):
    projects.register_model(conn, "default", "m1", "models/default/m1")

    [model] = projects.list_models(conn, "default")
    assert (model["store"], model["uri"], model["version"], model["meta"]) == (
        "local",
        None,
        None,
        None,
    )


def test_resolve_model_gives_a_ref_of_the_active_or_named_model(conn):
    projects.register_model(conn, "default", "m1", "models/default/m1")
    projects.register_model(
        conn,
        "default",
        "m2",
        "s3://b/default/m2/v9",
        store="s3",
        uri="s3://b/default/m2/v9",
        version="v9",
    )
    projects.activate_model(conn, "default", "m2")

    active = projects.resolve_model(conn, "default", None)
    named = projects.resolve_model(conn, "default", "m1")
    path = projects.resolve_model(conn, "default", "some/folder")

    assert (active.store, active.name, active.uri, active.version) == (
        "s3",
        "m2",
        "s3://b/default/m2/v9",
        "v9",
    )
    assert (named.store, named.uri) == ("local", "models/default/m1")
    assert (path.store, path.uri) == ("local", "some/folder")


def test_resolve_model_reads_an_s3_uri_as_a_remote_ref(conn):
    ref = projects.resolve_model(conn, "default", "s3://b/acme/m1/v1")

    assert (ref.store, ref.project, ref.name, ref.version) == ("s3", "acme", "m1", "v1")
