import pytest

from falco.storage.validation import usable_row

ROW = {
    "state": "my server is down",
    "question": "urgent",
    "type": "noul",
    "instructions": "the customer needs an answer today",
    "options": ["sí", "no"],
    "target": [0.9, 0.1],
}


def test_usable_row_accepts_a_well_formed_row():
    assert usable_row(ROW)


@pytest.mark.parametrize(
    "change",
    [
        {"state": ""},
        {"question": None},
        {"options": "sí,no"},
        {"options": ["sí"], "target": [1.0]},
        {"target": [0.9]},
        {"target": [0.6, 0.6]},
        {"target": ["a", "b"]},
    ],
)
def test_usable_row_rejects_malformed_rows(change):
    assert not usable_row({**ROW, **change})


@pytest.mark.parametrize("value", [["not", "a", "row"], "text", None])
def test_usable_row_rejects_non_dicts(value):
    assert not usable_row(value)
