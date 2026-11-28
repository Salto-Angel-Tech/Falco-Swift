"""Pooling choices for the student model.

Kept free of torch so the studio can offer them without loading the model stack.
"""

POOLINGS = ("cls", "mean")
DEFAULT_POOLING = "cls"  # what every model trained before pooling was configurable used
