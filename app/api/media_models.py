"""REST API routes for AIGC preferences, trust scorecard, artifact ingestion, and work orders."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.data.models import PipelineRun
from app.data.session import get_db
from app.services.media_generation import (
    cancel_generation_request,
    claim_generation_request,
    create_engine_preference,
    create_generation_request,
    delete_engine_preference,
    get_aigc_preferences_overview,
    get_model_trust_scorecard,
    ingest_run_artifact,
    ingest_run_image,
    list_generation_requests,
    reassign_generation_request,
    record_artifact_trust_vote,
    serialize_engine_preference,
    serialize_generation_request,
    serialize_modality_preference,
    set_modality_preference,
    update_engine_preference,
)
from app.services.tasks import resolve_run_or_task

router = APIRouter()


class IngestRunImageRequest(BaseModel):
    local_path: str | None = None
    data_uri: str | None = None
    image_url: str | None = None
    filename_hint: str | None = None
    prompt: str = ""
    generation_tier: Literal["harness_native", "external_gateway", "builtin", "unknown"] = "harness_native"
    generator_actor: str = "external_agent"
    model_profile_id: str | None = None
    model_profile_name: str | None = None
    provider_name: str | None = None
    provider_protocol: str | None = None
    model_name: str | None = None
    reference_uris: list[str] = Field(default_factory=list)
    source_asset_uri: str | None = None
    caption: str | None = None
    role: str = "output"
    pin_to_board: bool = True
    board_id: str | None = None
    link_from: str | None = None
    fulfills_request_id: str | None = None


class GenerationRequestCreate(BaseModel):
    prompt: str = Field(min_length=1)
    modality: str = Field(default="image", max_length=64)
    request_kind: Literal["redraw", "generate"] = "redraw"
    source_asset_uri: str | None = None
    source_asset_id: str | None = None
    board_id: str | None = None
    size: str | None = None
    reference_uris: list[str] = Field(default_factory=list)
    preferred_actor: str | None = None
    preferred_engine: str | None = None
    preferred_model: str | None = None
    allow_any_actor: bool = False
    pin_to_board: bool = True
    link_from: str | None = None
    metadata: dict = Field(default_factory=dict)


class AigcEngineCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    modality: str = Field(default="image", max_length=64)
    channel: str = Field(default="web_manual", max_length=64)
    engine_hint: str = Field(default="", max_length=128)
    model_label: str = Field(default="", max_length=128)
    web_url: str = Field(default="", max_length=512)
    notes: str = Field(default="", max_length=2000)
    workspace_project_id: str | None = Field(default=None, max_length=64)
    enabled: bool = True
    is_default: bool = False


class AigcEngineUpdateRequest(BaseModel):
    name: str | None = Field(default=None, max_length=128)
    modality: str | None = Field(default=None, max_length=64)
    channel: str | None = Field(default=None, max_length=64)
    engine_hint: str | None = Field(default=None, max_length=128)
    model_label: str | None = Field(default=None, max_length=128)
    web_url: str | None = Field(default=None, max_length=512)
    notes: str | None = Field(default=None, max_length=2000)
    enabled: bool | None = None
    is_default: bool | None = None


class AigcModalityPreferenceUpdateRequest(BaseModel):
    workspace_project_id: str | None = Field(default=None, max_length=64)
    mode: Literal["auto", "preferred"] = "auto"
    preferred_engine: str | None = Field(default=None, max_length=128)
    preferred_model: str | None = Field(default=None, max_length=128)
    notes: str | None = Field(default=None, max_length=2000)


class IngestArtifactRequest(BaseModel):
    local_path: str | None = None
    data_uri: str | None = None
    source_url: str | None = None
    mime_type: str | None = None
    modality: str | None = None
    filename_hint: str | None = None
    prompt: str = ""
    engine: str | None = None
    model_label: str | None = None
    recipe: dict = Field(default_factory=dict)
    derived_from: list[str] = Field(default_factory=list)
    generation_tier: Literal["harness_native", "external_gateway", "builtin", "unknown"] = "harness_native"
    generator_actor: str = "external_agent"
    reference_uris: list[str] = Field(default_factory=list)
    source_asset_uri: str | None = None
    caption: str | None = None
    role: str = "output"
    pin_to_board: bool = True
    board_id: str | None = None
    link_from: str | None = None
    fulfills_request_id: str | None = None


class ArtifactTrustVoteRequest(BaseModel):
    artifact_uri: str = Field(min_length=1)
    verdict: Literal["approved", "needs_redraw"]
    artifact_id: str | None = None
    note: str = ""


class GenerationRequestClaim(BaseModel):
    actor: str = Field(min_length=1, max_length=128)
    force: bool = False


class GenerationRequestReassign(BaseModel):
    preferred_actor: str | None = Field(default=None, max_length=128)
    preferred_engine: str | None = Field(default=None, max_length=128)
    preferred_model: str | None = Field(default=None, max_length=128)
    allow_any_actor: bool = False


def _run_or_404(db: Session, run_id: str) -> PipelineRun:
    run = resolve_run_or_task(db, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="Run not found")
    return run


@router.post("/runs/{run_id}/media/ingest")
def ingest_run_image_route(
    run_id: str,
    payload: IngestRunImageRequest,
    db: Session = Depends(get_db),
) -> dict:
    run = _run_or_404(db, run_id)
    try:
        result = ingest_run_image(db, run.id, **payload.model_dump())
        db.commit()
        return result
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/runs/{run_id}/generation-requests")
def list_run_generation_requests_route(
    run_id: str,
    status: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> list[dict]:
    run = _run_or_404(db, run_id)
    rows = list_generation_requests(db, run_id=run.id, status=status)
    return [serialize_generation_request(row) for row in rows]


@router.post("/runs/{run_id}/generation-requests")
def create_run_generation_request_route(
    run_id: str,
    payload: GenerationRequestCreate,
    db: Session = Depends(get_db),
) -> dict:
    run = _run_or_404(db, run_id)
    try:
        result = create_generation_request(db, run.id, **payload.model_dump())
        db.commit()
        return result
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/generation-requests")
def list_generation_requests_route(
    run_id: str | None = Query(default=None),
    status: str | None = Query(default=None),
    actor: str | None = Query(default=None),
    include_unassigned: bool = Query(default=True),
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
) -> list[dict]:
    rows = list_generation_requests(
        db,
        run_id=run_id,
        status=status,
        actor=actor,
        include_unassigned=include_unassigned,
        limit=limit,
    )
    return [serialize_generation_request(row) for row in rows]


@router.post("/generation-requests/{request_id}/claim")
def claim_generation_request_route(
    request_id: str,
    payload: GenerationRequestClaim,
    db: Session = Depends(get_db),
) -> dict:
    try:
        row = claim_generation_request(db, request_id, actor=payload.actor, force=payload.force)
        db.commit()
        db.refresh(row)
        return serialize_generation_request(row)
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/generation-requests/{request_id}/reassign")
def reassign_generation_request_route(
    request_id: str,
    payload: GenerationRequestReassign,
    db: Session = Depends(get_db),
) -> dict:
    try:
        result = reassign_generation_request(db, request_id, **payload.model_dump())
        db.commit()
        return result
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/generation-requests/{request_id}/cancel")
def cancel_generation_request_route(
    request_id: str,
    db: Session = Depends(get_db),
) -> dict:
    try:
        row = cancel_generation_request(db, request_id)
        db.commit()
        db.refresh(row)
        return serialize_generation_request(row)
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/aigc/preferences")
def get_aigc_preferences_route(
    workspace_project_id: str | None = Query(default=None),
    modality: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> dict:
    return get_aigc_preferences_overview(
        db,
        workspace_project_id=workspace_project_id,
        modality=modality,
    )


@router.post("/aigc/engines")
def create_aigc_engine_route(
    payload: AigcEngineCreateRequest,
    db: Session = Depends(get_db),
) -> dict:
    try:
        row = create_engine_preference(db, **payload.model_dump())
        db.commit()
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    db.refresh(row)
    return serialize_engine_preference(row)


@router.patch("/aigc/engines/{engine_id}")
def update_aigc_engine_route(
    engine_id: str,
    payload: AigcEngineUpdateRequest,
    db: Session = Depends(get_db),
) -> dict:
    try:
        row = update_engine_preference(db, engine_id, **payload.model_dump(exclude_unset=True))
        db.commit()
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    db.refresh(row)
    return serialize_engine_preference(row)


@router.delete("/aigc/engines/{engine_id}")
def delete_aigc_engine_route(engine_id: str, db: Session = Depends(get_db)) -> dict:
    try:
        delete_engine_preference(db, engine_id)
        db.commit()
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"ok": True, "id": engine_id}


@router.put("/aigc/modality-preferences/{modality}")
def update_aigc_modality_preference_route(
    modality: str,
    payload: AigcModalityPreferenceUpdateRequest,
    db: Session = Depends(get_db),
) -> dict:
    try:
        row = set_modality_preference(
            db,
            modality,
            workspace_project_id=payload.workspace_project_id,
            mode=payload.mode,
            preferred_engine=payload.preferred_engine,
            preferred_model=payload.preferred_model,
            notes=payload.notes,
        )
        db.commit()
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    db.refresh(row)
    return serialize_modality_preference(row)


@router.post("/runs/{run_id}/artifacts/ingest")
def ingest_run_artifact_route(
    run_id: str,
    payload: IngestArtifactRequest,
    db: Session = Depends(get_db),
) -> dict:
    run = _run_or_404(db, run_id)
    try:
        result = ingest_run_artifact(db, run.id, **payload.model_dump())
        db.commit()
        return result
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/runs/{run_id}/artifacts/upload")
async def upload_run_artifact_route(
    run_id: str,
    file: UploadFile = File(...),
    fulfills_request_id: str | None = Form(default=None),
    source_asset_uri: str | None = Form(default=None),
    modality: str | None = Form(default=None),
    engine: str = Form(default="human:handoff"),
    model_label: str | None = Form(default=None),
    prompt: str = Form(default=""),
    caption: str | None = Form(default=None),
    role: str = Form(default="output"),
    pin_to_board: bool = Form(default=True),
    board_id: str | None = Form(default=None),
    link_from: str | None = Form(default=None),
    db: Session = Depends(get_db),
) -> dict:
    run = _run_or_404(db, run_id)
    raw = await file.read()
    try:
        result = ingest_run_artifact(
            db,
            run.id,
            raw_bytes=raw,
            mime_type=file.content_type,
            modality=modality,
            filename_hint=file.filename or "upload.bin",
            prompt=prompt,
            engine=engine,
            model_label=model_label,
            generation_tier="unknown",
            generator_actor="human",
            source_asset_uri=source_asset_uri,
            caption=caption,
            role=role,
            pin_to_board=pin_to_board,
            board_id=board_id,
            link_from=link_from,
            fulfills_request_id=fulfills_request_id,
        )
        db.commit()
        return result
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/runs/{run_id}/artifacts/trust")
def record_artifact_trust_vote_route(
    run_id: str,
    payload: ArtifactTrustVoteRequest,
    db: Session = Depends(get_db),
) -> dict:
    run = _run_or_404(db, run_id)
    try:
        result = record_artifact_trust_vote(
            db,
            run.id,
            artifact_uri=payload.artifact_uri,
            verdict=payload.verdict,
            artifact_id=payload.artifact_id,
            note=payload.note,
        )
        db.commit()
        return result
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/aigc/trust-scorecard")
def get_aigc_trust_scorecard_route(
    workspace_project_id: str | None = Query(default=None),
    modality: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> dict:
    rows = get_model_trust_scorecard(
        db,
        workspace_project_id=workspace_project_id,
        modality=modality,
    )
    return {"rows": rows}
