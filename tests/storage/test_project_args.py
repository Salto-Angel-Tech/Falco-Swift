import argparse

import pytest

from falco.storage.db import connect
from falco.storage.project_args import add_project_flag, parse_with_project
from falco.storage.projects import create_project


def parser():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db")
    add_project_flag(ap)
    ap.add_argument("--provider", default="anthropic")
    ap.add_argument("--max-len", type=int, default=384)
    return ap


@pytest.fixture
def db(tmp_path, monkeypatch):
    monkeypatch.delenv("FALCO_PROJECT", raising=False)
    path = tmp_path / "falco.db"
    with connect(path) as conn:
        create_project(conn, "acme", settings={"provider": "groq", "max_len": 256, "unknown": 1})
    return str(path)


def test_defaults_come_from_the_project_settings(db):
    args = parse_with_project(parser(), ["--db", db, "--project", "acme"])

    assert (args.project, args.provider, args.max_len) == ("acme", "groq", 256)


def test_explicit_flags_beat_project_settings(db):
    args = parse_with_project(parser(), ["--db", db, "--project", "acme", "--provider", "openai"])

    assert args.provider == "openai"


def test_settings_that_are_not_flags_are_ignored(db):
    args = parse_with_project(parser(), ["--db", db, "--project", "acme"])

    assert not hasattr(args, "unknown")


def test_the_environment_picks_the_project(db, monkeypatch):
    monkeypatch.setenv("FALCO_PROJECT", "acme")

    assert parse_with_project(parser(), ["--db", db]).project == "acme"


def test_without_a_project_the_default_one_and_code_defaults_apply(db):
    args = parse_with_project(parser(), ["--db", db])

    assert (args.project, args.provider, args.max_len) == ("default", "anthropic", 384)


def test_an_unknown_project_exits_with_a_hint(db):
    with pytest.raises(SystemExit, match="falco project new"):
        parse_with_project(parser(), ["--db", db, "--project", "ghost"])
