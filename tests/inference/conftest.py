"""Tiny stand-ins for a Hugging Face encoder and tokenizer.

They let ``Classifier`` and ``SystemOne`` run end to end with no downloaded weights.
"""

from types import SimpleNamespace

import pytest

torch = pytest.importorskip("torch")

from torch import nn  # noqa: E402

PAD, CLS, SEP = 0, 1, 2


class FakeTokenizer:
    """Word-level tokenizer with BERT-style pairs: [CLS] a [SEP] b [SEP]."""

    model_max_length = 512

    def __init__(self):
        self.vocab: dict[str, int] = {}

    def _ids(self, text: str) -> list[int]:
        return [self.vocab.setdefault(word, len(self.vocab) + 3) for word in text.split()]

    def num_special_tokens_to_add(self, pair: bool = False) -> int:
        return 3 if pair else 2

    def __call__(
        self,
        first,
        second=None,
        *,
        add_special_tokens=True,
        truncation=None,
        max_length=None,
        padding=False,
        return_tensors=None,
    ):
        firsts = [first] if isinstance(first, str) else list(first)
        if second is None:
            ids = [self._ids(text) for text in firsts]
            if add_special_tokens:
                ids = [[CLS, *seq, SEP] for seq in ids]
            return {"input_ids": ids[0] if isinstance(first, str) else ids}

        rows = []
        for a_text, b_text in zip(firsts, second, strict=True):
            a, b = self._ids(a_text), self._ids(b_text)
            if truncation == "only_first" and max_length is not None:
                a = a[: max(0, max_length - len(b) - 3)]
            rows.append([CLS, *a, SEP, *b, SEP])
        width = max(len(row) for row in rows) if padding else None
        input_ids = [row + [PAD] * ((width or len(row)) - len(row)) for row in rows]
        mask = [[int(token != PAD) for token in row] for row in input_ids]
        if return_tensors == "pt":
            return {"input_ids": torch.tensor(input_ids), "attention_mask": torch.tensor(mask)}
        return {"input_ids": input_ids, "attention_mask": mask}


class FakeEncoder(nn.Module):
    """Each position = its token embedding + the masked mean of the sequence.

    Real tokens therefore carry context, padded positions are not zero (so naive
    pooling over them would be wrong), and the output ignores padding length.
    """

    def __init__(self, hidden: int = 8, vocab: int = 512, max_positions: int = 512):
        super().__init__()
        self.config = SimpleNamespace(hidden_size=hidden, max_position_embeddings=max_positions)
        self.embed = nn.Embedding(vocab, hidden)
        self.calls = 0

    def forward(self, input_ids, attention_mask):
        self.calls += 1
        tokens = self.embed(input_ids)
        mask = attention_mask.unsqueeze(-1).float()
        context = (tokens * mask).sum(1, keepdim=True) / mask.sum(1, keepdim=True)
        return SimpleNamespace(last_hidden_state=tokens + context)


@pytest.fixture
def fake_parts():
    """Deterministic (encoder, tokenizer) pair."""
    torch.manual_seed(0)
    return FakeEncoder(), FakeTokenizer()


@pytest.fixture
def make_classifier(fake_parts):
    """Build a Classifier from fakes; keyword arguments override config and options."""
    from falco.inference.model import Classifier, SystemOne

    encoder, tokenizer = fake_parts

    def build(*, max_len=64, temperature=1.0, pooling="cls", batch_size=64, **config):
        torch.manual_seed(0)
        model = SystemOne(encoder=encoder, pooling=pooling)
        model.temperature.fill_(temperature)
        config = {"max_len": max_len, "temperature": temperature, "pooling": pooling, **config}
        return Classifier.from_parts(model, tokenizer, config, device="cpu", batch_size=batch_size)

    return build
