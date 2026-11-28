import json
import re
import sys
from pathlib import Path

import pytest

from falco.studio.jobs import (
    CLI_ONLY_FLAGS,
    FLAGS,
    MANAGED_FLAGS,
    JobConflict,
    JobManager,
    build_args,
)

SRC = Path(__file__).resolve().parents[2] / "src" / "falco"
SOURCES = {"tag": SRC / "labelling" / "tag.py", "train": SRC / "training" / "train.py"}
FAKE = Path(__file__).resolve().parent.parent / "fixtures" / "fake_job.py"


@pytest.fixture
def manager(tmp_path):
    root = tmp_path / "root"
    root.mkdir()
    jobs = JobManager(root, tmp_path / "state", scripts={"tag": FAKE, "train": FAKE})
    yield jobs
    jobs.shutdown()


# ---------- argv building ----------


def test_build_args_maps_param_keys_to_flags(tmp_path):
    args = build_args(
        "train",
        {"dataset": "default", "max_len": 256, "lr": 3e-5, "epochs": "2", "base": None},
        tmp_path,
    )

    assert args == ["--dataset=default", "--max-len=256", "--lr=3e-05", "--epochs=2"]


def test_build_args_for_tag_validates_choices(tmp_path):
    args = build_args(
        "tag",
        {"questions": "default", "provider": "openai", "effort": "low", "base_url": ""},
        tmp_path,
    )

    assert args == ["--questions=default", "--provider=openai", "--effort=low"]
    with pytest.raises(ValueError, match="provider"):
        build_args("tag", {"questions": "default", "provider": "acme"}, tmp_path)


@pytest.mark.parametrize(
    ("kind", "key"),
    [
        ("tag", "questions"),
        ("tag", "states"),
        ("tag", "dataset"),
        ("tag", "generated_pool"),
        ("train", "dataset"),
    ],
)
@pytest.mark.parametrize("value", ["../x", "data.jsonl", "a b", "a/b"])
def test_build_args_accepts_only_safe_dataset_names(tmp_path, kind, key, value):
    with pytest.raises(ValueError, match="names"):
        build_args(kind, {key: value}, tmp_path)


@pytest.mark.parametrize(
    "params",
    [
        {"dataset": "default", "shell": "rm -rf /"},
        {"epochs": "two"},
        {"epochs": True},
        {"lr": "fast"},
        {"base": "line\nbreak"},
        {"base": "nul\x00byte"},
    ],
)
def test_build_args_rejects_unknown_keys_and_bad_values(tmp_path, params):
    with pytest.raises(ValueError):
        build_args("train", params, tmp_path)


@pytest.mark.parametrize("path", ["../outside", "..\\outside", "/etc/passwd"])
def test_build_args_rejects_paths_outside_the_root(tmp_path, path):
    with pytest.raises(ValueError, match="outside"):
        build_args("train", {"output": path}, tmp_path)


def test_build_args_rejects_unknown_kinds(tmp_path):
    with pytest.raises(ValueError, match="kind"):
        build_args("serve", {}, tmp_path)


@pytest.mark.parametrize("kind", ["tag", "train"])
def test_whitelist_mirrors_the_real_argparse_flags(kind):
    source = SOURCES[kind].read_text(encoding="utf-8")
    declared = set(re.findall(r'add_argument\(\s*"(--[a-z-]+)"', source))
    if "add_project_flag(ap)" in source:
        declared.add("--project")

    # --db and --project are set by the studio itself (FALCO_DB, FALCO_PROJECT).
    expected = declared - set(MANAGED_FLAGS) - set(CLI_ONLY_FLAGS)
    assert {spec.flag for spec in FLAGS[kind].values()} == expected
    assert set(MANAGED_FLAGS) <= declared


# ---------- lifecycle ----------


def test_job_runs_to_success_and_parses_events(manager):
    job = manager.start("train", {"dataset": "default", "epochs": 1})
    assert job["status"] in {"queued", "running"}
    assert job["argv"][0] == sys.executable
    assert job["argv"][1:3] == ["-u", str(FAKE)]

    manager.wait_finished(job["id"], timeout=30)
    done = manager.get(job["id"], include_lines=True)

    assert done["status"] == "succeeded"
    assert done["returncode"] == 0
    assert done["started_at"] and done["ended_at"]
    assert done["lines"][0] == "argv --dataset=default --epochs=1 --output=models/default/model_s1"
    types = [event["type"] for event in done["events"]]
    assert types == ["device", "step", "epoch", "saved", "calibration", "final"]
    calibration = done["events"][4]
    assert calibration["temperature"] == 1.25
    assert calibration["after"]["ece"] == 0.02
    assert all("line" in event for event in done["events"])


def test_job_with_nonzero_exit_fails(manager):
    job = manager.start("train", {"base": "fail"})
    manager.wait_finished(job["id"], timeout=30)

    done = manager.get(job["id"])
    assert done["status"] == "failed"
    assert done["returncode"] == 3
    assert done["events"] == []


def test_only_one_job_per_kind_runs_at_a_time(manager):
    first = manager.start("train", {"base": "sleep"})
    try:
        with pytest.raises(JobConflict):
            manager.start("train", {})
    finally:
        manager.cancel(first["id"])
        manager.wait_finished(first["id"], timeout=30)


def test_cancel_stops_a_sleeping_job(manager):
    job = manager.start("train", {"base": "sleep"})
    assert manager.wait(job["id"], 0, timeout=30)  # it printed its first line

    manager.cancel(job["id"])
    manager.wait_finished(job["id"], timeout=30)

    assert manager.get(job["id"])["status"] == "cancelled"


def test_read_returns_lines_and_events_from_an_offset(manager):
    job = manager.start("train", {})
    manager.wait_finished(job["id"], timeout=30)

    chunk = manager.read(job["id"], 3)

    assert chunk["finished"] is True
    assert chunk["status"] == "succeeded"
    assert chunk["lines"][0].startswith("Epoch 1:")
    assert [event["type"] for event in chunk["events"]] == [
        "epoch",
        "saved",
        "calibration",
        "final",
    ]


def test_unknown_job_ids_raise_key_error(manager):
    with pytest.raises(KeyError):
        manager.get("nope")
    with pytest.raises(KeyError):
        manager.cancel("nope")


def test_list_returns_newest_first_without_lines(manager):
    first = manager.start("train", {})
    manager.wait_finished(first["id"], timeout=30)
    second = manager.start("tag", {"questions": "default"})
    manager.wait_finished(second["id"], timeout=30)

    listed = manager.list()

    assert [job["id"] for job in listed] == [second["id"], first["id"]]
    assert "lines" not in listed[0]
    assert listed[0]["line_count"] > 0


def test_jobs_share_the_studio_database_through_falco_db(tmp_path):
    root = tmp_path / "root"
    root.mkdir()
    db = tmp_path / "studio.db"
    jobs = JobManager(root, tmp_path / "state", scripts={"tag": FAKE}, db_path=db)

    job = jobs.start("tag", {"domain": "env"})
    jobs.wait_finished(job["id"], timeout=30)

    assert f"FALCO_DB={db}" in jobs.get(job["id"], include_lines=True)["lines"]


# ---------- persistence ----------


def test_jobs_persist_and_reload_from_disk(tmp_path, manager):
    job = manager.start("train", {"dataset": "default"})
    manager.wait_finished(job["id"], timeout=30)
    state = tmp_path / "state" / "jobs"

    assert (state / f"{job['id']}.log").read_text(encoding="utf-8").startswith("argv ")
    meta = json.loads((state / f"{job['id']}.json").read_text(encoding="utf-8"))
    assert meta["status"] == "succeeded"

    reloaded = JobManager(tmp_path / "root", tmp_path / "state")
    again = reloaded.get(job["id"], include_lines=True)
    assert again["status"] == "succeeded"
    assert again["lines"] == manager.get(job["id"], include_lines=True)["lines"]
    assert len(again["events"]) == 6


def test_jobs_left_running_on_disk_reload_as_interrupted(tmp_path):
    jobs_dir = tmp_path / "state" / "jobs"
    jobs_dir.mkdir(parents=True)
    meta = {
        "id": "train-old",
        "kind": "train",
        "params": {},
        "argv": [],
        "status": "running",
        "returncode": None,
        "started_at": "2026-01-01T00:00:00+00:00",
        "ended_at": None,
        "events": [],
    }
    (jobs_dir / "train-old.json").write_text(json.dumps(meta), encoding="utf-8")

    reloaded = JobManager(tmp_path, tmp_path / "state")

    job = reloaded.get("train-old")
    assert job["status"] == "failed"
    assert job["interrupted"] is True
    on_disk = json.loads((jobs_dir / "train-old.json").read_text(encoding="utf-8"))
    assert on_disk["status"] == "failed"


def test_init_does_not_create_the_state_dir(tmp_path):
    JobManager(tmp_path, tmp_path / "state")

    assert not (tmp_path / "state").exists()


# ---------- projects ----------


def test_a_job_runs_in_its_project(tmp_path):
    root = tmp_path / "root"
    root.mkdir()
    jobs = JobManager(root, tmp_path / "state", scripts={"tag": FAKE}, db_path=tmp_path / "x.db")

    job = jobs.start("tag", {"domain": "env"}, project="acme")
    jobs.wait_finished(job["id"], timeout=30)

    assert job["project"] == "acme"
    assert "FALCO_PROJECT=acme" in jobs.get(job["id"], include_lines=True)["lines"]


def test_jobs_default_to_the_default_project(manager):
    job = manager.start("train", {})
    manager.wait_finished(job["id"], timeout=30)

    assert job["project"] == "default"


def test_list_filters_by_project(manager):
    a = manager.start("train", {}, project="acme")
    b = manager.start("tag", {}, project="beta")
    for job in (a, b):
        manager.wait_finished(job["id"], timeout=30)

    assert [j["id"] for j in manager.list(project="acme")] == [a["id"]]
    assert {j["id"] for j in manager.list()} == {a["id"], b["id"]}


def test_the_same_kind_can_run_in_two_projects_at_once(manager):
    manager.start("train", {"base": "sleep"}, project="acme")

    other = manager.start("train", {"base": "sleep"}, project="beta")
    assert other["status"] == "running"
    with pytest.raises(JobConflict):
        manager.start("train", {}, project="acme")


@pytest.mark.parametrize(
    ("output", "expected"),
    [
        (None, "models/acme/model_s1"),
        ("model_x", "models/acme/model_x"),
        ("models/acme/v2", "models/acme/v2"),
    ],
)
def test_train_output_lives_under_the_projects_models_folder(manager, output, expected):
    params = {} if output is None else {"output": output}

    job = manager.start("train", params, project="acme")

    assert f"--output={expected}" in job["argv"]


@pytest.mark.parametrize("output", ["models/beta/stolen", "elsewhere/m", "../m", "models/acme"])
def test_train_output_cannot_leave_the_projects_models_folder(manager, output):
    with pytest.raises(ValueError, match="models/acme/"):
        manager.start("train", {"output": output}, project="acme")


def test_history_without_a_project_belongs_to_default(tmp_path):
    jobs_dir = tmp_path / "state" / "jobs"
    jobs_dir.mkdir(parents=True)
    meta = {"id": "train-old", "kind": "train", "status": "succeeded"}
    (jobs_dir / "train-old.json").write_text(json.dumps(meta), encoding="utf-8")

    jobs = JobManager(tmp_path, tmp_path / "state")

    assert jobs.get("train-old")["project"] == "default"
