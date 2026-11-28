"""Studio routes for metadata, dataset listings, question sets and labelled data summaries."""

from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from falco.labelling.tag import DEFAULT_MODELS
from falco.labelling.teachers import PROVIDERS
from falco.questions.schema import QUESTION_TYPES, validate_question
from falco.storage import repository as repo
from falco.studio.deps import DEFAULT_NAME, Project, database, named
from falco.studio.jobs import EFFORTS, defaults

SAMPLE_ROWS = 20

router = APIRouter()


class QuestionsBody(BaseModel):
    questions: dict[str, Any]


def question_errors(questions: dict) -> dict[str, str]:
    errors = {}
    for name, question in questions.items():
        if not isinstance(question, dict):
            errors[name] = "a question must be an object"
            continue
        try:
            validate_question(name, question)
        except ValueError as error:
            errors[name] = str(error)
    return errors


@router.get("/meta")
def meta():
    return {
        "providers": list(PROVIDERS),
        "default_models": DEFAULT_MODELS,
        "efforts": list(EFFORTS),
        "question_types": list(QUESTION_TYPES),
        "defaults": defaults(),
    }


@router.get("/datasets")
def datasets(request: Request, project: Project):
    """Every collection name per kind (questions, data, states, cases), for the UI pickers."""
    with database(request) as conn:
        return repo.all_names(conn, project)


@router.get("/datasets/summary")
def dataset_summaries(request: Request, project: Project):
    """The counts of every labelled dataset of the project in one call, for the dataset cards."""
    with database(request) as conn:
        return repo.dataset_summaries(conn, project)


@router.get("/questions")
def get_questions(request: Request, project: Project, set: str = DEFAULT_NAME):
    name = named(set)
    with database(request) as conn:
        questions = repo.load_question_set(conn, project, name)
    if not questions:
        raise HTTPException(status_code=404, detail=f"unknown question set: {name}")
    return {"set": name, "questions": questions}


@router.put("/questions")
def put_questions(body: QuestionsBody, request: Request, project: Project, set: str = DEFAULT_NAME):
    name = named(set)
    errors = question_errors(body.questions)
    if errors:
        raise HTTPException(status_code=400, detail=errors)
    with database(request) as conn:
        repo.save_question_set(conn, project, name, body.questions)
    return {"set": name, "questions": body.questions}


@router.get("/data")
def data_summary(request: Request, project: Project, dataset: str = DEFAULT_NAME):
    name = named(dataset)
    with database(request) as conn:
        return repo.summarize(conn, project, name, sample_size=SAMPLE_ROWS)
