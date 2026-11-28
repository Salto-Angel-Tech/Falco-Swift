"""Fixtures shared across test packages: an in-memory S3 (moto) and fake model folders."""

import json
from pathlib import Path

import pytest

FAKE_CONFIG = {"base": "bert", "max_len": 128}
FAKE_METRICS = {"accuracy": 0.9, "dataset": "support"}


def write_fake_model(folder: Path, weights: bytes = b"weights") -> Path:
    """A fake trained model folder: the files falco train writes, with tiny contents."""
    (folder / "encoder").mkdir(parents=True, exist_ok=True)
    (folder / "config.json").write_text(json.dumps(FAKE_CONFIG), encoding="utf-8")
    (folder / "metrics.json").write_text(json.dumps(FAKE_METRICS), encoding="utf-8")
    (folder / "head.pt").write_bytes(b"head")
    (folder / "encoder" / "model.safetensors").write_bytes(weights)
    return folder


@pytest.fixture
def fake_model():
    return write_fake_model


@pytest.fixture
def s3_client(monkeypatch):
    """A boto3 S3 client against moto: no MinIO, no network."""
    boto3 = pytest.importorskip("boto3")
    moto = pytest.importorskip("moto")
    for name in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"):
        monkeypatch.setenv(name, "testing")
    for name in ("AWS_PROFILE", "AWS_ENDPOINT_URL", "AWS_ENDPOINT_URL_S3"):
        monkeypatch.delenv(name, raising=False)
    with moto.mock_aws():
        yield boto3.client("s3", region_name="us-east-1")


@pytest.fixture
def s3_env(s3_client, monkeypatch, tmp_path):
    """FALCO_MODEL_STORE=s3 settings that model_store_from_env turns into a moto-backed store."""
    settings = {
        "FALCO_MODEL_STORE": "s3",
        "FALCO_S3_BUCKET": "falco-models",
        "FALCO_S3_ACCESS_KEY": "testing",
        "FALCO_S3_SECRET_KEY": "testing",
        "FALCO_S3_REGION": "us-east-1",
        "FALCO_MODEL_CACHE": str(tmp_path / "model-cache"),
    }
    monkeypatch.delenv("FALCO_S3_ENDPOINT", raising=False)
    for name, value in settings.items():
        monkeypatch.setenv(name, value)
    return settings
