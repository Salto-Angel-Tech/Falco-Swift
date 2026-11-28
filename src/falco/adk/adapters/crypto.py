"""Agent API keys encrypted at rest with Fernet.

The key comes from FALCO_SECRET_KEY (a urlsafe base64 Fernet key). Without it secrets
cannot be stored or read; agents can still use ``api_key_env`` instead. Secrets are
write-only for the API: nothing here is ever serialised into a response.
"""

import os
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken

from falco.adk.adapters.sqlite_store import OWNED_AGENT, now
from falco.adk.domain import NotFound, SecretsUnavailable
from falco.storage.db import connect, transaction
from falco.storage.projects import check_project_id

SECRET_KEY_ENV = "FALCO_SECRET_KEY"
GENERATE_HINT = (
    'generate one with: python -c "from cryptography.fernet import Fernet; '
    'print(Fernet.generate_key().decode())"'
)


class SqliteSecretStore:
    """API keys of one project's agents; another project's agent ids are invisible."""

    def __init__(self, db_path: Path | str, project_id: str, key: str | None):
        self.db_path = Path(db_path)
        self.project_id = check_project_id(project_id)
        self._key = key or None

    @classmethod
    def from_env(cls, db_path: Path | str, project_id: str) -> "SqliteSecretStore":
        return cls(db_path, project_id, os.environ.get(SECRET_KEY_ENV))

    def _fernet(self) -> Fernet:
        if not self._key:
            raise SecretsUnavailable(
                f"{SECRET_KEY_ENV} is not set, so API keys cannot be stored encrypted: "
                f"{GENERATE_HINT} (or set api_key_env on the agent instead)"
            )
        try:
            return Fernet(self._key)
        except (ValueError, TypeError) as error:
            raise SecretsUnavailable(
                f"{SECRET_KEY_ENV} is not a valid Fernet key: {GENERATE_HINT}"
            ) from error

    def set(self, agent_id: str, secret: str) -> None:
        ciphertext = self._fernet().encrypt(secret.encode("utf-8"))
        with connect(self.db_path) as conn, transaction(conn):
            owned = conn.execute(
                "SELECT 1 FROM adk_agents WHERE id = ? AND project_id = ?",
                (agent_id, self.project_id),
            ).fetchone()
            if not owned:
                raise NotFound(f"unknown agent: {agent_id}")
            conn.execute(
                "INSERT INTO adk_agent_secrets (agent_id, ciphertext, updated_at) VALUES (?, ?, ?) "
                "ON CONFLICT (agent_id) DO UPDATE SET "
                "ciphertext = excluded.ciphertext, updated_at = excluded.updated_at",
                (agent_id, ciphertext, now()),
            )

    def get(self, agent_id: str) -> str | None:
        with connect(self.db_path) as conn:
            row = conn.execute(
                f"SELECT ciphertext FROM adk_agent_secrets WHERE agent_id = ? AND {OWNED_AGENT}",
                (agent_id, self.project_id),
            ).fetchone()
        if row is None:
            return None
        try:
            return self._fernet().decrypt(row["ciphertext"]).decode("utf-8")
        except InvalidToken as error:
            raise SecretsUnavailable(
                f"the stored API key cannot be decrypted with the current {SECRET_KEY_ENV}: "
                "restore the original key or set the API key again"
            ) from error

    def delete(self, agent_id: str) -> bool:
        with connect(self.db_path) as conn, transaction(conn):
            cursor = conn.execute(
                f"DELETE FROM adk_agent_secrets WHERE agent_id = ? AND {OWNED_AGENT}",
                (agent_id, self.project_id),
            )
        return cursor.rowcount > 0

    def has(self, agent_id: str) -> bool:
        with connect(self.db_path) as conn:
            row = conn.execute(
                f"SELECT 1 FROM adk_agent_secrets WHERE agent_id = ? AND {OWNED_AGENT}",
                (agent_id, self.project_id),
            ).fetchone()
        return row is not None
