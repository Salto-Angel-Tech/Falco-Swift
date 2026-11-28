"""Split documents into overlapping chunks for retrieval. Pure functions."""

import re

DEFAULT_CHUNK_SIZE = 800
DEFAULT_CHUNK_OVERLAP = 120

_PARAGRAPHS = re.compile(r"\n\s*\n")
_SENTENCES = re.compile(r"(?<=[.!?])\s+")


def _split_long(text: str, size: int) -> list[str]:
    """Cut text longer than size at word boundaries (or hard, for a single huge word)."""
    pieces = []
    while len(text) > size:
        cut = text.rfind(" ", 0, size + 1)
        if cut <= 0:
            cut = size
        pieces.append(text[:cut].strip())
        text = text[cut:].strip()
    if text:
        pieces.append(text)
    return pieces


def _segments(text: str, size: int) -> list[str]:
    """Paragraphs, falling back to sentences and then words, each at most size chars."""
    segments = []
    for paragraph in _PARAGRAPHS.split(text):
        paragraph = paragraph.strip()
        if not paragraph:
            continue
        if len(paragraph) <= size:
            segments.append(paragraph)
            continue
        for sentence in _SENTENCES.split(paragraph):
            sentence = sentence.strip()
            if sentence:
                segments.extend(_split_long(sentence, size))
    return segments


def _tail(text: str, overlap: int) -> str:
    """The last ``overlap`` characters of text, starting at a word boundary."""
    if overlap <= 0 or not text:
        return ""
    if len(text) <= overlap:
        return text
    tail = text[-overlap:]
    space = tail.find(" ")
    return (tail[space + 1 :] if space >= 0 else tail).strip()


def chunk_text(
    text: str, size: int = DEFAULT_CHUNK_SIZE, overlap: int = DEFAULT_CHUNK_OVERLAP
) -> list[str]:
    """Pack paragraphs (or sentences) into chunks of at most ``size`` characters.

    Each new chunk starts with up to ``overlap`` characters from the end of the previous
    one, so a fact cut at a boundary still appears whole in one of them.
    """
    if size < 1:
        raise ValueError(f"chunk size must be positive, got {size}")
    if not 0 <= overlap < size:
        raise ValueError(f"overlap must be between 0 and size - 1, got {overlap}")
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    chunks: list[str] = []
    current = ""
    for segment in _segments(text, size):
        candidate = f"{current}\n\n{segment}" if current else segment
        if len(candidate) <= size:
            current = candidate
            continue
        chunks.append(current)
        tail = _tail(current, overlap)
        current = f"{tail} {segment}" if tail and len(tail) + 1 + len(segment) <= size else segment
    if current:
        chunks.append(current)
    return chunks
