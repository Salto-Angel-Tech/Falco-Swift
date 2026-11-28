"""Studio routes for evaluation case sets and running them through the loaded model."""

from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from falco.storage import repository as repo
from falco.studio.deps import DEFAULT_NAME, Project, active_classifier, database, hooks, named

router = APIRouter()


class CaseBody(BaseModel):
    id: str | None = None
    state: Any


class EvaluateRequest(BaseModel):
    cases_set: str = DEFAULT_NAME
    question_set: str = DEFAULT_NAME
    case_names: list[str] | None = Field(
        default=None, description="evaluate only these cases (default: the whole set)"
    )


@router.get("/cases")
def list_cases(request: Request, project: Project, set: str = DEFAULT_NAME):
    case_set = named(set)
    with database(request) as conn:
        return repo.list_cases(conn, project, case_set)


@router.put("/cases/{name}")
def put_case(
    name: str, body: CaseBody, request: Request, project: Project, set: str = DEFAULT_NAME
):
    case_set, name = named(set), named(name)
    if body.state is None:
        raise HTTPException(status_code=400, detail="state is required")
    with database(request) as conn:
        repo.save_case(conn, project, case_set, name, body.state, body.id)
    return {"name": name, "id": body.id, "state": body.state}


@router.delete("/cases/{name}")
def delete_case(name: str, request: Request, project: Project, set: str = DEFAULT_NAME):
    case_set, name = named(set), named(name)
    with database(request) as conn:
        if not repo.delete_case(conn, project, case_set, name):
            raise HTTPException(status_code=404, detail=f"unknown case: {name}")
    return {"deleted": name}


@router.post("/evaluate")
def evaluate(body: EvaluateRequest, request: Request, project: Project):
    classifier = active_classifier(request, project)
    question_set, cases_set = named(body.question_set), named(body.cases_set)
    with database(request) as conn:
        questions = repo.load_question_set(conn, project, question_set)
        cases = repo.list_cases(conn, project, cases_set)
    if not questions:
        raise HTTPException(status_code=400, detail=f"unknown question set: {question_set}")
    if body.case_names is not None:
        wanted = set(body.case_names)
        missing = sorted(wanted - {case["name"] for case in cases})
        if missing:
            raise HTTPException(
                status_code=404, detail=f"unknown cases in set {cases_set}: {missing}"
            )
        cases = [case for case in cases if case["name"] in wanted]

    check_limits = hooks().check_limits
    results = []
    for case in cases:
        entry = {**case, "result": None, "error": None}
        try:
            check_limits(case["state"], questions)
            entry["result"] = classifier.prediction(case["state"], questions)
        except (ValueError, KeyError) as error:
            entry["error"] = str(error)
        results.append(entry)
    return results
