"""API token format, hashing and parsing: the raw secret is never stored."""

import hashlib
import re

import pytest

from falco.gateway.domain import (
    TOKEN_PATTERN,
    ApiToken,
    generate_token,
    hash_token,
    token_prefix,
)


def test_a_generated_token_has_the_documented_format():
    raw, prefix, digest = generate_token()

    assert re.fullmatch(r"flk_[0-9a-f]{8}_[A-Za-z0-9_-]{43}", raw)
    assert TOKEN_PATTERN.fullmatch(raw)
    assert raw.startswith(f"flk_{prefix}_")
    assert digest == hashlib.sha256(raw.encode()).hexdigest()


def test_every_token_is_different():
    tokens = {generate_token()[0] for _ in range(50)}

    assert len(tokens) == 50


def test_the_hash_is_sha256_hex_and_does_not_contain_the_secret():
    raw, _, digest = generate_token()

    assert hash_token(raw) == digest
    assert len(digest) == 64
    assert raw.split("_", 2)[2] not in digest


@pytest.mark.parametrize(
    "raw",
    ["", "flk_", "flk_1234567_abc", "abc_12345678_" + "a" * 43, "flk_12345678_" + "a" * 42, None],
)
def test_malformed_tokens_have_no_prefix(raw):
    assert token_prefix(raw) is None


def test_the_prefix_of_a_well_formed_token():
    raw, prefix, _ = generate_token()

    assert token_prefix(raw) == prefix


def _token(**overrides) -> ApiToken:
    fields = {
        "id": "t1",
        "project_id": "acme",
        "name": "ci",
        "prefix": "abcd1234",
        "hash": "x" * 64,
        "scopes": ["*"],
        "created_at": "2026-01-01T00:00:00.000000Z",
    }
    fields.update(overrides)
    return ApiToken(**fields)


def test_a_wildcard_token_may_call_any_endpoint():
    assert _token().allows("anything")


def test_a_scoped_token_may_only_call_its_endpoints():
    token = _token(scopes=["e1"])

    assert token.allows("e1")
    assert not token.allows("e2")


def test_expiry_and_revocation_make_a_token_inactive():
    now = "2026-01-02T00:00:00.000000Z"

    assert _token().active_at(now)
    assert not _token(revoked_at="2026-01-01T10:00:00.000000Z").active_at(now)
    assert not _token(expires_at="2026-01-01T23:59:59.000000Z").active_at(now)
    assert _token(expires_at="2026-01-03T00:00:00.000000Z").active_at(now)


def test_the_public_view_of_a_token_never_has_its_hash():
    out = _token().public()

    assert "hash" not in out
    assert out["prefix"] == "abcd1234"
