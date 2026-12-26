"""REST API routes for the editable Inspiration Library ("灵感库")."""
from __future__ import annotations

from pathlib import Path
from typing import Literal
import zipfile

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.data.session import get_db
from app.services.inspiration_import import MAX_BATCH_ITEMS, resolve_social_urls
from app.services.inspiration_sync import (
    export_inspirations_bundle,
    export_inspirations_zip,
    import_inspirations_bundle,
    import_inspirations_zip,
    sync_inspirations_folder,
)
from app.services.inspirations import (
    InspirationValidationError,
    batch_create_inspirations,
    create_inspiration,
    delete_inspiration,
    list_inspirations,
    reset_default_inspirations,
    save_inspiration_upload,
    serialize_inspiration,
    update_inspiration,
)

router = APIRouter(prefix="/inspirations", tags=["inspirations"])


class InspirationMediaEntry(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    media_type: Literal["image", "video"] = "image"
    media_url: str = Field(min_length=1, max_length=1024)
    poster_url: str = Field(default="", max_length=1024)


class InspirationCreateRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    title: str = Field(min_length=1, max_length=160)
    media_type: Literal["image", "video"] = "image"
    media_url: str = Field(default="", max_length=1024)
    poster_url: str = Field(default="", max_length=1024)
    media_items: list[InspirationMediaEntry] | None = Field(default=None, max_length=20)
    prompt: str = Field(default="", max_length=32000)
    category: str = Field(default="general", min_length=1, max_length=64)
    tags: list[str] = Field(default_factory=list, max_length=20)
    credit_name: str = Field(default="", max_length=160)
    model: str = Field(default="", max_length=160)
    credit_url: str = Field(default="", max_length=1024)
    notes: str = Field(default="", max_length=2000)
    sort_order: int = 0


class InspirationUpdateRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    title: str | None = Field(default=None, min_length=1, max_length=160)
    media_type: Literal["image", "video"] | None = None
    media_url: str | None = Field(default=None, max_length=1024)
    poster_url: str | None = Field(default=None, max_length=1024)
    media_items: list[InspirationMediaEntry] | None = Field(default=None, max_length=20)
    prompt: str | None = Field(default=None, max_length=32000)
    category: str | None = Field(default=None, min_length=1, max_length=64)
    tags: list[str] | None = Field(default=None, max_length=20)
    credit_name: str | None = Field(default=None, max_length=160)
    model: str | None = Field(default=None, max_length=160)
    credit_url: str | None = Field(default=None, max_length=1024)
    notes: str | None = Field(default=None, max_length=2000)
    sort_order: int | None = None


class InspirationBatchMediaInput(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    media_url: str | None = Field(default=None, max_length=1024)
    local_path: str | None = Field(default=None, max_length=1024)
    data_uri: str | None = None
    media_type: Literal["image", "video"] | None = None
    poster_url: str | None = Field(default=None, max_length=1024)
    poster_local_path: str | None = Field(default=None, max_length=1024)


class InspirationBatchItemRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    source_url: str | None = Field(default=None, max_length=1024)
    title: str | None = Field(default=None, max_length=160)
    media_type: Literal["image", "video"] | None = None
    media_url: str | None = Field(default=None, max_length=1024)
    local_path: str | None = Field(default=None, max_length=1024)
    data_uri: str | None = None
    poster_url: str | None = Field(default=None, max_length=1024)
    poster_local_path: str | None = Field(default=None, max_length=1024)
    media_items: list[InspirationBatchMediaInput] | None = Field(default=None, max_length=20)
    prompt: str = Field(default="", max_length=32000)
    category: str = Field(default="general", min_length=1, max_length=64)
    tags: list[str] = Field(default_factory=list, max_length=20)
    credit_name: str = Field(default="", max_length=160)
    model: str = Field(default="", max_length=160)
    credit_url: str = Field(default="", max_length=1024)
    notes: str = Field(default="", max_length=2000)
    sort_order: int = 0
    download_media: bool | None = None


class InspirationBatchCreateRequest(BaseModel):
    items: list[InspirationBatchItemRequest] = Field(min_length=1, max_length=MAX_BATCH_ITEMS)
    download_media: bool = True
    skip_duplicates: bool = True
    continue_on_error: bool = True
    concurrency: int = Field(default=3, ge=1, le=8)
    request_delay_ms: int = Field(default=200, ge=0, le=5000)


class ResolveSocialUrlsRequest(BaseModel):
    urls: list[str] = Field(min_length=1, max_length=MAX_BATCH_ITEMS)
    concurrency: int = Field(default=2, ge=1, le=4)
    request_delay_ms: int = Field(default=600, ge=0, le=5000)


class InspirationFolderSyncRequest(BaseModel):
    folder_path: str = Field(min_length=1, max_length=1024)
    direction: Literal["export", "import", "sync"] = "sync"
    conflict_strategy: Literal["update_newer", "skip", "overwrite"] = "update_newer"
    merge_existing: bool = True


@router.get("")
def get_inspirations(
    category: str | None = Query(default=None),
    media_type: str | None = Query(default=None),
    q: str | None = Query(default=None),
    include_hidden: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> dict:
    return list_inspirations(
        db,
        category=category,
        media_type=media_type,
        q=q,
        include_hidden=include_hidden,
    )


@router.post("", status_code=201)
def post_inspiration(
    payload: InspirationCreateRequest,
    db: Session = Depends(get_db),
) -> dict:
    try:
        row = create_inspiration(db, payload.model_dump())
    except InspirationValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return serialize_inspiration(row)


@router.patch("/{item_id}")
def patch_inspiration(
    item_id: str,
    payload: InspirationUpdateRequest,
    db: Session = Depends(get_db),
) -> dict:
    updates = payload.model_dump(exclude_unset=True)
    try:
        row = update_inspiration(db, item_id, updates)
    except InspirationValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if row is None:
        raise HTTPException(status_code=404, detail="inspiration item not found")
    return serialize_inspiration(row)


@router.delete("/{item_id}")
def remove_inspiration(
    item_id: str,
    db: Session = Depends(get_db),
) -> dict:
    result = delete_inspiration(db, item_id)
    if result is None:
        raise HTTPException(status_code=404, detail="inspiration item not found")
    return result


@router.post("/batch", status_code=201)
def post_inspirations_batch(
    payload: InspirationBatchCreateRequest,
    db: Session = Depends(get_db),
) -> dict:
    try:
        return batch_create_inspirations(
            db,
            [item.model_dump() for item in payload.items],
            download_media=payload.download_media,
            skip_duplicates=payload.skip_duplicates,
            continue_on_error=payload.continue_on_error,
            concurrency=payload.concurrency,
            request_delay_ms=payload.request_delay_ms,
        )
    except InspirationValidationError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/resolve-urls")
def post_resolve_social_urls(
    payload: ResolveSocialUrlsRequest,
    db: Session = Depends(get_db),
) -> dict:
    try:
        return resolve_social_urls(
            db,
            payload.urls,
            concurrency=payload.concurrency,
            request_delay_ms=payload.request_delay_ms,
        )
    except (InspirationValidationError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/export")
def get_export_inspirations(
    category: str | None = Query(default=None),
    include_hidden: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> Response:
    try:
        zip_bytes, _summary = export_inspirations_zip(
            db,
            category=category,
            include_hidden=include_hidden,
        )
    except InspirationValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return Response(
        content=zip_bytes or b"",
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="crispy-inspirations.zip"'},
    )


@router.post("/import-bundle")
async def post_import_inspirations_bundle(
    file: UploadFile = File(...),
    conflict_strategy: Literal["update_newer", "skip", "overwrite"] = Query(default="update_newer"),
    db: Session = Depends(get_db),
) -> dict:
    content = await file.read()
    try:
        return import_inspirations_zip(db, content, conflict_strategy=conflict_strategy)
    except (InspirationValidationError, zipfile.BadZipFile) as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/sync-folder")
def post_sync_inspirations_folder(
    payload: InspirationFolderSyncRequest,
    db: Session = Depends(get_db),
) -> dict:
    folder = Path(payload.folder_path)
    try:
        if payload.direction == "export":
            return export_inspirations_bundle(
                db,
                folder,
                merge_existing=payload.merge_existing,
            )
        if payload.direction == "import":
            return import_inspirations_bundle(
                db,
                folder,
                conflict_strategy=payload.conflict_strategy,
            )
        return sync_inspirations_folder(
            db,
            folder,
            conflict_strategy=payload.conflict_strategy,
        )
    except (InspirationValidationError, OSError, ValueError) as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/reset-defaults")
def post_reset_default_inspirations(db: Session = Depends(get_db)) -> dict:
    return reset_default_inspirations(db)


@router.post("/upload")
async def upload_inspiration_media(file: UploadFile = File(...)) -> dict:
    content = await file.read()
    try:
        return save_inspiration_upload(
            filename=file.filename,
            content=content,
            content_type=file.content_type,
        )
    except InspirationValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
