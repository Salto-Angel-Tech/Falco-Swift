"""Step 4: manually inspect the trained model's predictions.

    falco evaluate --project acme --questions default --cases default

Runs every case of a case set (each one has a state and may carry an id) through the
classifier with a question set, and prints the predicted answers next to the state so
you can eyeball whether they make sense. Both sets live in one project (--project, else
FALCO_PROJECT, else "default") of the SQLite database (--db, else FALCO_DB, else falco.db);
a cases/ folder can be loaded with `falco db import cases`. --model is a model registered in
the project, a folder or an s3:// uri; without it the project's active model is used. Models
kept in S3 (FALCO_MODEL_STORE=s3) are fetched into the local cache first.
"""

import argparse
from pathlib import Path

from falco.storage import repository as repo
from falco.storage.db import connect, resolve_db_path
from falco.storage.model_store import ModelStoreError, fetch_ref
from falco.storage.project_args import add_project_flag, parse_with_project
from falco.storage.projects import resolve_model


def load_classifier(folder: str):
    """Load a trained model. Imported lazily: torch is heavy and tests replace this."""
    from falco.inference.model import Classifier

    return Classifier(folder)


def main(argv: list[str] | None = None):
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("--db", help="SQLite database (default: FALCO_DB or falco.db)")
    add_project_flag(ap)
    ap.add_argument("--model", help="model name or folder (default: the project's active one)")
    ap.add_argument("--questions", default=repo.DEFAULT_NAME, help="question set to ask")
    ap.add_argument("--cases", default=repo.DEFAULT_NAME, help="case set to run")
    args = parse_with_project(ap, argv)

    try:
        with connect(resolve_db_path(args.db)) as conn:
            questions = repo.load_question_set(conn, args.project, args.questions)
            if not questions:
                raise SystemExit(f"unknown question set {args.questions!r}")
            cases = repo.list_cases(conn, args.project, args.cases)
            if not cases:
                raise SystemExit(f"case set {args.cases!r} is empty or does not exist")
            ref = resolve_model(conn, args.project, args.model)
        model = fetch_ref(ref, Path.cwd())
    except (ValueError, LookupError, ModelStoreError) as error:
        raise SystemExit(str(error)) from error

    classifier = load_classifier(model)
    for case in cases:
        state = case["state"]
        result = classifier.prediction(state, questions)
        print(f"== {case['name']} ({case['id'] or '?'})")
        print(f"   {state}")
        for name, answer in result.items():
            if answer["type"] == "noul":
                verdict = "yes" if answer["noul"] >= 0.5 else "no"
                print(f"   - {name}: {verdict} (p={answer['noul']})")
            elif answer["type"] == "choice":
                print(f"   - {name}: {answer['choice']} (confidence={answer['confidence']})")
            else:
                print(f"   - {name}: score={answer['score']} (confidence={answer['confidence']})")
        print()


if __name__ == "__main__":
    main()
