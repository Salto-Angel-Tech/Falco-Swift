import json
import logging
import math
from pathlib import Path

import torch
from torch import nn
from transformers import AutoModel, AutoTokenizer

from falco.inference.pooling import DEFAULT_POOLING, POOLINGS
from falco.questions.schema import normalize_state, options_of, text_question, validate_question

logger = logging.getLogger(__name__)

DEFAULT_BATCH_SIZE = 64


def choice_device() -> str:
    if torch.cuda.is_available():
        return "cuda"
    if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def pool(hidden, attention_mask, pooling: str):
    """One vector per sequence: the first token, or the mean of the real (unpadded) tokens."""
    if pooling == "cls":
        return hidden[:, 0]
    mask = attention_mask.unsqueeze(-1).to(hidden.dtype)
    return (hidden * mask).sum(1) / mask.sum(1).clamp(min=1.0)


class SystemOne(nn.Module):
    def __init__(self, model_base: str | None = None, encoder=None, pooling: str = DEFAULT_POOLING):
        super().__init__()
        if encoder is None and model_base is None:
            raise ValueError("pass model_base or encoder to build SystemOne")
        if pooling not in POOLINGS:
            raise ValueError(f"unknown pooling {pooling!r}, expected one of {POOLINGS}")
        self.encoder = (
            encoder
            if encoder is not None
            else AutoModel.from_pretrained(model_base, dtype=torch.float32)
        )
        self.pooling = pooling
        hidden = self.encoder.config.hidden_size
        self.head = nn.Sequential(nn.Dropout(0.1), nn.Linear(hidden, 1))
        self.register_buffer("temperature", torch.ones(1))

    def forward(self, input_ids, attention_mask):
        output = self.encoder(input_ids=input_ids, attention_mask=attention_mask)
        pooled = pool(output.last_hidden_state, attention_mask, self.pooling)
        return self.head(pooled).squeeze(-1)

    def save(self, folder, tokenizer, max_len: int) -> None:
        path = Path(folder)
        path.mkdir(parents=True, exist_ok=True)
        self.encoder.save_pretrained(path / "encoder")
        tokenizer.save_pretrained(path / "encoder")
        torch.save(
            {"head": self.head.state_dict(), "temperature": self.temperature.cpu()},
            path / "head.pt",
        )
        # temperature is informational here: head.pt is the source of truth.
        config = {
            "max_len": max_len,
            "pooling": self.pooling,
            "temperature": float(self.temperature),
        }
        (path / "config.json").write_text(json.dumps(config))

    @classmethod
    def load(cls, folder):
        path = Path(folder)
        config = json.loads((path / "config.json").read_text())
        config.setdefault("pooling", DEFAULT_POOLING)
        encoder = AutoModel.from_pretrained(path / "encoder", dtype=torch.float32)
        model = cls(encoder=encoder, pooling=config["pooling"])
        checkpoint = torch.load(path / "head.pt", map_location="cpu")
        model.head.load_state_dict(checkpoint["head"])
        model.temperature.copy_(checkpoint["temperature"])
        tokenizer = AutoTokenizer.from_pretrained(path / "encoder")
        return model, tokenizer, config


def check_max_len(max_len: int, encoder, tokenizer) -> None:
    """Fail early when max_len exceeds what the encoder can embed."""
    limits = [getattr(tokenizer, "model_max_length", None)]
    limits.append(getattr(encoder.config, "max_position_embeddings", None))
    known = [limit for limit in limits if isinstance(limit, int) and limit > 0]
    if known and max_len > min(known):
        raise ValueError(f"max_len={max_len} exceeds the encoder limit of {min(known)} tokens")


def tokenizer_method(tokenizer, pairs, max_len: int) -> dict:
    states, texts = zip(*pairs, strict=True)
    enc = tokenizer(
        list(states),
        list(texts),
        truncation="only_first",
        max_length=max_len,
        padding=True,
        return_tensors="pt",
    )
    return {"input_ids": enc["input_ids"], "attention_mask": enc["attention_mask"]}


def log_probs_by_group(logits, sizes, temperature=1.0):
    return [torch.log_softmax(g / temperature, dim=-1) for g in torch.split(logits, sizes)]


def entropy_normalize(probs: list[float]) -> float:
    if len(probs) < 2:
        return 0.0
    h = -sum(p * math.log(p) for p in probs if p > 0)  # a confident softmax can underflow to 0.0
    return h / math.log(len(probs))


def ordinal_spread(probs: list[float]) -> float:
    """Dispersion over ordered levels on a 0..1 scale: 0 = one level, 1 = split between ends.

    Unlike entropy it knows the order, so "low or high" scores higher than "around mid".
    """
    if len(probs) < 2:
        return 0.0
    positions = [i / (len(probs) - 1) for i in range(len(probs))]
    mean = sum(p * x for p, x in zip(probs, positions, strict=True))
    variance = sum(p * (x - mean) ** 2 for p, x in zip(probs, positions, strict=True))
    return min(1.0, 2 * math.sqrt(variance))  # the largest standard deviation is 0.5


def _answer(question: dict, options: list[str], p: list[float]) -> dict:
    """Shape one question's probabilities into its typed answer."""
    confidence = round(1 - entropy_normalize(p), 4)
    distribution = {o: round(pi, 4) for o, pi in zip(options, p, strict=True)}
    if question["type"] == "noul":
        return {
            "type": "noul",
            "noul": distribution[options[0]],
            "distribution": distribution,
            "confidence": confidence,
        }
    if question["type"] == "choice":
        best = max(range(len(p)), key=p.__getitem__)
        return {
            "type": "choice",
            "choice": options[best],
            "probability": distribution,
            "confidence": confidence,
        }
    score = sum(i * pi for i, pi in enumerate(p)) / (len(p) - 1)
    return {
        "type": "score",
        "score": round(score, 4),
        "distribution": distribution,
        "confidence": confidence,
        "spread": round(ordinal_spread(p), 4),
    }


class Classifier:
    def __init__(
        self, folder: str, device: str | None = None, batch_size: int = DEFAULT_BATCH_SIZE
    ):
        model, tokenizer, config = SystemOne.load(folder)
        self._setup(model, tokenizer, config, device, batch_size)

    @classmethod
    def from_parts(cls, model, tokenizer, config: dict, device=None, batch_size=DEFAULT_BATCH_SIZE):
        """Build from an already loaded model, e.g. in tests or right after training."""
        classifier = cls.__new__(cls)
        classifier._setup(model, tokenizer, config, device, batch_size)
        return classifier

    def _setup(self, model, tokenizer, config, device, batch_size) -> None:
        if batch_size < 1:
            raise ValueError(f"batch_size must be at least 1, got {batch_size}")
        check_max_len(config["max_len"], model.encoder, tokenizer)
        self.device = device or choice_device()
        self.model, self.tokenizer, self.config = model, tokenizer, config
        self.model.to(self.device).eval()
        self.max_len = config["max_len"]
        self.batch_size = batch_size

    def _check_lengths(self, state: str, names: list[str], texts: list[str]) -> None:
        """Reject questions that leave no room for the state; warn when the state is cut."""
        specials = self.tokenizer.num_special_tokens_to_add(pair=True)
        state_len = len(self.tokenizer(state, add_special_tokens=False)["input_ids"])
        text_ids = self.tokenizer(texts, add_special_tokens=False)["input_ids"]
        lost = 0
        for name, ids in zip(names, text_ids, strict=True):
            room = self.max_len - specials - len(ids)
            if room < 1:
                raise ValueError(
                    f"{name}: question is too long for max_len={self.max_len} "
                    f"({len(ids)} tokens leave no room for the state)"
                )
            lost = max(lost, state_len - room)
        if lost > 0:
            logger.warning(
                "state truncated: up to %d of its %d tokens were cut to fit max_len=%d",
                lost,
                state_len,
                self.max_len,
            )

    def _logits(self, pairs) -> torch.Tensor:
        """Score the pairs in chunks of batch_size so big requests cannot exhaust memory."""
        chunks = []
        for start in range(0, len(pairs), self.batch_size):
            enc = tokenizer_method(
                self.tokenizer, pairs[start : start + self.batch_size], self.max_len
            )
            chunks.append(self.model(**{k: v.to(self.device) for k, v in enc.items()}).float())
        return torch.cat(chunks)

    @torch.no_grad()
    def prediction(self, state, questions: dict) -> dict:
        if not questions:
            return {}
        state = normalize_state(state)
        names, options, sizes, owners, texts = [], [], [], [], []
        for name, question in questions.items():
            validate_question(name, question)
            question_options = options_of(question)
            names.append(name)
            options.append(question_options)
            sizes.append(len(question_options))
            for option in question_options:
                owners.append(name)
                texts.append(text_question(question["type"], question["instructions"], option))
        self._check_lengths(state, owners, texts)

        logits = self._logits([(state, text) for text in texts])
        temperature = float(self.model.temperature)
        groups = log_probs_by_group(logits, sizes, temperature=temperature)
        return {
            name: _answer(questions[name], question_options, log_probs.exp().cpu().tolist())
            for name, question_options, log_probs in zip(names, options, groups, strict=True)
        }
