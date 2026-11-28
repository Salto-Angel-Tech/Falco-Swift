"""Row checks shared by the trainer, the studio and the importers (torch-free)."""

TARGET_TOLERANCE = 1e-2


def usable_row(row) -> bool:
    """A labelled row train.py can learn from: all fields set and a target summing to 1."""
    if not isinstance(row, dict):
        return False
    if not all(row.get(k) for k in ("state", "question", "type", "instructions")):
        return False
    options, target = row.get("options"), row.get("target")
    if not isinstance(options, list) or not isinstance(target, list):
        return False
    if len(options) < 2 or len(target) != len(options):
        return False
    try:
        return abs(sum(target) - 1.0) <= TARGET_TOLERANCE
    except TypeError:
        return False
