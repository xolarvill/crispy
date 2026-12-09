"""REST API routes for Reusable Visual Assets & Dimension Cards KB."""
from __future__ import annotations

import json
import uuid
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.data.session import get_db
from app.schemas.boards import BoardBriefNode
from app.services.board_tools import BoardToolSession
from app.services.dimension_cards import (
    create_reusable_asset,
    delete_dimension_card,
    delete_reusable_asset,
    generate_blueprint_card,
    get_category_profile,
    get_reusable_asset,
    list_category_profiles,
    list_reusable_assets,
    seed_starter_reusable_assets,
    serialize_dimension_card,
    serialize_reusable_asset,
    update_reusable_asset,
    upsert_dimension_card,
)
from app.services.tasks import resolve_run_or_task

router = APIRouter(prefix="/reusable-assets", tags=["reusable-assets"])


class ReusableAssetCreateRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    workspace_project_id: str | None = Field(default=None, max_length=64)
    name: str = Field(min_length=1, max_length=160)
    slug: str = Field(default="", max_length=96)
    category: str = Field(default="product_object", max_length=48)
    description: str = Field(default="", max_length=4000)
    metric_spec: dict[str, Any] = Field(default_factory=dict)
    special_modifications: dict[str, Any] = Field(default_factory=dict)
    tags: list[str] = Field(default_factory=list, max_length=20)


class ReusableAssetUpdateRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    workspace_project_id: str | None = Field(default=None, max_length=64)
    name: str | None = Field(default=None, min_length=1, max_length=160)
    category: str | None = Field(default=None, max_length=48)
    description: str | None = Field(default=None, max_length=4000)
    metric_spec: dict[str, Any] | None = None
    special_modifications: dict[str, Any] | None = None
    tags: list[str] | None = Field(default=None, max_length=20)


class DimensionCardUpsertRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    card_id: str | None = None
    axis: str = Field(min_length=1, max_length=64)
    label: str = Field(default="", max_length=128)
    status: str = Field(default="raw", max_length=24)
    uri: str | None = Field(default=None, max_length=1024)
    local_path: str | None = Field(default=None, max_length=1024)
    data_uri: str | None = None
    source_uri: str = Field(default="", max_length=1024)
    prompt_used: str = Field(default="", max_length=16000)
    metric_spec: dict[str, Any] = Field(default_factory=dict)
    category_overrides: dict[str, Any] = Field(default_factory=dict)
    sort_order: int | None = None
    allow_duplicate: bool = False


class BlueprintRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    metric_spec: dict[str, Any] | None = None
    label: str = Field(default="", max_length=128)


class AttachToTaskRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    board_id: str | None = None
    pin_images: bool = True
    actor: str = Field(default="human", max_length=128)


def _compact_metric_text(metric_spec: dict[str, Any]) -> str:
    parts = [f"{k}={v}" for k, v in metric_spec.items() if v not in (None, "", [])]
    return ", ".join(parts)[:480]


def _compact_special_mod_text(mods: dict[str, Any]) -> str:
    parts = [
        f"{k}: {str(v).strip()}"
        for k in ("preserve_details", "avoid", "wash_notes")
        if (v := mods.get(k))
    ]
    return " | ".join(parts)[:480]


class SeedExamplesRequest(BaseModel):
    workspace_project_id: str | None = "example"


@router.get("/categories")
def get_categories() -> dict[str, Any]:
    return {"categories": list_category_profiles()}


@router.post("/seed-examples")
def post_seed_examples(
    payload: SeedExamplesRequest | None = None,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    rows = seed_starter_reusable_assets(
        db,
        workspace_project_id=payload.workspace_project_id if payload else "example",
    )
    db.commit()
    return {"assets": [serialize_reusable_asset(row) for row in rows]}


@router.get("")
def get_reusable_assets(
    workspace_project_id: str | None = Query(default=None),
    include_shared: bool = Query(default=True),
    category: str | None = Query(default=None),
    q: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    rows = list_reusable_assets(
        db,
        workspace_project_id=workspace_project_id,
        include_shared=include_shared,
        category=category,
        query=q,
    )
    return {
        "assets": [serialize_reusable_asset(r) for r in rows],
        "categories": list_category_profiles(),
    }


@router.post("", status_code=201)
def post_reusable_asset(
    payload: ReusableAssetCreateRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        row = create_reusable_asset(db, payload.model_dump())
        db.commit()
        db.refresh(row)
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return serialize_reusable_asset(row)


@router.get("/{asset_id}")
def get_reusable_asset_detail(
    asset_id: str,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = get_reusable_asset(db, asset_id)
    if row is None:
        raise HTTPException(status_code=404, detail="reusable asset not found")
    return serialize_reusable_asset(row)


@router.patch("/{asset_id}")
def patch_reusable_asset(
    asset_id: str,
    payload: ReusableAssetUpdateRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        row = update_reusable_asset(db, asset_id, payload.model_dump(exclude_unset=True))
        if row is None:
            raise HTTPException(status_code=404, detail="reusable asset not found")
        db.commit()
        db.refresh(row)
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return serialize_reusable_asset(row)


@router.delete("/{asset_id}")
def remove_reusable_asset(
    asset_id: str,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    deleted = delete_reusable_asset(db, asset_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="reusable asset not found")
    db.commit()
    return {"ok": True, "deleted": asset_id}


@router.post("/{asset_id}/cards")
def upsert_card(
    asset_id: str,
    payload: DimensionCardUpsertRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        card = upsert_dimension_card(db, asset_id, payload.model_dump(exclude_unset=True))
        db.commit()
        asset = get_reusable_asset(db, asset_id)
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "card": serialize_dimension_card(card),
        "asset": serialize_reusable_asset(asset) if asset else None,
    }


@router.post("/{asset_id}/cards/upload")
async def upload_card_image(
    asset_id: str,
    axis: str = Form(...),
    label: str = Form(""),
    status: str = Form("raw"),
    metric_spec_json: str = Form("{}"),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    raw = await file.read()
    try:
        metric_spec = json.loads(metric_spec_json) if metric_spec_json.strip() else {}
        if not isinstance(metric_spec, dict):
            metric_spec = {}
    except json.JSONDecodeError:
        metric_spec = {}

    try:
        card = upsert_dimension_card(
            db,
            asset_id,
            {
                "axis": axis,
                "label": label,
                "status": status,
                "image_bytes": raw,
                "filename": file.filename or f"{axis}.png",
                "metric_spec": metric_spec,
            },
        )
        db.commit()
        asset = get_reusable_asset(db, asset_id)
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "card": serialize_dimension_card(card),
        "asset": serialize_reusable_asset(asset) if asset else None,
    }


@router.delete("/{asset_id}/cards/{card_id}")
def remove_card(
    asset_id: str,
    card_id: str,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    deleted = delete_dimension_card(db, asset_id, card_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="dimension card not found")
    db.commit()
    asset = get_reusable_asset(db, asset_id)
    return {
        "ok": True,
        "deleted": card_id,
        "asset": serialize_reusable_asset(asset) if asset else None,
    }


@router.post("/{asset_id}/blueprint")
def create_asset_blueprint(
    asset_id: str,
    payload: BlueprintRequest | None = None,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    body = payload or BlueprintRequest()
    try:
        card, rendered = generate_blueprint_card(
            db,
            asset_id,
            metric_spec=body.metric_spec,
            label=body.label,
        )
        db.commit()
        asset = get_reusable_asset(db, asset_id)
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "card": serialize_dimension_card(card),
        "rendered": rendered,
        "asset": serialize_reusable_asset(asset) if asset else None,
    }


@router.post("/{asset_id}/attach-to-task/{task_ref}")
def attach_to_task(
    asset_id: str,
    task_ref: str,
    payload: AttachToTaskRequest | None = None,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    asset = get_reusable_asset(db, asset_id)
    if asset is None:
        raise HTTPException(status_code=404, detail="reusable asset not found")
    run = resolve_run_or_task(db, task_ref)
    if run is None:
        raise HTTPException(status_code=404, detail="task not found")

    opts = payload or AttachToTaskRequest()
    serialized = serialize_reusable_asset(asset)
    profile = get_category_profile(asset.category)

    session = BoardToolSession(
        db,
        run,
        board_id=opts.board_id,
        actor=opts.actor or "human",
        stage_task_id=f"kb-{uuid.uuid4().hex[:8]}",
    )

    pinned_items: list[dict[str, Any]] = []
    if opts.pin_images:
        existing_uris = {
            item.uri for item in session.scene.items if getattr(item, "type", None) == "asset"
        }
        to_pin = [
            {
                "uri": card["uri"],
                "role": "reference",
                "caption": f"{asset.name} · {card['label'] or card['axis']}",
            }
            for card in serialized["cards"]
            if card.get("uri") and card["uri"] not in existing_uris
        ]
        if to_pin:
            pin_res = session.execute("place_assets", {"items": to_pin[:6], "layout": "row"})
            if pin_res.ok:
                pinned_items = list(pin_res.data.get("nodes") or [])

    fields: list[dict[str, str]] = [
        {"label": "Category", "value": asset.category},
        {"label": "Asset ID", "value": asset.id},
        {"label": "Asset Name", "value": asset.name[:120]},
        {"label": "Metric Spec", "value": _compact_metric_text(serialized["metric_spec"])},
        {"label": "Special Modification", "value": _compact_special_mod_text(serialized["special_modifications"])},
    ]
    cards_by_axis = {card["axis"]: card for card in serialized["cards"]}
    seen_axes: set[str] = set()
    for slot in profile.get("default_slots", []):
        axis = slot["axis"]
        seen_axes.add(axis)
        card = cards_by_axis.get(axis)
        status_val = card["status"] if card else "raw"
        uri_val = card["uri"] if card else ""
        label_val = (card["label"] if card else slot["label_en"])[:80]
        fields.append({"label": f"Slot: {axis}", "value": f"{status_val} | {uri_val} | {label_val}"[:500]})
    for card in serialized["cards"]:
        axis = card["axis"]
        if axis in seen_axes:
            continue
        seen_axes.add(axis)
        fields.append(
            {
                "label": f"Slot: {axis}",
                "value": f"{card['status']} | {card['uri']} | {card['label']}"[:500],
            }
        )

    existing_lock = next(
        (
            item
            for item in session.scene.items
            if isinstance(item, BoardBriefNode)
            and item.section == "asset_lock"
            and any(f.label.lower() == "asset id" and f.value == asset.id for f in item.fields)
        ),
        None,
    )
    if existing_lock is not None and existing_lock.created_by == session.actor:
        brief_res = session.execute(
            "update_brief_card",
            {
                "node_id": existing_lock.id,
                "title": f"Asset Lock · {asset.name}"[:120],
                "body": serialized["special_modifications"].get("anti_bleed_clause", "")[:2000],
                "fields": fields[:20],
            },
        )
    else:
        brief_res = session.execute(
            "create_brief_card",
            {
                "section": "asset_lock",
                "title": f"Asset Lock · {asset.name}"[:120],
                "body": serialized["special_modifications"].get("anti_bleed_clause", "")[:2000],
                "fields": fields[:20],
            },
        )
    if not brief_res.ok:
        db.rollback()
        raise HTTPException(status_code=400, detail=brief_res.error)

    board = session.commit(summary=f"Attach reusable asset {asset.name}")
    db.commit()
    return {
        "ok": True,
        "run_id": run.id,
        "task_code": run.task_code or run.id,
        "board_id": board.id if board else session.board_id,
        "revision": int(board.revision) if board else 0,
        "brief_node_id": brief_res.data.get("node_id"),
        "pinned": pinned_items,
        "assembly": serialized["assembly"],
    }
