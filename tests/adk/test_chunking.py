import pytest

from falco.adk.chunking import chunk_text


def test_short_text_is_one_chunk():
    assert chunk_text("  Hello world.  ") == ["Hello world."]


def test_empty_text_has_no_chunks():
    assert chunk_text("   \n\n ") == []


def test_paragraphs_are_kept_together_when_they_fit():
    text = "First paragraph.\n\nSecond paragraph."

    assert chunk_text(text, size=100, overlap=10) == ["First paragraph.\n\nSecond paragraph."]


def test_long_text_is_split_on_paragraphs_with_overlap():
    first = "alpha " * 15  # 90 chars
    second = "beta " * 15
    chunks = chunk_text(f"{first}\n\n{second}", size=100, overlap=20)

    assert len(chunks) == 2
    assert chunks[0] == first.strip()
    assert chunks[1].endswith(second.strip())
    assert "alpha" in chunks[1]  # the overlap carries the end of the previous chunk


def test_long_paragraphs_are_split_on_sentences_then_words():
    sentence = "This is a sentence that is fairly long. "
    chunks = chunk_text(sentence * 10 + "x" * 130, size=60, overlap=0)

    assert all(len(chunk) <= 60 for chunk in chunks)
    assert chunks[0] == "This is a sentence that is fairly long."
    assert "".join(chunks).replace(" ", "").count("x") == 130


def test_every_chunk_respects_the_size_limit_with_overlap():
    text = " ".join(f"word{i}." for i in range(500))

    chunks = chunk_text(text, size=120, overlap=30)

    assert all(len(chunk) <= 120 for chunk in chunks)
    assert "word499." in chunks[-1]


@pytest.mark.parametrize(("size", "overlap"), [(0, 0), (100, 100), (100, -1)])
def test_invalid_sizes_are_rejected(size, overlap):
    with pytest.raises(ValueError):
        chunk_text("text", size=size, overlap=overlap)
