"""Where trained model weights live: a ``ModelStore`` port with two adapters.

* ``LocalModelStore`` (the default): folders under ``models/<project>/<name>/`` next to the
  database, exactly as before. Used when ``FALCO_MODEL_STORE`` is unset or ``local``.
* ``S3ModelStore``: any S3-compatible object store (MinIO, AWS S3, R2), with
  ``FALCO_MODEL_STORE=s3``. Objects live at ``<bucket>/<project>/<name>/<version>/...``;
  ``manifest.json`` (every file with its size and sha256, plus config and metrics) is
  uploaded last, so a version without a manifest is never complete nor loadable.

Hugging Face ``from_pretrained`` and ``torch.load`` need a local directory, so ``fetch``
downloads a version into a local cache (``FALCO_MODEL_CACHE``), checks every sha256,
moves it into place atomically and returns that folder for ``Classifier(folder)``.

Settings (flag -> environment -> default, as everywhere in Falco):

    FALCO_MODEL_STORE        local | s3 (default local)
    FALCO_S3_ENDPOINT        host:port or URL (unset: AWS)
    FALCO_S3_BUCKET          bucket name (required for s3; created when missing)
    FALCO_S3_ACCESS_KEY      access key (unset: the usual AWS credential chain)
    FALCO_S3_SECRET_KEY      secret key
    FALCO_S3_REGION          region (default us-east-1)
    FALCO_S3_SECURE          true | false: https or http for an endpoint without scheme
    FALCO_MODEL_CACHE        local cache (default .falco_cache/models, relative to the root)
    FALCO_MODEL_CACHE_KEEP   cached versions kept, least recently used go first (default 3)
"""

import hashlib
import json
import os
import shutil
import tempfile
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path, PurePosixPath
from typing import Any, Protocol

from falco.storage.projects import MODELS_DIR, check_project_id

MANIFEST = "manifest.json"
CONFIG_FILE = "config.json"
METRICS_FILE = "metrics.json"
HEAD_FILE = "head.pt"
STORE_ENV = "FALCO_MODEL_STORE"
CACHE_ENV = "FALCO_MODEL_CACHE"
CACHE_KEEP_ENV = "FALCO_MODEL_CACHE_KEEP"
DEFAULT_CACHE = Path(".falco_cache") / "models"
DEFAULT_CACHE_KEEP = 3
DEFAULT_REGION = "us-east-1"
MULTIPART_THRESHOLD = 64 * 1024 * 1024
HASH_CHUNK = 1024 * 1024

ModelMeta = dict[str, Any]
"""What listing a model needs: config, metrics, complete, mtime (and files for S3)."""


class ModelStoreError(RuntimeError):
    """A model cannot be stored or fetched (missing, unreachable, misconfigured)."""


class CorruptModel(ModelStoreError):
    """A downloaded file does not match its manifest."""


@dataclass(frozen=True)
class ModelRef:
    """One stored model: ``uri`` is a path for local, ``s3://bucket/project/name/version``."""

    store: str
    project: str
    name: str
    uri: str
    version: str | None = None


class ModelStore(Protocol):
    kind: str

    def publish(self, project: str, name: str, folder: Path) -> ModelRef: ...

    def fetch(self, ref: ModelRef) -> Path: ...

    def read_meta(self, ref: ModelRef) -> ModelMeta: ...

    def delete(self, ref: ModelRef) -> None: ...

    def delete_project(self, project: str) -> None: ...


def logical_folder(project: str, name: str) -> str:
    """The ``models/<project>/<name>`` id a model shows in the Studio, wherever it lives."""
    return f"{MODELS_DIR}/{project}/{name}"


def ref_from_uri(uri: str) -> ModelRef:
    """The ref of an ``s3://bucket/<project>/<name>/<version>`` uri (ValueError otherwise)."""
    if not uri.startswith("s3://"):
        raise ValueError(f"not an s3:// model uri: {uri!r}")
    parts = uri[len("s3://") :].split("/")
    if len(parts) != 4 or not all(parts):
        raise ValueError(f"model uris are s3://<bucket>/<project>/<name>/<version>, got {uri!r}")
    _, project, name, version = parts
    return ModelRef("s3", check_project_id(project), check_project_id(name), uri, version)


def ref_from_row(project: str, row: Mapping[str, Any]) -> ModelRef:
    """The ref of a ``models`` row (as returned by ``projects.list_models``)."""
    store = row.get("store") or "local"
    uri = row.get("uri") or row["path"]
    return ModelRef(store, project, row["name"], uri, row.get("version"))


def _read_json(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else None
    except (OSError, ValueError):
        return None


def folder_meta(folder: Path) -> ModelMeta:
    """Config, metrics, completeness and mtime of a model folder on disk."""
    config_path = folder / CONFIG_FILE
    config = _read_json(config_path)
    metrics = _read_json(folder / METRICS_FILE)
    complete = config_path.is_file() and (folder / HEAD_FILE).is_file()
    stamp = config_path if config_path.is_file() else folder
    try:
        mtime = float(stamp.stat().st_mtime)
    except OSError:
        mtime = 0.0
    return {
        "config": config if isinstance(config, dict) else None,
        "metrics": metrics if isinstance(metrics, dict) else None,
        "complete": complete,
        "mtime": mtime,
    }


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(HASH_CHUNK), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _model_files(folder: Path) -> list[dict]:
    """Every file of a model folder (POSIX relative path, size, sha256), sorted."""
    files = []
    for path in sorted(p for p in folder.rglob("*") if p.is_file()):
        relative = path.relative_to(folder).as_posix()
        if relative == MANIFEST:
            continue
        files.append({"path": relative, "size": path.stat().st_size, "sha256": _sha256(path)})
    return files


def _safe_relative(raw: Any) -> str:
    """A manifest path that stays inside its version folder, else CorruptModel."""
    if not isinstance(raw, str) or not raw:
        raise CorruptModel(f"bad file path in manifest: {raw!r}")
    path = PurePosixPath(raw)
    if path.is_absolute() or ".." in path.parts or "\\" in raw or ":" in raw:
        raise CorruptModel(f"file path escapes the model folder: {raw!r}")
    return path.as_posix()


# ---------- local folders ----------


class LocalModelStore:
    """Models as folders on disk: training writes them in place, nothing is copied."""

    kind = "local"

    def __init__(self, root: Path | str):
        self.root = Path(root)

    def _path(self, ref: ModelRef) -> Path:
        path = Path(ref.uri)
        return path if path.is_absolute() else self.root / path

    def publish(self, project: str, name: str, folder: Path) -> ModelRef:
        check_project_id(project)
        check_project_id(name)
        return ModelRef(self.kind, project, name, Path(folder).as_posix())

    def fetch(self, ref: ModelRef) -> Path:
        path = self._path(ref)
        if not path.is_dir():
            raise ModelStoreError(f"model folder not found: {ref.uri!r}")
        return path

    def read_meta(self, ref: ModelRef) -> ModelMeta:
        return folder_meta(self._path(ref))

    def delete(self, ref: ModelRef) -> None:
        """Remove the folder, only when it lives under models/<project>/; never elsewhere."""
        own = (self.root / MODELS_DIR / check_project_id(ref.project)).resolve()
        folder = self._path(ref).resolve()
        if folder.is_relative_to(own) and folder != own:
            shutil.rmtree(folder, ignore_errors=True)

    def delete_project(self, project: str) -> None:
        shutil.rmtree(self.root / MODELS_DIR / check_project_id(project), ignore_errors=True)


# ---------- S3 (MinIO, AWS S3, R2) ----------


def _client_errors() -> tuple[type[BaseException], ...]:
    from botocore.exceptions import BotoCoreError, ClientError

    return (BotoCoreError, ClientError)


def _is_missing(error: BaseException) -> bool:
    response = getattr(error, "response", None) or {}
    code = str(response.get("Error", {}).get("Code", ""))
    return code in ("404", "NoSuchKey", "NoSuchBucket", "NotFound")


class S3ModelStore:
    """Models as immutable versions in an S3 bucket, fetched into a local cache."""

    kind = "s3"

    def __init__(
        self,
        client: Any,
        bucket: str,
        cache_dir: Path | str,
        keep: int = DEFAULT_CACHE_KEEP,
        region: str = DEFAULT_REGION,
    ):
        if keep < 1:
            raise ValueError(f"{CACHE_KEEP_ENV} must be at least 1, got {keep}")
        self.client = client
        self.bucket = bucket
        self.cache_dir = Path(cache_dir)
        self.keep = keep
        self.region = region
        self._bucket_ready = False

    # ----- helpers -----

    def _transfer_config(self) -> Any:
        from boto3.s3.transfer import TransferConfig

        return TransferConfig(
            multipart_threshold=MULTIPART_THRESHOLD, multipart_chunksize=MULTIPART_THRESHOLD
        )

    def _ensure_bucket(self) -> None:
        """Create the bucket on first use when it does not exist yet."""
        if self._bucket_ready:
            return
        try:
            self.client.head_bucket(Bucket=self.bucket)
        except _client_errors() as error:
            if not _is_missing(error):
                raise ModelStoreError(f"cannot reach bucket {self.bucket!r}: {error}") from error
            kwargs: dict[str, Any] = {"Bucket": self.bucket}
            if self.region != DEFAULT_REGION:
                kwargs["CreateBucketConfiguration"] = {"LocationConstraint": self.region}
            self.client.create_bucket(**kwargs)
        self._bucket_ready = True

    def _location(self, ref: ModelRef) -> tuple[str, str]:
        """(bucket, key prefix ending in /) of a version."""
        parsed = ref_from_uri(ref.uri)
        bucket = ref.uri[len("s3://") :].split("/", 1)[0]
        return bucket, f"{parsed.project}/{parsed.name}/{parsed.version}/"

    def _manifest(self, ref: ModelRef) -> dict | None:
        bucket, prefix = self._location(ref)
        try:
            body = self.client.get_object(Bucket=bucket, Key=prefix + MANIFEST)["Body"].read()
        except _client_errors() as error:
            if _is_missing(error):
                return None
            raise ModelStoreError(f"cannot read the manifest of {ref.uri}: {error}") from error
        try:
            manifest = json.loads(body)
        except ValueError as error:
            raise CorruptModel(f"unreadable manifest in {ref.uri}") from error
        if not isinstance(manifest, dict) or not isinstance(manifest.get("files"), list):
            raise CorruptModel(f"malformed manifest in {ref.uri}")
        return manifest

    def _keys(self, prefix: str) -> list[str]:
        paginator = self.client.get_paginator("list_objects_v2")
        keys: list[str] = []
        for page in paginator.paginate(Bucket=self.bucket, Prefix=prefix):
            keys += [item["Key"] for item in page.get("Contents", [])]
        return keys

    def _versions(self, project: str, name: str) -> list[str]:
        paginator = self.client.get_paginator("list_objects_v2")
        versions: list[str] = []
        prefix = f"{project}/{name}/"
        for page in paginator.paginate(Bucket=self.bucket, Prefix=prefix, Delimiter="/"):
            versions += [
                p["Prefix"][len(prefix) :].rstrip("/") for p in page.get("CommonPrefixes", [])
            ]
        return versions

    def _delete_prefix(self, prefix: str) -> None:
        self._ensure_bucket()
        try:
            keys = self._keys(prefix)
            for start in range(0, len(keys), 1000):
                objects = [{"Key": key} for key in keys[start : start + 1000]]
                self.client.delete_objects(Bucket=self.bucket, Delete={"Objects": objects})
        except _client_errors() as error:
            raise ModelStoreError(f"cannot delete s3://{self.bucket}/{prefix}: {error}") from error

    def _uri(self, project: str, name: str, version: str) -> str:
        return f"s3://{self.bucket}/{project}/{name}/{version}"

    # ----- port -----

    def publish(self, project: str, name: str, folder: Path) -> ModelRef:
        """Upload a finished model folder as a new version; the manifest goes last.

        Publishing the same content again returns the version already uploaded.
        """
        check_project_id(project)
        check_project_id(name)
        folder = Path(folder)
        meta = folder_meta(folder)
        if not meta["complete"]:
            raise ModelStoreError(f"{folder} is not a finished model (config.json, head.pt)")
        files = _model_files(folder)
        digest = hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()[:12]
        self._ensure_bucket()
        try:
            for version in self._versions(project, name):
                ref = ModelRef(self.kind, project, name, self._uri(project, name, version), version)
                if version.endswith(f"-{digest}") and self._manifest(ref) is not None:
                    return ref
            now = datetime.now(UTC)
            version = f"{now:%Y%m%dT%H%M%SZ}-{digest}"
            prefix = f"{project}/{name}/{version}/"
            config = self._transfer_config()
            for entry in files:
                self.client.upload_file(
                    str(folder / entry["path"]), self.bucket, prefix + entry["path"], Config=config
                )
            manifest = {
                "project": project,
                "name": name,
                "version": version,
                "created_at": now.timestamp(),
                "files": files,
                "config": meta["config"],
                "metrics": meta["metrics"],
            }
            self.client.put_object(
                Bucket=self.bucket,
                Key=prefix + MANIFEST,
                Body=json.dumps(manifest, indent=1).encode("utf-8"),
                ContentType="application/json",
            )
        except _client_errors() as error:
            raise ModelStoreError(
                f"cannot upload {folder} to s3://{self.bucket}: {error}"
            ) from error
        return ModelRef(self.kind, project, name, self._uri(project, name, version), version)

    def read_meta(self, ref: ModelRef) -> ModelMeta:
        manifest = self._manifest(ref)
        if manifest is None:
            return {"config": None, "metrics": None, "complete": False, "mtime": 0.0}
        config, metrics = manifest.get("config"), manifest.get("metrics")
        return {
            "config": config if isinstance(config, dict) else None,
            "metrics": metrics if isinstance(metrics, dict) else None,
            "complete": True,
            "mtime": float(manifest.get("created_at") or 0.0),
            "version": manifest.get("version"),
            "files": manifest["files"],
        }

    def fetch(self, ref: ModelRef) -> Path:
        """A local folder with the version's files, downloaded and checked once."""
        parsed = ref_from_uri(ref.uri)
        target = self.cache_dir / parsed.project / parsed.name / str(parsed.version)
        if (target / MANIFEST).is_file():
            os.utime(target)
            self._prune(keep=target)
            return target
        manifest = self._manifest(ref)
        if manifest is None:
            raise ModelStoreError(f"{ref.uri} has no manifest: it is missing or still uploading")
        bucket, prefix = self._location(ref)
        target.parent.mkdir(parents=True, exist_ok=True)
        staging = Path(tempfile.mkdtemp(prefix=".tmp-", dir=target.parent))
        try:
            config = self._transfer_config()
            for entry in manifest["files"]:
                relative = _safe_relative(entry.get("path"))
                local = staging / relative
                local.parent.mkdir(parents=True, exist_ok=True)
                self.client.download_file(bucket, prefix + relative, str(local), Config=config)
                if local.stat().st_size != entry.get("size") or _sha256(local) != entry.get(
                    "sha256"
                ):
                    raise CorruptModel(f"{relative} of {ref.uri} does not match its manifest")
            (staging / MANIFEST).write_text(json.dumps(manifest), encoding="utf-8")
            try:
                os.replace(staging, target)
            except OSError:
                if not (target / MANIFEST).is_file():  # not another process winning the race
                    raise
        except _client_errors() as error:
            raise ModelStoreError(f"cannot download {ref.uri}: {error}") from error
        finally:
            shutil.rmtree(staging, ignore_errors=True)
        self._prune(keep=target)
        return target

    def _prune(self, keep: Path) -> None:
        """Drop the least recently used cached versions beyond ``self.keep``."""
        if not self.cache_dir.is_dir():
            return
        versions = [
            path
            for path in self.cache_dir.glob("*/*/*")
            if path.is_dir() and not path.name.startswith(".tmp-")
        ]
        versions.sort(key=lambda path: path.stat().st_mtime, reverse=True)
        for path in versions[self.keep :]:
            if path != keep:
                shutil.rmtree(path, ignore_errors=True)

    def delete(self, ref: ModelRef) -> None:
        """Remove every version of the model from the bucket and the cache."""
        project, name = check_project_id(ref.project), check_project_id(ref.name)
        self._delete_prefix(f"{project}/{name}/")
        shutil.rmtree(self.cache_dir / project / name, ignore_errors=True)

    def delete_project(self, project: str) -> None:
        project = check_project_id(project)
        self._delete_prefix(f"{project}/")
        shutil.rmtree(self.cache_dir / project, ignore_errors=True)


# ---------- factory ----------


def _flag(raw: str | None, default: bool) -> bool:
    if raw is None or raw == "":
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


def s3_client_from_env(environ: Mapping[str, str]) -> Any:
    import boto3
    from botocore.config import Config

    endpoint = environ.get("FALCO_S3_ENDPOINT") or None
    if endpoint and "://" not in endpoint:
        scheme = "https" if _flag(environ.get("FALCO_S3_SECURE"), True) else "http"
        endpoint = f"{scheme}://{endpoint}"
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=environ.get("FALCO_S3_ACCESS_KEY") or None,
        aws_secret_access_key=environ.get("FALCO_S3_SECRET_KEY") or None,
        region_name=environ.get("FALCO_S3_REGION") or DEFAULT_REGION,
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
    )


def model_store_from_env(
    root: Path | str, environ: Mapping[str, str] | None = None
) -> LocalModelStore | S3ModelStore:
    """The configured store: FALCO_MODEL_STORE=s3 builds S3, anything unset is local."""
    environ = os.environ if environ is None else environ
    root = Path(root)
    kind = (environ.get(STORE_ENV) or "local").strip().lower()
    if kind == "local":
        return LocalModelStore(root)
    if kind != "s3":
        raise ValueError(f"{STORE_ENV} must be 'local' or 's3', got {kind!r}")
    bucket = environ.get("FALCO_S3_BUCKET")
    if not bucket:
        raise ValueError(f"{STORE_ENV}=s3 needs FALCO_S3_BUCKET")
    cache = Path(environ.get(CACHE_ENV) or DEFAULT_CACHE)
    if not cache.is_absolute():
        cache = root / cache
    raw_keep = environ.get(CACHE_KEEP_ENV) or str(DEFAULT_CACHE_KEEP)
    try:
        keep = int(raw_keep)
    except ValueError as error:
        raise ValueError(f"{CACHE_KEEP_ENV} must be an integer, got {raw_keep!r}") from error
    return S3ModelStore(
        s3_client_from_env(environ),
        bucket,
        cache,
        keep=keep,
        region=environ.get("FALCO_S3_REGION") or DEFAULT_REGION,
    )


def fetch_ref(ref: ModelRef, root: Path | str, environ: Mapping[str, str] | None = None) -> str:
    """The local folder to load a model from: a local ref is its path, untouched; an s3
    ref is fetched into the cache of the store configured in the environment."""
    if ref.store == "local":
        return ref.uri
    store = model_store_from_env(root, environ)
    if store.kind != ref.store:
        raise ModelStoreError(f"{ref.uri} needs {STORE_ENV}=s3 and the FALCO_S3_* settings")
    return str(store.fetch(ref))


def fetch_location(
    location: str, root: Path | str, environ: Mapping[str, str] | None = None
) -> str:
    """A local folder for a model location: s3:// uris are fetched, paths pass through."""
    if not location.startswith("s3://"):
        return location
    return fetch_ref(ref_from_uri(location), root, environ)
