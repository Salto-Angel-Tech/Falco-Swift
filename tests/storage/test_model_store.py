"""Contract tests of the ModelStore port: the same suite runs against the local folders and
against S3 (MinIO in production, moto here), plus the S3-only guarantees (manifest last,
sha256 checks, cache reuse and pruning, idempotent publish)."""

import json
import os
from pathlib import Path

import pytest

from falco.storage.model_store import (
    MANIFEST,
    CorruptModel,
    LocalModelStore,
    ModelRef,
    ModelStoreError,
    S3ModelStore,
    model_store_from_env,
    ref_from_uri,
)

BUCKET = "falco-models"
CONFIG = {"base": "bert", "max_len": 128}
METRICS = {"accuracy": 0.9, "dataset": "support"}


def write_model(folder: Path, weights: bytes = b"weights") -> Path:
    """A fake trained model folder: the files falco train writes, with tiny contents."""
    (folder / "encoder").mkdir(parents=True, exist_ok=True)
    (folder / "config.json").write_text(json.dumps(CONFIG), encoding="utf-8")
    (folder / "metrics.json").write_text(json.dumps(METRICS), encoding="utf-8")
    (folder / "head.pt").write_bytes(b"head")
    (folder / "encoder" / "model.safetensors").write_bytes(weights)
    return folder


class SpyClient:
    """Delegates to a real (moto) client and records the keys written, in order."""

    def __init__(self, client):
        self.client = client
        self.written: list[str] = []
        self.downloads = 0

    def upload_file(self, filename, bucket, key, **kwargs):
        self.written.append(key)
        return self.client.upload_file(filename, bucket, key, **kwargs)

    def put_object(self, **kwargs):
        self.written.append(kwargs["Key"])
        return self.client.put_object(**kwargs)

    def download_file(self, *args, **kwargs):
        self.downloads += 1
        return self.client.download_file(*args, **kwargs)

    def __getattr__(self, name):
        return getattr(self.client, name)


def make_s3(s3_client, tmp_path: Path, keep: int = 3) -> S3ModelStore:
    return S3ModelStore(SpyClient(s3_client), BUCKET, tmp_path / "cache", keep=keep)


@pytest.fixture(params=["local", "s3"])
def store(request, tmp_path):
    if request.param == "local":
        return LocalModelStore(tmp_path / "root")
    return make_s3(request.getfixturevalue("s3_client"), tmp_path)


def source_folder(store, tmp_path: Path, project="acme", name="m1") -> Path:
    """Where training writes the model: its own folder for local, a temp one for S3."""
    if isinstance(store, LocalModelStore):
        return write_model(store.root / "models" / project / name)
    return write_model(tmp_path / "work" / name)


# ---------- contract (both adapters) ----------


def test_publish_then_fetch_gives_a_loadable_folder(store, tmp_path):
    ref = store.publish("acme", "m1", source_folder(store, tmp_path))

    folder = store.fetch(ref)

    assert (ref.project, ref.name) == ("acme", "m1")
    assert (folder / "head.pt").read_bytes() == b"head"
    assert (folder / "encoder" / "model.safetensors").read_bytes() == b"weights"


def test_read_meta_carries_config_metrics_and_completeness(store, tmp_path):
    ref = store.publish("acme", "m1", source_folder(store, tmp_path))

    meta = store.read_meta(ref)

    assert meta["complete"] is True
    assert meta["config"] == CONFIG
    assert meta["metrics"] == METRICS
    assert isinstance(meta["mtime"], float)


def test_delete_removes_the_model(store, tmp_path):
    ref = store.publish("acme", "m1", source_folder(store, tmp_path))
    other = store.publish("acme", "m2", source_folder(store, tmp_path, name="m2"))

    store.delete(ref)

    assert store.read_meta(ref)["complete"] is False
    assert store.read_meta(other)["complete"] is True


def test_delete_project_removes_every_model_of_that_project_only(store, tmp_path):
    ref = store.publish("acme", "m1", source_folder(store, tmp_path))
    kept = store.publish("acme2", "m1", source_folder(store, tmp_path, project="acme2"))

    store.delete_project("acme")

    assert store.read_meta(ref)["complete"] is False
    assert store.read_meta(kept)["complete"] is True


# ---------- local only ----------


def test_local_publish_keeps_the_folder_in_place(tmp_path):
    store = LocalModelStore(tmp_path)
    folder = write_model(tmp_path / "models" / "acme" / "m1")

    ref = store.publish("acme", "m1", folder)

    assert ref.store == "local"
    assert store.fetch(ref) == folder
    assert folder.is_dir()


def test_local_delete_never_leaves_the_projects_model_folder(tmp_path):
    store = LocalModelStore(tmp_path / "root")
    outside = write_model(tmp_path / "elsewhere")

    store.delete(ModelRef("local", "acme", "m1", str(outside)))

    assert outside.is_dir()


def test_local_meta_of_a_half_written_model_is_incomplete(tmp_path):
    store = LocalModelStore(tmp_path)
    folder = tmp_path / "models" / "acme" / "m1"
    folder.mkdir(parents=True)
    (folder / "config.json").write_text("{}", encoding="utf-8")

    assert store.read_meta(ModelRef("local", "acme", "m1", str(folder)))["complete"] is False


# ---------- S3 only ----------


def test_s3_uploads_the_manifest_last_with_a_sha256_per_file(s3_client, tmp_path):
    store = make_s3(s3_client, tmp_path)

    ref = store.publish("acme", "m1", write_model(tmp_path / "work"))

    written = store.client.written
    assert written[-1].endswith(f"/{MANIFEST}")
    assert len(written) == 5
    assert ref.uri == f"s3://{BUCKET}/acme/m1/{ref.version}"
    body = s3_client.get_object(Bucket=BUCKET, Key=f"acme/m1/{ref.version}/{MANIFEST}")["Body"]
    manifest = json.loads(body.read())
    files = {entry["path"]: entry for entry in manifest["files"]}
    assert set(files) == {"config.json", "metrics.json", "head.pt", "encoder/model.safetensors"}
    assert files["head.pt"]["size"] == 4
    assert len(files["head.pt"]["sha256"]) == 64


def test_s3_creates_the_bucket_when_missing(s3_client, tmp_path):
    make_s3(s3_client, tmp_path).publish("acme", "m1", write_model(tmp_path / "work"))

    assert BUCKET in [b["Name"] for b in s3_client.list_buckets()["Buckets"]]


def test_s3_version_without_manifest_is_never_complete(s3_client, tmp_path):
    store = make_s3(s3_client, tmp_path)
    ref = store.publish("acme", "m1", write_model(tmp_path / "work"))
    s3_client.delete_object(Bucket=BUCKET, Key=f"acme/m1/{ref.version}/{MANIFEST}")

    assert store.read_meta(ref)["complete"] is False
    with pytest.raises(ModelStoreError):
        store.fetch(ref)


def test_s3_fetch_reuses_the_cached_copy(s3_client, tmp_path):
    store = make_s3(s3_client, tmp_path)
    ref = store.publish("acme", "m1", write_model(tmp_path / "work"))
    first = store.fetch(ref)
    downloads = store.client.downloads

    second = store.fetch(ref)

    assert second == first
    assert store.client.downloads == downloads
    assert first == tmp_path / "cache" / "acme" / "m1" / ref.version
    assert json.loads((first / MANIFEST).read_text(encoding="utf-8"))["name"] == "m1"


def test_s3_rejects_a_corrupt_file_and_leaves_no_cache_behind(s3_client, tmp_path):
    store = make_s3(s3_client, tmp_path)
    ref = store.publish("acme", "m1", write_model(tmp_path / "work"))
    s3_client.put_object(Bucket=BUCKET, Key=f"acme/m1/{ref.version}/head.pt", Body=b"evil")

    with pytest.raises(CorruptModel, match="head.pt"):
        store.fetch(ref)

    model_cache = tmp_path / "cache" / "acme" / "m1"
    assert not model_cache.exists() or list(model_cache.iterdir()) == []


def test_s3_publish_is_idempotent_for_the_same_content(s3_client, tmp_path):
    store = make_s3(s3_client, tmp_path)
    folder = write_model(tmp_path / "work")

    first = store.publish("acme", "m1", folder)
    count = len(store.client.written)
    again = store.publish("acme", "m1", folder)
    changed = store.publish("acme", "m1", write_model(tmp_path / "work", weights=b"new"))

    assert again == first
    assert len(store.client.written) == count + 5  # only the changed model was uploaded
    assert changed.version != first.version


def test_s3_cache_keeps_only_the_most_recent_versions(s3_client, tmp_path):
    store = make_s3(s3_client, tmp_path, keep=2)
    refs = [
        store.publish("acme", f"m{i}", write_model(tmp_path / f"work{i}", weights=bytes([i])))
        for i in range(3)
    ]
    folders = []
    for age, ref in enumerate(refs):
        folders.append(store.fetch(ref))
        os.utime(folders[-1], (1_000_000 + age, 1_000_000 + age))

    store.fetch(refs[2])  # a reuse refreshes it and prunes the cache

    assert [folder.exists() for folder in folders] == [False, True, True]


def test_s3_rejects_manifest_paths_that_escape_the_cache(s3_client, tmp_path):
    store = make_s3(s3_client, tmp_path)
    ref = store.publish("acme", "m1", write_model(tmp_path / "work"))
    key = f"acme/m1/{ref.version}/{MANIFEST}"
    manifest = json.loads(s3_client.get_object(Bucket=BUCKET, Key=key)["Body"].read())
    manifest["files"][0]["path"] = "../../escape.txt"
    s3_client.put_object(Bucket=BUCKET, Key=key, Body=json.dumps(manifest).encode())

    with pytest.raises(CorruptModel):
        store.fetch(ref)


def test_s3_delete_removes_every_version_and_the_cache(s3_client, tmp_path):
    store = make_s3(s3_client, tmp_path)
    ref = store.publish("acme", "m1", write_model(tmp_path / "work"))
    store.publish("acme", "m1", write_model(tmp_path / "work", weights=b"v2"))
    cached = store.fetch(ref)

    store.delete(ref)

    assert s3_client.list_objects_v2(Bucket=BUCKET, Prefix="acme/m1/").get("KeyCount") == 0
    assert not cached.exists()


# ---------- uris and the factory ----------


def test_ref_from_uri_parses_an_s3_uri():
    ref = ref_from_uri("s3://bucket/acme/m1/20261128T000000Z-abc")

    assert ref == ModelRef(
        "s3", "acme", "m1", "s3://bucket/acme/m1/20261128T000000Z-abc", "20261128T000000Z-abc"
    )


@pytest.mark.parametrize("uri", ["s3://bucket/acme/m1", "s3://bucket", "models/acme/m1"])
def test_ref_from_uri_rejects_anything_else(uri):
    with pytest.raises(ValueError):
        ref_from_uri(uri)


def test_factory_defaults_to_local(tmp_path):
    store = model_store_from_env(tmp_path, environ={})

    assert isinstance(store, LocalModelStore)
    assert store.root == tmp_path


def test_factory_builds_s3_from_the_environment(tmp_path):
    environ = {
        "FALCO_MODEL_STORE": "s3",
        "FALCO_S3_ENDPOINT": "localhost:9000",
        "FALCO_S3_BUCKET": "models",
        "FALCO_S3_ACCESS_KEY": "key",
        "FALCO_S3_SECRET_KEY": "secret",
        "FALCO_S3_SECURE": "false",
        "FALCO_MODEL_CACHE": "cache",
        "FALCO_MODEL_CACHE_KEEP": "5",
    }

    store = model_store_from_env(tmp_path, environ=environ)

    assert isinstance(store, S3ModelStore)
    assert (store.bucket, store.cache_dir, store.keep) == ("models", tmp_path / "cache", 5)
    assert store.client.meta.endpoint_url == "http://localhost:9000"


@pytest.mark.parametrize(
    "environ",
    [{"FALCO_MODEL_STORE": "ftp"}, {"FALCO_MODEL_STORE": "s3"}],
    ids=["unknown backend", "s3 without bucket"],
)
def test_factory_rejects_a_bad_configuration(tmp_path, environ):
    with pytest.raises(ValueError):
        model_store_from_env(tmp_path, environ=environ)
