import json
from pathlib import Path

import pytest

from falco.adk.service import build_adk
from falco.questions.schema import options_of
from falco.seeding.seed import main, seed_project
from falco.storage import projects
from falco.storage import repository as repo
from falco.storage.db import connect
from falco.training.train import load_and_split

ROOT = Path(__file__).resolve().parents[2]

TEMPLATE = {
    "name": "Acme",
    "settings": {"provider": "groq", "max_len": 256},
    "questions": {"default": {"urgent": {"type": "noul", "instructions": "needs it today"}}},
    "states": {"support": ["my invoice is wrong", "the app crashes"]},
    "cases": {"default": [{"name": "c1", "id": "1", "state": "refund please"}]},
    "data": {
        "default": {
            "questions": "default",
            "rows": [
                {"state": "my invoice is wrong", "labels": {"urgent": [0.2, 0.8]}},
                {"state": "the app crashes", "labels": {"urgent": [0.7, 0.3]}},
            ],
        }
    },
    "agents": [
        {
            "name": "billing",
            "description": "invoices and refunds",
            "provider": "openai",
            "model": "gpt-5",
            "api_key_env": "OPENAI_API_KEY",
            "documents": [{"name": "faq", "text": "refunds take five days"}],
        }
    ],
    "graphs": [
        {
            "name": "support",
            "nodes": [
                {"id": "in", "kind": "input"},
                {"id": "r", "kind": "router", "config": {"instructions": "which team"}},
                {"id": "a", "kind": "agent", "config": {"agent": "billing"}},
                {"id": "f", "kind": "fallback", "config": {"message": "sorry"}},
            ],
            "edges": [
                {"id": "e1", "source": "in", "target": "r"},
                {"id": "e2", "source": "r", "target": "a"},
                {"id": "e3", "source": "r", "target": "f"},
            ],
        }
    ],
}


@pytest.fixture
def db(tmp_path):
    return tmp_path / "falco.db"


def adk(db, project):
    def no_router():
        raise AssertionError("seeding never routes")

    return build_adk(db, project, no_router)


def snapshot(db, project):
    with connect(db) as conn:
        names = repo.all_names(conn, project)
        states = repo.load_states(conn, project, "support") if names["states"] else []
        cases = repo.list_cases(conn, project, "default") if names["cases"] else []
        samples = list(repo.iter_samples(conn, project, "default")) if names["data"] else []
    service = adk(db, project)
    agents = service.list_agents()
    return {
        "names": names,
        "states": states,
        "cases": cases,
        "samples": samples,
        "agents": [(a.id, a.name, a.api_key_env) for a in agents],
        "documents": [d.name for a in agents for d in service.list_documents(a.id)],
        "graphs": [(g.id, g.name) for g in service.list_graphs()],
    }


def test_seed_creates_the_project_and_all_its_data(db):
    report = seed_project(db, "acme", TEMPLATE)

    state = snapshot(db, "acme")
    assert state["names"]["questions"] == ["default"]
    assert state["states"] == ["my invoice is wrong", "the app crashes"]
    assert [c["name"] for c in state["cases"]] == ["c1"]
    assert [(name, env) for _, name, env in state["agents"]] == [("billing", "OPENAI_API_KEY")]
    assert state["documents"] == ["faq"]
    assert [name for _, name in state["graphs"]] == ["support"]
    assert report == {
        "questions": 1,
        "states": 2,
        "cases": 1,
        "samples": 2,
        "agents": 1,
        "graphs": 1,
    }
    with connect(db) as conn:
        assert projects.get_project(conn, "acme")["settings"] == {
            "provider": "groq",
            "max_len": 256,
        }


def test_seed_stores_the_labelled_dataset_as_training_rows(db):
    seed_project(db, "acme", TEMPLATE)

    rows = snapshot(db, "acme")["samples"]
    assert rows == [
        {
            "state": "my invoice is wrong",
            "question": "urgent",
            "type": "noul",
            "instructions": "needs it today",
            "options": ["sí", "no"],
            "target": [0.2, 0.8],
        },
        {
            "state": "the app crashes",
            "question": "urgent",
            "type": "noul",
            "instructions": "needs it today",
            "options": ["sí", "no"],
            "target": [0.7, 0.3],
        },
    ]


def test_graph_agents_are_referenced_by_name_and_resolved_to_ids(db):
    seed_project(db, "acme", TEMPLATE)

    service = adk(db, "acme")
    [graph] = service.list_graphs()
    [agent] = service.list_agents()
    assert agent.id in graph.agent_ids()


def test_seeding_twice_is_idempotent(db):
    seed_project(db, "acme", TEMPLATE)
    first = snapshot(db, "acme")

    seed_project(db, "acme", TEMPLATE)

    assert snapshot(db, "acme") == first  # same ids, no duplicate rows or documents


def test_reseeding_keeps_settings_the_user_changed(db):
    seed_project(db, "acme", TEMPLATE)
    with connect(db) as conn:
        projects.update_settings(conn, "acme", {"provider": "openai"})

    seed_project(db, "acme", TEMPLATE)

    with connect(db) as conn:
        assert projects.get_project(conn, "acme")["settings"]["provider"] == "openai"


def test_reset_wipes_only_that_projects_data_and_keeps_its_models(db):
    seed_project(db, "acme", TEMPLATE)
    seed_project(db, "beta", TEMPLATE)
    with connect(db) as conn:
        repo.save_case(conn, "acme", "default", "extra", "not in the template")
        repo.add_samples(
            conn,
            "acme",
            "default",
            [{**snapshot_row(), "state": "labelled by hand later"}],
        )
        projects.register_model(conn, "acme", "m1", "models/acme/m1")
    beta_before = snapshot(db, "beta")

    seed_project(db, "acme", TEMPLATE, reset=True)

    acme = snapshot(db, "acme")
    assert [c["name"] for c in acme["cases"]] == ["c1"]
    assert [r["state"] for r in acme["samples"]] == ["my invoice is wrong", "the app crashes"]
    assert snapshot(db, "beta") == beta_before
    with connect(db) as conn:
        assert [m["name"] for m in projects.list_models(conn, "acme")] == ["m1"]


def test_two_projects_seeded_from_one_template_share_nothing(db):
    seed_project(db, "acme", TEMPLATE)
    seed_project(db, "beta", TEMPLATE)

    acme, beta = snapshot(db, "acme"), snapshot(db, "beta")
    assert {a[0] for a in acme["agents"]}.isdisjoint(a[0] for a in beta["agents"])
    assert {g[0] for g in acme["graphs"]}.isdisjoint(g[0] for g in beta["graphs"])


def test_a_template_with_a_plain_text_api_key_is_rejected(db):
    template = json.loads(json.dumps(TEMPLATE))
    template["agents"][0]["api_key"] = "sk-live-123"

    with pytest.raises(ValueError, match="api_key_env"):
        seed_project(db, "acme", template)

    with connect(db) as conn:
        assert projects.get_project(conn, "acme") is None  # nothing half-seeded


def test_a_graph_naming_an_unknown_agent_is_rejected(db):
    template = json.loads(json.dumps(TEMPLATE))
    template["graphs"][0]["nodes"][2]["config"] = {"agent": "ghost"}

    with pytest.raises(ValueError, match="ghost"):
        seed_project(db, "acme", template)


def snapshot_row():
    return {
        "state": "x",
        "question": "urgent",
        "type": "noul",
        "instructions": "needs it today",
        "options": ["sí", "no"],
        "target": [0.5, 0.5],
    }


def with_rows(rows, questions="default"):
    template = json.loads(json.dumps(TEMPLATE))
    template["data"] = {"default": {"questions": questions, "rows": rows}}
    return template


@pytest.mark.parametrize(
    ("template", "message"),
    [
        (with_rows([{"state": "hi", "labels": {"ghost": [0.5, 0.5]}}]), "ghost"),
        (with_rows([{"state": "hi", "labels": {"urgent": [0.5, 0.5]}}], "nope"), "nope"),
        (with_rows([{"state": "hi", "labels": {"urgent": [1.0]}}]), "2 options"),
        (with_rows([{"state": "hi", "labels": {"urgent": [0.6, 0.6]}}]), "sum to 1"),
        (with_rows([{"state": "hi", "labels": {"urgent": [1.5, -0.5]}}]), "between 0 and 1"),
        (with_rows([{"state": "hi", "labels": {"urgent": "yes"}}]), "list"),
        (with_rows([{"state": "  ", "labels": {"urgent": [0.5, 0.5]}}]), "state"),
        (with_rows([{"state": "hi", "labels": {}}]), "labels"),
    ],
)
def test_a_dataset_row_with_an_invalid_label_is_rejected(db, template, message):
    with pytest.raises(ValueError, match=message):
        seed_project(db, "acme", template)

    with connect(db) as conn:
        assert projects.get_project(conn, "acme") is None


@pytest.mark.parametrize("name", ["support", "minimal"])
def test_bundled_templates_seed_cleanly(db, name):
    template = json.loads((ROOT / "seeds" / f"{name}.json").read_text(encoding="utf-8"))

    seed_project(db, "acme", template)
    seed_project(db, "acme", template)  # and again, idempotently

    state = snapshot(db, "acme")
    assert state["names"]["questions"]
    assert state["names"]["data"] == ["default"]
    assert len({r["state"] for r in state["samples"]}) == len(state["samples"]) / len(
        template["questions"]["default"]
    )  # every labelled state answers every question exactly once


def test_the_support_template_ships_a_dataset_falco_train_can_split(db):
    template = json.loads((ROOT / "seeds" / "support.json").read_text(encoding="utf-8"))
    seed_project(db, "acme", template)

    with connect(db) as conn:
        summary = repo.summarize(conn, "acme", "default")
        train, val = load_and_split(conn, "acme", "default", 0.1, 42)

    assert set(summary["questions"]) == set(template["questions"]["default"])
    assert all(count >= 40 for count in summary["questions"].values())
    assert train and val
    assert {r["question"] for r in val} == set(template["questions"]["default"])


def test_the_seeded_dataset_covers_every_answer_of_the_support_questions(db):
    template = json.loads((ROOT / "seeds" / "support.json").read_text(encoding="utf-8"))
    seed_project(db, "acme", template)

    with connect(db) as conn:
        rows = list(repo.iter_samples(conn, "acme", "default"))
    for name, question in template["questions"]["default"].items():
        winners = {
            row["options"][row["target"].index(max(row["target"]))]
            for row in rows
            if row["question"] == name
        }
        assert winners == set(options_of(question)), name


def test_cli_seeds_from_a_templates_folder(db, tmp_path, capsys):
    folder = tmp_path / "seeds"
    folder.mkdir()
    (folder / "custom.json").write_text(json.dumps(TEMPLATE), encoding="utf-8")

    main(["--db", str(db), "--project", "acme", "--template", "custom", "--templates", str(folder)])

    assert "Seeded project acme from custom" in capsys.readouterr().out
    assert snapshot(db, "acme")["names"]["cases"] == ["default"]


def test_cli_reports_an_unknown_template(db, tmp_path):
    with pytest.raises(SystemExit, match="unknown template"):
        main(["--db", str(db), "--template", "nope", "--templates", str(tmp_path)])


def test_support_template_agents_use_the_provider_default_model():
    from falco.catalog import default_model

    template = json.loads((ROOT / "seeds" / "support.json").read_text(encoding="utf-8"))
    for agent in template["agents"]:
        assert agent["model"] == default_model("chat", agent["provider"]), agent["name"]


def test_support_template_trains_every_graph_router_question():
    """A router asks the model its instructions with the reached agents' descriptions as
    options; without that exact question in the data the model can only answer uniformly."""
    template = json.loads((ROOT / "seeds" / "support.json").read_text(encoding="utf-8"))
    descriptions = {agent["name"]: agent["description"] for agent in template["agents"]}
    trained = [
        (question["instructions"], question["options"])
        for questions in template["questions"].values()
        for question in questions.values()
        if question["type"] == "choice"
    ]
    for graph in template["graphs"]:
        nodes = {node["id"]: node for node in graph["nodes"]}
        for router in (node for node in graph["nodes"] if node["kind"] == "router"):
            reached = [
                descriptions[nodes[edge["target"]]["config"]["agent"]]
                for edge in graph["edges"]
                if edge["source"] == router["id"] and nodes[edge["target"]]["kind"] == "agent"
            ]
            instructions = router["config"]["instructions"]
            assert (instructions, reached) in trained, f"{graph['name']}/{router['id']}"


def with_model(model):
    template = json.loads(json.dumps(TEMPLATE))
    template["model"] = model
    return template


def test_a_template_may_declare_its_model(db):
    model = {"name": "support_v3", "hub": "org/falco-support", "revision": "abc123"}

    seed_project(db, "acme", with_model(model))

    with connect(db) as conn:
        assert projects.list_models(conn, "acme") == []  # seeding never downloads it


@pytest.mark.parametrize(
    ("model", "message"),
    [
        ("support_v3", "object"),
        ({"name": "bad name", "hub": "", "revision": ""}, "model name"),
        ({"hub": "org/repo", "revision": "abc"}, "model name"),
        ({"name": "m", "hub": 3, "revision": ""}, "hub"),
        ({"name": "m", "hub": "org/repo"}, "revision"),
    ],
)
def test_an_invalid_template_model_is_rejected(db, model, message):
    with pytest.raises(ValueError, match=message):
        seed_project(db, "acme", with_model(model))

    with connect(db) as conn:
        assert projects.get_project(conn, "acme") is None


def test_the_support_template_declares_the_support_v3_model():
    template = json.loads((ROOT / "seeds" / "support.json").read_text(encoding="utf-8"))

    assert template["model"]["name"] == "support_v3"
    assert isinstance(template["model"]["hub"], str)
    assert isinstance(template["model"]["revision"], str)
