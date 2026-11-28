"""Studio routes to start, list, inspect, cancel and stream (SSE) tag/train jobs."""

import asyncio
import json
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from falco.studio.deps import Project
from falco.studio.jobs import JobConflict, JobManager

SSE_POLL_SECONDS = 0.25
SSE_HEARTBEAT_SECONDS = 15.0

router = APIRouter()


class JobRequest(BaseModel):
    kind: str
    params: dict[str, Any] = Field(default_factory=dict)


def job_or_404(request: Request, project: str, job_id: str, include_lines: bool = False) -> dict:
    """A job of the project; another project's job is as unknown as a missing one."""
    try:
        job = request.app.state.jobs.get(job_id, include_lines=include_lines)
    except KeyError:
        job = None
    if job is None or job["project"] != project:
        raise HTTPException(status_code=404, detail=f"unknown job: {job_id}")
    return job


def sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


@router.post("/jobs")
def start_job(body: JobRequest, request: Request, project: Project):
    try:
        return request.app.state.jobs.start(body.kind, body.params, project=project)
    except JobConflict as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error


@router.get("/jobs")
def list_jobs(request: Request, project: Project):
    return request.app.state.jobs.list(project=project)


@router.get("/jobs/{job_id}")
def get_job(job_id: str, request: Request, project: Project, lines: bool = False):
    return job_or_404(request, project, job_id, include_lines=lines)


@router.post("/jobs/{job_id}/cancel")
def cancel_job(job_id: str, request: Request, project: Project):
    job_or_404(request, project, job_id)
    return request.app.state.jobs.cancel(job_id)


@router.get("/jobs/{job_id}/events")
async def job_events(job_id: str, request: Request, project: Project, offset: int = 0):
    job_or_404(request, project, job_id)
    jobs: JobManager = request.app.state.jobs

    async def stream():
        position = max(0, offset)
        idle = 0.0
        while True:
            chunk = jobs.read(job_id, position)
            for i, text in enumerate(chunk["lines"]):
                yield sse("line", {"offset": position + i, "text": text})
            for event in chunk["events"]:
                yield sse("event", event)
            position += len(chunk["lines"])
            if chunk["finished"]:
                yield sse("status", {"status": chunk["status"], "returncode": chunk["returncode"]})
                return
            if chunk["lines"]:
                idle = 0.0
            elif idle >= SSE_HEARTBEAT_SECONDS:
                idle = 0.0
                yield ": ping\n\n"
            if await request.is_disconnected():
                return
            await asyncio.sleep(SSE_POLL_SECONDS)
            idle += SSE_POLL_SECONDS

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
