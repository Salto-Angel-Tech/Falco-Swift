"""Seed a project with default data and configuration from a template.

    falco seed --project acme --template support
    falco seed --project acme --template support --reset

A template is a JSON file (seeds/<template>.json, or --templates <folder>) with the
project's name and settings, question sets, state pools, labelled datasets, case sets,
agents (with their knowledge documents), graphs and, optionally, the trained model that
matches them, pinned on the Hugging Face Hub:

    "model": {"name": "support_v3", "hub": "org/falco-support-v3", "revision": "<sha>"}

Seeding never downloads that model; `falco bootstrap` seeds and then pulls it. Graph nodes
name their agent with
{"agent": "<name>"}; seeding resolves it to the id it gets in this project.

A labelled dataset names the question set it answers and holds one row per state, with a
target per question (probabilities over the question's options, in order, summing to 1):

    "data": {"default": {"questions": "default", "rows": [
        {"state": "...", "labels": {"urgente": [0.9, 0.1], "categoria": [0, 1, 0, 0, 0]}}
    ]}}

Seeding is idempotent: collections, agents and graphs are matched by name and updated in
place (ids stay stable), documents, states and labelled rows already there are skipped,
and settings the user changed are kept. --reset first wipes the project's data (never
another project's, and never its trained models). Templates never hold API keys: agents
only name the environment variable that holds one (api_key_env).
"""

import argparse
import copy
import json
import os
from pathlib import Path

from falco.adk.domain import AdkError, ModelUnavailable
from falco.adk.service import FalcoADK, build_adk
from falco.questions.schema import options_of, validate_question
from falco.storage import repository as repo
from falco.storage.db import connect, resolve_db_path, transaction
from falco.storage.projects import ID_PATTERN, ensure_project, resolve_project, update_settings
from falco.storage.validation import TARGET_TOLERANCE

TEMPLATES_ENV = "FALCO_SEEDS_DIR"
DEFAULT_TEMPLATES = "seeds"
SECRET_FIELDS = ("api_key", "secret", "token", "password")
# Wiped by --reset, children first; agent documents, chunks and secrets cascade.
PROJECT_TABLES = ("adk_graphs", "adk_agents", "samples", "states", "cases", "questions")


# ---------- validation ----------


def _check_target(where: str, question: dict, target) -> None:
    options = options_of(question)
    if not isinstance(target, list) or not all(
        isinstance(p, int | float) and not isinstance(p, bool) for p in target
    ):
        raise ValueError(f"{where}: the target must be a list of probabilities, got {target!r}")
    if len(target) != len(options):
        raise ValueError(
            f"{where}: the target needs {len(options)} options {options}, got {target}"
        )
    if any(p < 0 or p > 1 for p in target):
        raise ValueError(f"{where}: every probability must be between 0 and 1, got {target}")
    if abs(sum(target) - 1.0) > TARGET_TOLERANCE:
        raise ValueError(f"{where}: the probabilities must sum to 1, got {target}")


def _validate_dataset(name: str, dataset, question_sets: dict) -> None:
    repo.check_name(name)
    if not isinstance(dataset, dict):
        raise ValueError(f"dataset {name!r} must be an object {{questions, rows}}")
    questions = question_sets.get(dataset.get("questions"))
    if questions is None:
        raise ValueError(
            f"dataset {name!r} answers unknown question set {dataset.get('questions')!r}"
        )
    for index, row in enumerate(dataset.get("rows", [])):
        where = f"dataset {name!r} row {index}"
        state = row.get("state") if isinstance(row, dict) else None
        if not isinstance(state, str) or not state.strip():
            raise ValueError(f"{where}: a row needs a non-empty state")
        labels = row.get("labels")
        if not isinstance(labels, dict) or not labels:
            raise ValueError(f"{where}: a row needs labels {{question: target}}")
        for question_name, target in labels.items():
            if question_name not in questions:
                raise ValueError(f"{where}: unknown question {question_name!r}")
            _check_target(f"{where} {question_name!r}", questions[question_name], target)


def _validate_model(model) -> None:
    """The optional pinned model: {"name": ..., "hub": "org/repo", "revision": "<sha>"}.

    Seeding never downloads it; `falco bootstrap` pulls it. Empty hub or revision means
    the model is not published yet.
    """
    if not isinstance(model, dict):
        raise ValueError('the template\'s "model" must be an object {name, hub, revision}')
    name = model.get("name")
    if not isinstance(name, str) or not ID_PATTERN.match(name):
        raise ValueError(f"the template's model name may only use A-Z a-z 0-9 _ -, got {name!r}")
    for key in ("hub", "revision"):
        if not isinstance(model.get(key), str):
            raise ValueError(f"the template's model {key} must be a string, got {model.get(key)!r}")


def validate_template(template) -> None:
    """Every problem a template has, raised before anything is written."""
    if not isinstance(template, dict):
        raise ValueError("a template must be a JSON object")
    if "model" in template:
        _validate_model(template["model"])
    question_sets = template.get("questions", {})
    for set_name, questions in question_sets.items():
        repo.check_name(set_name)
        for name, question in questions.items():
            validate_question(name, question)
    for name, dataset in template.get("data", {}).items():
        _validate_dataset(name, dataset, question_sets)
    agent_names = set()
    for agent in template.get("agents", []):
        leaked = [field for field in SECRET_FIELDS if field in agent]
        if leaked:
            raise ValueError(
                f"agent {agent.get('name')!r} has {leaked}: templates never hold secrets,"
                " name the environment variable with api_key_env"
            )
        agent_names.add(agent.get("name"))
    for graph in template.get("graphs", []):
        for node in graph.get("nodes", []):
            name = (node.get("config") or {}).get("agent")
            if name is not None and name not in agent_names:
                raise ValueError(
                    f"graph {graph.get('name')!r}: node {node.get('id')!r} uses unknown agent"
                    f" {name!r}"
                )


# ---------- seeding ----------


def _no_router():
    raise ModelUnavailable("seeding never routes")


def wipe_project_data(conn, project: str) -> None:
    with transaction(conn):
        for table in PROJECT_TABLES:
            conn.execute(f"DELETE FROM {table} WHERE project_id = ?", (project,))


def dataset_rows(dataset: dict, questions: dict) -> list[dict]:
    """A template dataset expanded into the training rows `falco tag` stores."""
    return [
        {
            "state": row["state"],
            "question": name,
            "type": questions[name]["type"],
            "instructions": questions[name]["instructions"],
            "options": options_of(questions[name]),
            "target": target,
        }
        for row in dataset.get("rows", [])
        for name, target in row["labels"].items()
    ]


def _seed_agents(adk: FalcoADK, agents: list[dict]) -> dict[str, str]:
    """Create or update the agents by name; returns name -> id."""
    existing = {agent.name: agent for agent in adk.list_agents()}
    ids = {}
    for spec in agents:
        data = {k: v for k, v in spec.items() if k != "documents"}
        current = existing.get(spec["name"])
        agent = adk.update_agent(current.id, data) if current else adk.create_agent(data)
        ids[agent.name] = agent.id
        stored = {doc.name for doc in adk.list_documents(agent.id)}
        for document in spec.get("documents", []):
            if document["name"] not in stored:
                adk.ingest(agent.id, document["name"], document["text"])
    return ids


def _graph_spec(graph: dict, agent_ids: dict[str, str]) -> dict:
    spec = {"nodes": copy.deepcopy(graph.get("nodes", [])), "edges": graph.get("edges", [])}
    for node in spec["nodes"]:
        config = node.get("config") or {}
        if "agent" in config:
            config["agent_id"] = agent_ids[config.pop("agent")]
    return spec


def _seed_graphs(adk: FalcoADK, graphs: list[dict], agent_ids: dict[str, str]) -> None:
    existing = {graph.name: graph for graph in adk.list_graphs()}
    for graph in graphs:
        spec = _graph_spec(graph, agent_ids)
        current = existing.get(graph["name"])
        if current:
            adk.update_graph(current.id, graph["name"], spec)
        else:
            adk.create_graph(graph["name"], spec)


def seed_project(db_path: Path | str, project: str, template: dict, *, reset: bool = False) -> dict:
    """Load a template into a project; returns how many of each thing the template holds."""
    validate_template(template)
    settings = template.get("settings", {})
    with connect(db_path) as conn:
        ensure_project(conn, project, template.get("name"), settings)
        if reset:
            wipe_project_data(conn, project)
            update_settings(conn, project, settings)
        for name, questions in template.get("questions", {}).items():
            repo.save_question_set(conn, project, name, questions)
        for pool, states in template.get("states", {}).items():
            repo.add_states(conn, project, pool, states, source="imported")
        for case_set, cases in template.get("cases", {}).items():
            for case in cases:
                repo.save_case(conn, project, case_set, case["name"], case["state"], case.get("id"))
        samples = 0
        for name, dataset in template.get("data", {}).items():
            rows = dataset_rows(dataset, template["questions"][dataset["questions"]])
            repo.add_samples(conn, project, name, rows)
            samples += len(rows)

    adk = build_adk(db_path, project, _no_router)
    agent_ids = _seed_agents(adk, template.get("agents", []))
    _seed_graphs(adk, template.get("graphs", []), agent_ids)
    return {
        "questions": sum(len(q) for q in template.get("questions", {}).values()),
        "states": sum(len(s) for s in template.get("states", {}).values()),
        "cases": sum(len(c) for c in template.get("cases", {}).values()),
        "samples": samples,
        "agents": len(template.get("agents", [])),
        "graphs": len(template.get("graphs", [])),
    }


def load_template(name: str, folder: Path | str) -> dict:
    repo.check_name(name)
    path = Path(folder) / f"{name}.json"
    if not path.is_file():
        available = sorted(p.stem for p in Path(folder).glob("*.json"))
        raise LookupError(f"unknown template {name!r} in {folder} (available: {available})")
    return json.loads(path.read_text(encoding="utf-8"))


def main(argv: list[str] | None = None):
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("--db", help="SQLite database (default: FALCO_DB or falco.db)")
    ap.add_argument("--project", help="project to seed (default: FALCO_PROJECT or 'default')")
    ap.add_argument("--template", default="support", help="template name (default: support)")
    ap.add_argument(
        "--templates",
        default=os.environ.get(TEMPLATES_ENV, DEFAULT_TEMPLATES),
        help=f"folder of <template>.json files (default: {TEMPLATES_ENV} or ./seeds)",
    )
    ap.add_argument("--reset", action="store_true", help="wipe the project's data first")
    args = ap.parse_args(argv)

    try:
        project = resolve_project(args.project)
        template = load_template(args.template, args.templates)
        report = seed_project(resolve_db_path(args.db), project, template, reset=args.reset)
    except (ValueError, LookupError, AdkError, json.JSONDecodeError) as error:
        raise SystemExit(f"falco seed: {error}") from error
    counts = ", ".join(f"{count} {kind}" for kind, count in report.items())
    print(f"Seeded project {project} from {args.template}: {counts}")


if __name__ == "__main__":
    main()
