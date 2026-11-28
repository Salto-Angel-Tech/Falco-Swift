import logging

import pytest

torch = pytest.importorskip("torch")

from falco.inference.model import SystemOne  # noqa: E402

NOUL = {"type": "noul", "instructions": "the customer is angry"}
CHOICE = {"type": "choice", "instructions": "which team", "options": ["billing", "tech", "sales"]}
SCORE = {"type": "score", "instructions": "urgency", "levels": ["low", "mid", "high"]}
QUESTIONS = {"angry": NOUL, "team": CHOICE, "urgency": SCORE}
STATE = "my server is down and nobody answers"


# ---------- characterization: the response contract ----------


def test_prediction_without_questions_is_empty(make_classifier):
    assert make_classifier().prediction(STATE, {}) == {}


def test_noul_returns_the_probability_of_yes_plus_distribution_and_confidence(make_classifier):
    answer = make_classifier().prediction(STATE, {"angry": NOUL})["angry"]

    assert answer["type"] == "noul"
    assert 0.0 <= answer["noul"] <= 1.0
    assert set(answer["distribution"]) == {"sí", "no"}
    assert answer["distribution"]["sí"] == answer["noul"]
    assert 0.0 <= answer["confidence"] <= 1.0


def test_choice_picks_the_most_probable_option(make_classifier):
    answer = make_classifier().prediction(STATE, {"team": CHOICE})["team"]

    assert answer["type"] == "choice"
    assert list(answer["probability"]) == CHOICE["options"]
    assert answer["choice"] == max(answer["probability"], key=answer["probability"].get)
    assert sum(answer["probability"].values()) == pytest.approx(1.0, abs=1e-3)
    assert 0.0 <= answer["confidence"] <= 1.0


def test_score_is_the_expected_level_on_a_zero_to_one_scale(make_classifier):
    answer = make_classifier().prediction(STATE, {"urgency": SCORE})["urgency"]

    p = list(answer["distribution"].values())
    assert answer["type"] == "score"
    assert answer["score"] == pytest.approx((0 * p[0] + 1 * p[1] + 2 * p[2]) / 2, abs=1e-3)
    assert 0.0 <= answer["spread"] <= 1.0


def test_prediction_answers_every_question(make_classifier):
    assert set(make_classifier().prediction(STATE, QUESTIONS)) == set(QUESTIONS)


def test_prediction_rejects_an_invalid_question(make_classifier):
    with pytest.raises(ValueError):
        make_classifier().prediction(STATE, {"bad": {"type": "noul"}})


# ---------- #2: input length ----------


def test_a_question_that_cannot_fit_max_len_is_rejected(make_classifier):
    long = {"type": "noul", "instructions": " ".join(["word"] * 50)}

    with pytest.raises(ValueError, match="long"):
        make_classifier(max_len=20).prediction(STATE, {"long": long})


def test_a_truncated_state_logs_a_warning(make_classifier, caplog):
    state = " ".join(f"w{i}" for i in range(100))

    with caplog.at_level(logging.WARNING, logger="falco.inference.model"):
        make_classifier(max_len=32).prediction(state, {"angry": NOUL})

    assert "truncated" in caplog.text


def test_a_state_that_fits_logs_nothing(make_classifier, caplog):
    with caplog.at_level(logging.WARNING, logger="falco.inference.model"):
        make_classifier(max_len=64).prediction(STATE, {"angry": NOUL})

    assert caplog.text == ""


# ---------- #3: chunked inference ----------


def test_chunking_does_not_change_the_answers(make_classifier):
    whole = make_classifier(batch_size=1000).prediction(STATE, QUESTIONS)
    chunked = make_classifier(batch_size=1).prediction(STATE, QUESTIONS)

    assert chunked == whole


def test_pairs_are_sent_to_the_encoder_in_chunks(make_classifier, fake_parts):
    encoder, _ = fake_parts
    pairs = 2 + 3 + 3  # options of noul + choice + score

    make_classifier(batch_size=3).prediction(STATE, QUESTIONS)

    assert encoder.calls == -(-pairs // 3)


def test_batch_size_must_be_positive(make_classifier):
    with pytest.raises(ValueError, match="batch_size"):
        make_classifier(batch_size=0)


# ---------- #4: one source of truth for the temperature ----------


def test_prediction_uses_the_model_temperature_not_the_config_copy(make_classifier):
    reference = make_classifier(temperature=1.0).prediction(STATE, {"team": CHOICE})

    tampered = make_classifier(temperature=1.0)
    tampered.config["temperature"] = 50.0

    assert tampered.prediction(STATE, {"team": CHOICE}) == reference


# ---------- #6: max_len must fit the encoder ----------


def test_max_len_beyond_the_encoder_positions_is_rejected(make_classifier):
    with pytest.raises(ValueError, match="max_len"):
        make_classifier(max_len=1024)


# ---------- #10 and #5: SystemOne construction and pooling ----------


def test_system_one_needs_a_base_or_an_encoder():
    with pytest.raises(ValueError, match="model_base or encoder"):
        SystemOne()


def test_system_one_rejects_an_unknown_pooling(fake_parts):
    encoder, _ = fake_parts

    with pytest.raises(ValueError, match="pooling"):
        SystemOne(encoder=encoder, pooling="max")


@pytest.mark.parametrize("pooling", ["cls", "mean"])
def test_pooling_ignores_padding(fake_parts, pooling):
    encoder, tokenizer = fake_parts
    model = SystemOne(encoder=encoder, pooling=pooling).eval()
    short = tokenizer(["hello there"], ["q : x"], padding=True, return_tensors="pt")
    padded = tokenizer(
        ["hello there", "a much longer state with many words"],
        ["q : x", "q : x"],
        padding=True,
        return_tensors="pt",
    )

    with torch.no_grad():
        alone = model(**short)[0]
        batched = model(**padded)[0]

    assert batched.item() == pytest.approx(alone.item(), abs=1e-5)


def test_mean_and_cls_pooling_give_different_logits(fake_parts):
    encoder, tokenizer = fake_parts
    enc = tokenizer(["hello there friend"], ["q : x"], padding=True, return_tensors="pt")
    torch.manual_seed(0)
    cls = SystemOne(encoder=encoder, pooling="cls").eval()
    torch.manual_seed(0)
    mean = SystemOne(encoder=encoder, pooling="mean").eval()

    with torch.no_grad():
        assert cls(**enc).item() != pytest.approx(mean(**enc).item())


# ---------- save / load round trip ----------


def test_save_and_load_keep_pooling_and_temperature(tmp_path, fake_parts, monkeypatch):
    import falco.inference.model as model_module

    encoder, tokenizer = fake_parts
    encoder.save_pretrained = lambda path: path.mkdir(parents=True, exist_ok=True)
    tokenizer.save_pretrained = lambda path: None
    model = SystemOne(encoder=encoder, pooling="mean")
    model.temperature.fill_(2.5)

    model.save(tmp_path, tokenizer, max_len=64)
    monkeypatch.setattr(model_module.AutoModel, "from_pretrained", lambda *a, **k: encoder)
    monkeypatch.setattr(model_module.AutoTokenizer, "from_pretrained", lambda *a, **k: tokenizer)
    loaded, _, config = SystemOne.load(tmp_path)

    assert loaded.pooling == "mean"
    assert float(loaded.temperature) == pytest.approx(2.5)
    assert config["pooling"] == "mean"


def test_checkpoints_without_pooling_load_as_cls(tmp_path, fake_parts, monkeypatch):
    import json

    import falco.inference.model as model_module

    encoder, tokenizer = fake_parts
    encoder.save_pretrained = lambda path: path.mkdir(parents=True, exist_ok=True)
    tokenizer.save_pretrained = lambda path: None
    SystemOne(encoder=encoder).save(tmp_path, tokenizer, max_len=64)
    config_path = tmp_path / "config.json"
    legacy = json.loads(config_path.read_text())
    legacy.pop("pooling")
    config_path.write_text(json.dumps(legacy))
    monkeypatch.setattr(model_module.AutoModel, "from_pretrained", lambda *a, **k: encoder)
    monkeypatch.setattr(model_module.AutoTokenizer, "from_pretrained", lambda *a, **k: tokenizer)

    loaded, _, _ = SystemOne.load(tmp_path)

    assert loaded.pooling == "cls"
