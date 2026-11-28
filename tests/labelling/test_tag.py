import json

import pytest

from falco.labelling.tag import clean_state, generate_states, label_state


class ScriptedTeacher:
    """Any model works as a teacher as long as it answers complete(prompt, max_tokens)."""

    def __init__(self, *replies):
        self.replies = list(replies)
        self.prompts = []

    def complete(self, prompt, max_tokens):
        self.prompts.append(prompt)
        return self.replies.pop(0)


QUESTIONS = {
    "urgent": {"type": "noul", "instructions": "the customer needs an answer today"},
}


def test_label_state_works_with_any_teacher():
    teacher = ScriptedTeacher('```json\n{"urgent": 0.9}\n```')

    rows = label_state(teacher, QUESTIONS, "my server is down")

    assert len(rows) == 1
    assert rows[0]["question"] == "urgent"
    assert rows[0]["target"][0] == 0.9
    assert "my server is down" in teacher.prompts[0]


def test_generate_states_works_with_any_teacher():
    teacher = ScriptedTeacher(json.dumps(["a", "b", "a"]))

    assert generate_states(teacher, QUESTIONS, "support messages", 2) == ["a", "b"]


LEAKY = {
    "urgent": {"type": "noul", "instructions": "needs an answer today"},
    "area": {"type": "choice", "instructions": "area", "options": ["billing", "tech"]},
}


@pytest.mark.parametrize(
    ("raw", "clean"),
    [
        ("my app crashes on login", "my app crashes on login"),
        (
            "I need this urgently, my urgent invoice is wrong",
            "I need this urgently, my urgent invoice is wrong",
        ),
        ('{"mensaje": "la app no abre", "urgent": 0.9, "area": {"tech": 1}}', "la app no abre"),
        ('{"message":"double charge","urgent":0.7}', "double charge"),
        ('App no abre. | urgent:0.78 | area:{"tech": 1.0}', "App no abre."),
        ('Mensaje: "me cobraron dos veces", urgent: 0.9, area: billing', "me cobraron dos veces"),
        ("mensaje: La interfaz falla. Urgent=0.55 | area=tech", "La interfaz falla."),
        ("Message: refund please (urgent: 1)", "refund please"),
    ],
)
def test_clean_state_drops_labels_the_teacher_leaked_into_the_text(raw, clean):
    assert clean_state(raw, LEAKY) == clean


def test_generate_states_returns_clean_texts_only():
    reply = json.dumps(
        ['{"mensaje": "no puedo entrar", "urgent": 1}', "App lenta | urgent:0.2", "App lenta"]
    )
    teacher = ScriptedTeacher(reply)

    assert generate_states(teacher, LEAKY, "support messages", 2) == [
        "no puedo entrar",
        "App lenta",
    ]
    assert "never" in teacher.prompts[0].lower()


# ---------- SQLite: resume, normalization, generated pools ----------

CHOICE = {"type": "choice", "instructions": "area", "options": ["billing", "tech"]}


def open_db(tmp_path):
    from falco.storage.db import connect

    return connect(tmp_path / "falco.db")


def test_label_into_writes_rows_and_resumes_without_duplicates(tmp_path):
    from falco.labelling.tag import label_into
    from falco.storage import repository as repo

    questions = {**QUESTIONS, "area": CHOICE}
    with open_db(tmp_path) as conn:
        # A previous run labelled "a" fully and "b" only for "urgent".
        repo.add_samples(
            conn,
            "default",
            "ds",
            label_state(ScriptedTeacher('{"urgent": 0.2, "area": {"tech": 1}}'), questions, "a"),
        )
        repo.add_samples(
            conn, "default", "ds", label_state(ScriptedTeacher('{"urgent": 0.7}'), QUESTIONS, "b")
        )
        teacher = ScriptedTeacher(
            '{"area": {"billing": 1}}', '{"urgent": 0.5, "area": {"tech": 1}}'
        )

        ok, failed = label_into(
            conn, "default", teacher, questions, ["a", "b", "c", "b"], "ds", threads=1
        )

        assert (ok, failed) == (2, 0)
        assert len(teacher.prompts) == 2
        assert '"urgent"' not in teacher.prompts[0]  # b only misses "area"
        pairs = [(r["state"], r["question"]) for r in repo.iter_samples(conn, "default", "ds")]
        assert sorted(pairs) == sorted(
            [
                ("a", "urgent"),
                ("a", "area"),
                ("b", "urgent"),
                ("b", "area"),
                ("c", "urgent"),
                ("c", "area"),
            ]
        )

        again = ScriptedTeacher()
        assert label_into(conn, "default", again, questions, ["a", "b", "c"], "ds", threads=1) == (
            0,
            0,
        )
        assert again.prompts == []


def test_label_into_counts_failures_and_keeps_going(tmp_path, capsys):
    from falco.labelling.tag import label_into
    from falco.storage import repository as repo

    with open_db(tmp_path) as conn:
        teacher = ScriptedTeacher("no json here", '{"urgent": 0.9}')

        assert label_into(conn, "default", teacher, QUESTIONS, ["a", "b"], "ds", threads=1) == (
            1,
            1,
        )
        assert len(list(repo.iter_samples(conn, "default", "ds"))) == 1
    out = capsys.readouterr().out
    assert "Labelling 2 states (0 already in dataset ds)..." in out
    assert "Done: 1 states labelled, 1 failed -> dataset ds" in out


def test_main_reads_questions_and_states_from_the_db_and_pools_generated_states(
    tmp_path, monkeypatch
):
    from falco.labelling import tag
    from falco.storage import repository as repo

    db = tmp_path / "falco.db"
    with open_db(tmp_path) as conn:
        repo.save_question_set(conn, "default", "qs", QUESTIONS)
        repo.add_states(conn, "default", "pool", ["  imported state  "])
    teacher = ScriptedTeacher(
        json.dumps(["  generated one  "]), '{"urgent": 0.9}', '{"urgent": 0.1}'
    )
    monkeypatch.setattr(tag, "build_teacher", lambda *args, **kwargs: teacher)
    monkeypatch.chdir(tmp_path)

    tag.main(
        [
            "--db",
            str(db),
            "--questions",
            "qs",
            "--states",
            "pool",
            "--generate",
            "1",
            "--dataset",
            "ds",
            "--threads",
            "1",
        ]
    )

    with open_db(tmp_path) as conn:
        assert repo.load_states(conn, "default", "generated") == ["generated one"]
        states = {row["state"] for row in repo.iter_samples(conn, "default", "ds")}
    assert states == {"imported state", "generated one"}
    assert not (tmp_path / "generated_states.txt").exists()


def test_main_fails_on_an_unknown_question_set(tmp_path, monkeypatch):
    from falco.labelling import tag

    monkeypatch.setattr(tag, "build_teacher", lambda *args, **kwargs: ScriptedTeacher())

    with pytest.raises(SystemExit, match="question set"):
        tag.main(["--db", str(tmp_path / "falco.db"), "--questions", "nope", "--states", "x"])


def test_every_provider_has_a_default_model():
    from falco.labelling.tag import DEFAULT_MODELS
    from falco.labelling.teachers import PROVIDERS

    assert set(DEFAULT_MODELS) == set(PROVIDERS)
