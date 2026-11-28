import math

import pytest

torch = pytest.importorskip("torch")

from falco.storage import repository as repo  # noqa: E402
from falco.storage.db import connect  # noqa: E402
from falco.training.train import (  # noqa: E402
    build_student,
    fit_temperature,
    load_and_split,
    metrics,
)

ROW = {
    "state": "my server is down",
    "question": "urgent",
    "type": "noul",
    "instructions": "the customer needs an answer today",
    "options": ["sí", "no"],
    "target": [0.9, 0.1],
}


@pytest.fixture
def conn(tmp_path):
    with connect(tmp_path / "falco.db") as conn:
        yield conn


def write_rows(conn, n_states, questions=("urgent", "refund"), dataset="default"):
    rows = [
        {**ROW, "state": f"state {i}", "question": q} for i in range(n_states) for q in questions
    ]
    repo.add_samples(conn, "default", dataset, rows)


def test_load_and_split_never_leaks_a_state_between_train_and_val(conn):
    write_rows(conn, n_states=10)
    write_rows(conn, n_states=3, dataset="other")

    train, val = load_and_split(conn, "default", "default", val_frac=0.3, seed=0)

    train_states = {row["state"] for row in train}
    val_states = {row["state"] for row in val}
    assert train_states.isdisjoint(val_states)
    assert len(val_states) == 3
    assert len(train) + len(val) == 20  # the other dataset is not read


def test_load_and_split_is_reproducible_with_the_same_seed(conn):
    write_rows(conn, n_states=10)

    assert load_and_split(conn, "default", "default", 0.3, seed=7) == load_and_split(
        conn, "default", "default", 0.3, seed=7
    )


def test_load_and_split_needs_two_distinct_states(conn):
    write_rows(conn, n_states=1)

    with pytest.raises(SystemExit):
        load_and_split(conn, "default", "default", val_frac=0.1, seed=0)


def test_load_and_split_of_an_empty_dataset_points_to_falco_tag(conn):
    with pytest.raises(SystemExit, match="falco tag"):
        load_and_split(conn, "default", "missing", val_frac=0.1, seed=0)


def test_metrics_match_a_hand_computed_case():
    # Both groups predict 0.75 for their top option; the teacher agrees with the first only.
    groups = [torch.tensor([math.log(3), 0.0]), torch.tensor([0.0, math.log(3)])]
    targets = [torch.tensor([1.0, 0.0]), torch.tensor([1.0, 0.0])]

    result = metrics(groups, targets)

    expected_loss = (-math.log(0.75) - math.log(0.25)) / 2
    assert result["loss"] == pytest.approx(expected_loss, abs=1e-4)
    assert result["accuracy"] == 0.5
    assert result["ece"] == pytest.approx(0.25, abs=1e-4)  # one bin: |0.5 - 0.75|
    assert result["n"] == 2


def test_metrics_on_an_empty_set():
    assert metrics([], []) == {"loss": None, "accuracy": None, "ece": None, "n": 0}


def test_fit_temperature_keeps_calibrated_logits_unchanged():
    groups = [torch.tensor([2.0, 0.0, -1.0]), torch.tensor([0.5, 1.5])]
    targets = [torch.softmax(g, dim=-1) for g in groups]

    assert fit_temperature(groups, targets) == pytest.approx(1.0, abs=0.05)


def test_fit_temperature_softens_overconfident_logits():
    groups = [torch.tensor([10.0, 0.0]), torch.tensor([0.0, 10.0])]
    targets = [torch.tensor([0.7, 0.3]), torch.tensor([0.3, 0.7])]

    assert fit_temperature(groups, targets) > 1.0


def test_fit_temperature_without_data_is_identity():
    assert fit_temperature([], []) == 1.0


# ---------- student construction ----------


class TinyEncoder(torch.nn.Module):
    def __init__(self, max_positions=512):
        super().__init__()
        self.config = type(
            "Config", (), {"hidden_size": 4, "max_position_embeddings": max_positions}
        )


class TinyTokenizer:
    model_max_length = 512


@pytest.fixture
def tiny_encoder(monkeypatch):
    import falco.inference.model as model_module

    encoder = TinyEncoder()
    monkeypatch.setattr(model_module.AutoModel, "from_pretrained", lambda *a, **k: encoder)
    return encoder


def test_build_student_uses_the_requested_pooling(tiny_encoder):
    model = build_student("base", "mean", TinyTokenizer(), max_len=384)

    assert model.pooling == "mean"
    assert model.encoder is tiny_encoder


def test_build_student_rejects_a_max_len_the_encoder_cannot_embed(tiny_encoder):
    with pytest.raises(ValueError, match="max_len"):
        build_student("base", "cls", TinyTokenizer(), max_len=1024)


# ---------- model registry ----------


def test_default_output_lives_under_the_project(tmp_path):
    from falco.training.train import default_output

    assert default_output("acme", root=tmp_path) == tmp_path / "models" / "acme" / "model_s1"


def test_a_trained_model_is_registered_and_becomes_active_when_none_is(tmp_path):
    from falco.storage.projects import active_model, list_models
    from falco.training.train import register_trained_model

    db = tmp_path / "falco.db"
    register_trained_model(db, "default", tmp_path / "models" / "default" / "m1", base="bert")
    register_trained_model(db, "default", tmp_path / "models" / "default" / "m2", base="bert")

    with connect(db) as conn:
        assert [m["name"] for m in list_models(conn, "default")] == ["m1", "m2"]
        assert active_model(conn, "default")["name"] == "m1"  # a new model never replaces it


def test_write_metrics_saves_the_final_validation_metrics(tmp_path):
    import json

    from falco.training.train import write_metrics

    folder = tmp_path / "models" / "default" / "m1"
    folder.mkdir(parents=True)

    write_metrics(
        folder, {"loss": 0.41, "accuracy": 0.9, "ece": 0.03, "n": 12}, epochs=3, dataset="support"
    )

    saved = json.loads((folder / "metrics.json").read_text(encoding="utf-8"))
    assert saved == {"accuracy": 0.9, "ece": 0.03, "loss": 0.41, "epochs": 3, "dataset": "support"}


# ---------- publishing to the model store ----------


def test_a_local_model_is_published_in_place_and_registered_with_its_meta(tmp_path, fake_model):
    from falco.storage.model_store import LocalModelStore
    from falco.storage.projects import get_model
    from falco.training.train import publish_trained_model

    db = tmp_path / "falco.db"
    folder = fake_model(tmp_path / "models" / "default" / "m1")

    ref = publish_trained_model(db, "default", folder, "bert", LocalModelStore(tmp_path))

    with connect(db) as conn:
        row = get_model(conn, "default", "m1")
    assert ref.store == "local"
    assert (row["store"], row["path"], row["active"]) == ("local", folder.as_posix(), True)
    assert row["meta"]["complete"] is True
    assert row["meta"]["metrics"]["dataset"] == "support"
    assert folder.is_dir()


@pytest.mark.parametrize("keep_local", [False, True])
def test_an_s3_model_is_uploaded_registered_and_its_local_folder_dropped(
    tmp_path, fake_model, s3_client, keep_local
):
    from falco.storage.model_store import S3ModelStore
    from falco.storage.projects import get_model
    from falco.training.train import publish_trained_model

    db = tmp_path / "falco.db"
    folder = fake_model(tmp_path / ".falco_tmp" / "m1")
    store = S3ModelStore(s3_client, "falco-models", tmp_path / "cache")

    ref = publish_trained_model(db, "default", folder, "bert", store, keep_local=keep_local)

    with connect(db) as conn:
        row = get_model(conn, "default", "m1")
    assert (row["store"], row["uri"], row["version"]) == ("s3", ref.uri, ref.version)
    assert row["path"] == ref.uri
    assert row["base"] == "bert"
    assert row["meta"]["config"]["base"] == "bert"
    assert folder.is_dir() is keep_local


def test_train_writes_s3_models_to_a_scratch_folder(monkeypatch, tmp_path):
    from falco.training.train import training_folder

    assert training_folder("acme", None, "local", root=tmp_path) == (
        tmp_path / "models" / "acme" / "model_s1"
    )
    assert training_folder("acme", None, "s3", root=tmp_path) == (
        tmp_path / ".falco_tmp" / "acme" / "model_s1"
    )
    assert training_folder("acme", "out/m9", "s3", root=tmp_path) == tmp_path / "out" / "m9"
