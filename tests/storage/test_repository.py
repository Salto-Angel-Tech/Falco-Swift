import pytest

from falco.storage import repository as repo
from falco.storage.db import connect
from falco.storage.projects import create_project

P = "default"

NOUL = {"type": "noul", "instructions": "the customer is angry"}
CHOICE = {"type": "choice", "instructions": "area", "options": ["billing", "tech"]}
SCORE = {"type": "score", "instructions": "frustration", "levels": ["low", "mid", "high"]}


def sample(state="my server is down", question="urgent", target=(0.9, 0.1)):
    return {
        "state": state,
        "question": question,
        "type": "noul",
        "instructions": "the customer needs an answer today",
        "options": ["sí", "no"],
        "target": list(target),
    }


@pytest.fixture
def conn(tmp_path):
    with connect(tmp_path / "falco.db") as conn:
        yield conn


# ---------- names ----------


@pytest.mark.parametrize("name", ["default", "set_1", "A-b"])
def test_check_name_accepts_safe_names(name):
    assert repo.check_name(name) == name


@pytest.mark.parametrize("name", ["", "a b", "../x", "x.json", "a/b", None, 3])
def test_check_name_rejects_unsafe_names(name):
    with pytest.raises(ValueError):
        repo.check_name(name)


# ---------- questions ----------


def test_question_sets_round_trip_in_order(conn):
    questions = {"área": CHOICE, "angry": NOUL, "frustration": SCORE}

    repo.save_question_set(conn, P, "default", questions)
    loaded = repo.load_question_set(conn, P, "default")

    assert loaded == questions
    assert list(loaded) == ["área", "angry", "frustration"]


def test_saving_a_question_set_replaces_it_whole(conn):
    repo.save_question_set(conn, P, "default", {"a": NOUL, "b": NOUL})
    repo.save_question_set(conn, P, "default", {"c": CHOICE})

    assert repo.load_question_set(conn, P, "default") == {"c": CHOICE}


def test_question_sets_are_independent(conn):
    repo.save_question_set(conn, P, "one", {"a": NOUL})
    repo.save_question_set(conn, P, "two", {"b": CHOICE})

    assert repo.load_question_set(conn, P, "one") == {"a": NOUL}
    assert repo.load_question_set(conn, P, "missing") == {}


def test_invalid_questions_are_rejected_and_nothing_changes(conn):
    repo.save_question_set(conn, P, "default", {"a": NOUL})

    with pytest.raises(ValueError):
        repo.save_question_set(conn, P, "default", {"ok": NOUL, "bad": {"type": "yesno"}})

    assert repo.load_question_set(conn, P, "default") == {"a": NOUL}


# ---------- samples ----------


def test_add_samples_keeps_the_first_label_of_a_state_question_pair(conn):
    first = repo.add_samples(conn, P, "default", [sample(), sample(question="refund")])
    again = repo.add_samples(conn, P, "default", [sample(target=(0.2, 0.8))])

    assert (first, again) == (2, 0)
    rows = list(repo.iter_samples(conn, P, "default"))
    assert [row["question"] for row in rows] == ["urgent", "refund"]
    assert rows[0] == sample()


def test_add_samples_normalizes_states(conn):
    rows = [sample(state="  padded  "), sample(state={"b": 1, "a": 2})]
    repo.add_samples(conn, P, "default", rows)

    states = [row["state"] for row in repo.iter_samples(conn, P, "default")]

    assert states == ["padded", '{"a": 2, "b": 1}']


def test_add_samples_rejects_unusable_rows_atomically(conn):
    with pytest.raises(ValueError):
        repo.add_samples(conn, P, "default", [sample(), sample(state="b", target=(0.9, 0.9))])

    assert list(repo.iter_samples(conn, P, "default")) == []


def test_done_pairs_lists_the_questions_labelled_per_state(conn):
    repo.add_samples(conn, P, "default", [sample("a"), sample("a", "refund"), sample("b")])
    repo.add_samples(conn, P, "other", [sample("c")])

    assert repo.done_pairs(conn, P, "default") == {"a": {"urgent", "refund"}, "b": {"urgent"}}


def test_summarize_counts_rows_states_and_questions(conn):
    repo.add_samples(conn, P, "default", [sample("a"), sample("a", "refund"), sample("b")])

    summary = repo.summarize(conn, P, "default", sample_size=2)

    assert summary == {
        "dataset": "default",
        "exists": True,
        "rows": 3,
        "usable": 3,
        "states": 2,
        "questions": {"urgent": 2, "refund": 1},
        "sample": [sample("a"), sample("a", "refund")],
    }


def test_summarize_of_a_missing_dataset_is_all_zeros(conn):
    assert repo.summarize(conn, P, "nope") == {
        "dataset": "nope",
        "exists": False,
        "rows": 0,
        "usable": 0,
        "states": 0,
        "questions": {},
        "sample": [],
    }


# ---------- states ----------


def test_add_states_normalizes_and_skips_duplicates_in_order(conn):
    added = repo.add_states(conn, P, "pool", ["  b ", "a", "b", "", "   "], source="generated")
    again = repo.add_states(conn, P, "pool", ["a", "c"])

    assert (added, again) == (2, 1)
    assert repo.load_states(conn, P, "pool") == ["b", "a", "c"]
    assert repo.load_states(conn, P, "missing") == []


def test_add_states_rejects_an_unknown_source(conn):
    with pytest.raises(ValueError):
        repo.add_states(conn, P, "pool", ["a"], source="scraped")


# ---------- cases ----------


def test_cases_crud(conn):
    repo.save_case(conn, P, "default", "b", "second")
    repo.save_case(conn, P, "default", "a", {"msg": "hi"}, case_id="A")
    repo.save_case(conn, P, "default", "b", "second v2")

    assert repo.list_cases(conn, P, "default") == [
        {"name": "a", "id": "A", "state": {"msg": "hi"}},
        {"name": "b", "id": None, "state": "second v2"},
    ]
    assert repo.delete_case(conn, P, "default", "a") is True
    assert repo.delete_case(conn, P, "default", "a") is False
    assert [case["name"] for case in repo.list_cases(conn, P, "default")] == ["b"]


def test_case_names_are_validated(conn):
    with pytest.raises(ValueError):
        repo.save_case(conn, P, "default", "bad.name", "x")


# ---------- names per kind ----------


def test_list_names_per_kind(conn):
    repo.save_question_set(conn, P, "qs", {"a": NOUL})
    repo.add_samples(conn, P, "ds2", [sample()])
    repo.add_samples(conn, P, "ds1", [sample()])
    repo.add_states(conn, P, "pool", ["a"])
    repo.save_case(conn, P, "cs", "c1", "x")

    assert repo.list_names(conn, P, "questions") == ["qs"]
    assert repo.list_names(conn, P, "data") == ["ds1", "ds2"]
    assert repo.list_names(conn, P, "states") == ["pool"]
    assert repo.list_names(conn, P, "cases") == ["cs"]
    assert repo.all_names(conn, P) == {
        "questions": ["qs"],
        "data": ["ds1", "ds2"],
        "states": ["pool"],
        "cases": ["cs"],
    }
    with pytest.raises(ValueError):
        repo.list_names(conn, P, "models")


# ---------- project isolation ----------


@pytest.fixture
def two_projects(conn):
    create_project(conn, "acme")
    create_project(conn, "beta")
    return conn


def test_same_collection_names_live_apart_in_each_project(two_projects):
    conn = two_projects
    repo.save_question_set(conn, "acme", "default", {"angry": NOUL})
    repo.save_question_set(conn, "beta", "default", {"area": CHOICE})

    assert repo.load_question_set(conn, "acme", "default") == {"angry": NOUL}
    assert repo.load_question_set(conn, "beta", "default") == {"area": CHOICE}


def test_a_project_never_sees_another_projects_data(two_projects):
    conn = two_projects
    repo.save_question_set(conn, "acme", "qs", {"angry": NOUL})
    repo.add_samples(conn, "acme", "data", [sample()])
    repo.add_states(conn, "acme", "pool", ["hello"])
    repo.save_case(conn, "acme", "cases", "c1", "hi")

    assert repo.all_names(conn, "beta") == {"questions": [], "data": [], "states": [], "cases": []}
    assert repo.load_question_set(conn, "beta", "qs") == {}
    assert list(repo.iter_samples(conn, "beta", "data")) == []
    assert repo.done_pairs(conn, "beta", "data") == {}
    assert repo.summarize(conn, "beta", "data")["rows"] == 0
    assert repo.load_states(conn, "beta", "pool") == []
    assert repo.list_cases(conn, "beta", "cases") == []


def test_replacing_a_question_set_leaves_other_projects_alone(two_projects):
    conn = two_projects
    repo.save_question_set(conn, "acme", "qs", {"angry": NOUL})
    repo.save_question_set(conn, "beta", "qs", {"area": CHOICE})

    repo.save_question_set(conn, "acme", "qs", {"frustration": SCORE})

    assert repo.load_question_set(conn, "beta", "qs") == {"area": CHOICE}


def test_deleting_a_case_only_touches_its_project(two_projects):
    conn = two_projects
    repo.save_case(conn, "acme", "cases", "c1", "a")
    repo.save_case(conn, "beta", "cases", "c1", "b")

    assert repo.delete_case(conn, "acme", "cases", "c1") is True

    assert [c["state"] for c in repo.list_cases(conn, "beta", "cases")] == ["b"]


def test_writing_to_a_missing_project_fails(conn):
    import sqlite3

    with pytest.raises(sqlite3.IntegrityError):
        repo.save_case(conn, "ghost", "cases", "c1", "a")


def test_unsafe_project_ids_are_rejected(conn):
    with pytest.raises(ValueError):
        repo.load_question_set(conn, "../x", "qs")


def choice_row(state, instructions, options):
    return {
        "state": state,
        "question": "team",
        "type": "choice",
        "instructions": instructions,
        "options": options,
        "target": [1.0 / len(options)] * len(options),
    }


def test_dataset_choice_questions_lists_each_distinct_choice_question_once(conn):
    repo.add_samples(
        conn,
        P,
        "support",
        [
            sample(),
            choice_row("a", "which team?", ["billing", "tech"]),
            choice_row("b", "which team?", ["billing", "tech"]),
            choice_row("c", "which area?", ["x", "y", "z"]),
        ],
    )
    repo.add_samples(conn, P, "other", [choice_row("d", "elsewhere?", ["p", "q"])])

    questions = repo.dataset_choice_questions(conn, P, "support")

    assert sorted(questions) == [
        ("which area?", ["x", "y", "z"]),
        ("which team?", ["billing", "tech"]),
    ]


def test_dataset_choice_questions_of_an_empty_dataset(conn):
    assert repo.dataset_choice_questions(conn, P, "missing") == []
