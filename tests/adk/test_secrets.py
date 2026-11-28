import pytest
from cryptography.fernet import Fernet

from falco.adk.adapters.crypto import SqliteSecretStore
from falco.adk.adapters.sqlite_store import SqliteAgentRepository
from falco.adk.domain import Agent, SecretsUnavailable
from falco.storage.db import connect


@pytest.fixture
def db(tmp_path):
    path = tmp_path / "falco.db"
    SqliteAgentRepository(path, "default").add(
        Agent(id="a1", name="billing", description="billing", provider="openai", model="m")
    )
    return path


def test_secrets_are_encrypted_at_rest(db):
    store = SqliteSecretStore(db, "default", Fernet.generate_key().decode())

    store.set("a1", "sk-secret-value")

    with connect(db) as conn:
        raw = conn.execute("SELECT ciphertext FROM adk_agent_secrets").fetchone()[0]
    assert b"sk-secret-value" not in raw
    assert store.get("a1") == "sk-secret-value"
    assert store.has("a1") is True


def test_missing_secret_is_none(db):
    store = SqliteSecretStore(db, "default", Fernet.generate_key().decode())

    assert store.get("a1") is None
    assert store.has("a1") is False
    assert store.delete("a1") is False


def test_storing_without_a_key_is_refused_with_instructions(db):
    store = SqliteSecretStore(db, "default", None)

    with pytest.raises(SecretsUnavailable, match="Fernet.generate_key"):
        store.set("a1", "sk")
    assert store.has("a1") is False


def test_an_invalid_key_is_refused(db):
    with pytest.raises(SecretsUnavailable, match="FALCO_SECRET_KEY"):
        SqliteSecretStore(db, "default", "not-a-fernet-key").set("a1", "sk")


def test_reading_with_the_wrong_key_fails_loudly(db):
    SqliteSecretStore(db, "default", Fernet.generate_key().decode()).set("a1", "sk")

    with pytest.raises(SecretsUnavailable, match="cannot be decrypted"):
        SqliteSecretStore(db, "default", Fernet.generate_key().decode()).get("a1")
    with pytest.raises(SecretsUnavailable):
        SqliteSecretStore(db, "default", None).get("a1")


def test_secrets_are_deleted_with_their_agent(db):
    store = SqliteSecretStore(db, "default", Fernet.generate_key().decode())
    store.set("a1", "sk")

    SqliteAgentRepository(db, "default").delete("a1")

    assert store.has("a1") is False


def test_key_comes_from_the_environment(db, monkeypatch):
    key = Fernet.generate_key().decode()
    monkeypatch.setenv("FALCO_SECRET_KEY", key)

    store = SqliteSecretStore.from_env(db, "default")
    store.set("a1", "sk")

    assert SqliteSecretStore(db, "default", key).get("a1") == "sk"
