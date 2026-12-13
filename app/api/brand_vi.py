"""REST API routes for Brand VI (Visual Identity) guidance."""
from __future__ import annotations

import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.data.models import GmMemory
from app.data.session import get_db
from app.schemas.boards import BoardBriefNode
from app.services.board_tools import BoardToolSession
from app.services.brand_vi import (
    activate_brand_vi,
    add_brand_vi_media,
    create_brand_vi,
    delete_brand_vi,
    detect_brand_vi_conflicts,
    get_brand_vi,
    list_brand_vis,
    remove_brand_vi_media,
    render_brand_vi_markdown,
    serialize_brand_vi,
    update_brand_vi,
)
from app.services.projects import get_active_project_id, load_project_manifest, project_dir_from_id
from app.services.tasks import create_harness_task, resolve_run_or_task, serialize_task_summary

router = APIRouter(prefix="/brand-vi", tags=["brand-vi"])

_RASTER_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}


class BrandViCreateRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    workspace_project_id: str | None = Field(default=None, max_length=64)
    name: str = Field(min_length=1, max_length=160)
    status: str = Field(default="draft", max_length=24)
    scope: str = Field(default="primary", max_length=32)
    scope_label: str = Field(default="", max_length=128)
    source_mode: str = Field(default="manual", max_length=24)
    source_task_code: str | None = Field(default=None, max_length=32)
    summary: str = Field(default="", max_length=1000)
    guide: dict[str, Any] = Field(default_factory=dict)
    archive_conflicting: bool = False


class BrandViUpdateRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    workspace_project_id: str | None = Field(default=None, max_length=64)
    name: str | None = Field(default=None, min_length=1, max_length=160)
    status: str | None = Field(default=None, max_length=24)
    scope: str | None = Field(default=None, max_length=32)
    scope_label: str | None = Field(default=None, max_length=128)
    source_mode: str | None = Field(default=None, max_length=24)
    source_task_code: str | None = Field(default=None, max_length=32)
    summary: str | None = Field(default=None, max_length=1000)
    guide: dict[str, Any] | None = None
    archive_conflicting: bool = False


class BrandViActivateRequest(BaseModel):
    archive_conflicting: bool = True


class BrandViCoCreateRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    workspace_project_id: str | None = Field(default=None, max_length=64)
    brand_name: str = Field(default="", max_length=160)
    goal: str = Field(default="", max_length=2000)


class AttachViToTaskRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    board_id: str | None = None
    pin_images: bool = True
    actor: str = Field(default="human", max_length=128)


def _list_response(
    db: Session,
    *,
    workspace_project_id: str | None,
    include_shared: bool = True,
    status: str | None = None,
    scope: str | None = None,
    query: str | None = None,
) -> dict[str, Any]:
    all_scope_rows = list_brand_vis(
        db,
        workspace_project_id=workspace_project_id,
        include_shared=include_shared,
    )
    conflicts = detect_brand_vi_conflicts(all_scope_rows)

    filtered = list_brand_vis(
        db,
        workspace_project_id=workspace_project_id,
        include_shared=include_shared,
        status=status,
        scope=scope,
        query=query,
    )
    active_primary = next(
        (
            r.id
            for r in all_scope_rows
            if r.status == "active"
            and r.scope == "primary"
            and (not workspace_project_id or r.workspace_project_id == workspace_project_id)
        ),
        None,
    ) or next(
        (r.id for r in all_scope_rows if r.status == "active" and r.scope == "primary"),
        None,
    )
    return {
        "items": [serialize_brand_vi(r) for r in filtered],
        "active_primary_id": active_primary,
        "conflicts": conflicts,
    }


def _conflicts_for_item(db: Session, row) -> list[dict[str, Any]]:
    peers = list_brand_vis(
        db,
        workspace_project_id=row.workspace_project_id,
        include_shared=False,
    )
    return [
        c
        for c in detect_brand_vi_conflicts(peers)
        if row.id in c["vi_ids"]
    ]


@router.get("")
def get_brand_vi_list(
    workspace_project_id: str | None = Query(default=None),
    include_shared: bool = Query(default=True),
    status: str | None = Query(default=None),
    scope: str | None = Query(default=None),
    q: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        return _list_response(
            db,
            workspace_project_id=workspace_project_id,
            include_shared=include_shared,
            status=status,
            scope=scope,
            query=q,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("", status_code=201)
def post_brand_vi(
    payload: BrandViCreateRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        row = create_brand_vi(
            db,
            payload.model_dump(exclude={"archive_conflicting"}),
            archive_conflicting=payload.archive_conflicting,
        )
        db.commit()
        db.refresh(row)
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "item": serialize_brand_vi(row),
        "conflicts": _conflicts_for_item(db, row),
    }


@router.post("/co-create-task", status_code=201)
def post_co_create_task(
    payload: BrandViCoCreateRequest | None = None,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    body = payload or BrandViCoCreateRequest()
    proj_id = (body.workspace_project_id or "").strip() or get_active_project_id()

    shop_meta: dict[str, Any] = {}
    if proj_id:
        try:
            manifest = load_project_manifest(project_dir_from_id(proj_id))
            if isinstance(manifest.get("project"), dict):
                shop_meta = manifest["project"]
        except (OSError, ValueError):
            shop_meta = {}

    brand_name = (
        body.brand_name.strip()
        or str(shop_meta.get("shop_name") or "").strip()
        or str(shop_meta.get("name") or "").strip()
        or proj_id
        or "Brand"
    )
    goal = body.goal.strip() or (
        f"Co-create a durable Brand VI for {brand_name} using skills/brand-vi/SKILL.md. "
        "Pin 2-3 visual direction boards on this canvas for side-by-side selection, then save via save_brand_vi."
    )

    positioning = ""
    audience = ""
    shop_profile = db.scalar(
        select(GmMemory)
        .where(
            GmMemory.source_type == "shop_profile",
            GmMemory.status == "active",
        )
        .order_by(desc(GmMemory.created_at))
        .limit(1)
    )
    if shop_profile and isinstance(shop_profile.content, dict):
        profile_obj = shop_profile.content.get("profile")
        if isinstance(profile_obj, dict):
            positioning = str(profile_obj.get("positioning") or "")[:300]
            audience = str(profile_obj.get("target_audience") or "")[:300]

    brief_cards = [
        {
            "section": "goal",
            "title": "Brand Essence",
            "body": goal,
            "fields": [
                {"label": "Brand", "value": brand_name},
                {"label": "Positioning", "value": positioning or str(shop_meta.get("description") or "")[:300]},
                {"label": "Audience", "value": audience},
                {"label": "Store URL", "value": str(shop_meta.get("url") or "")[:300]},
            ],
            "h": 280,
        },
        {
            "section": "references",
            "title": "Visual References & Avoid",
            "body": "Pin product photos, moodboards, or competitor screenshots you like/dislike on the canvas.",
            "fields": [
                {"label": "On-Brand Mood", "value": ""},
                {"label": "Avoid", "value": ""},
            ],
            "h": 240,
        },
        {
            "section": "deliverables",
            "title": "VI Deliverables",
            "body": "Compare 2-3 visual directions on canvas, then publish the approved Brand VI to #/brand-vi.",
            "fields": [
                {"label": "Channels", "value": ", ".join(shop_meta.get("channels") or []) or "Social, Storefront, Ads"},
                {"label": "Output", "value": "Colors + Typography + Visual Style + Do/Don't + References"},
            ],
            "h": 240,
        },
    ]

    run, board = create_harness_task(
        db,
        title=f"Brand VI · {brand_name}"[:200],
        template_key="brand_vi",
        workspace_project_id=proj_id,
        goal=goal,
        brief_cards=brief_cards,
        initial_status="ready",
        actor="human",
    )
    db.commit()
    db.refresh(run)
    summary = serialize_task_summary(db, run, board=board)
    return {
        "task": summary,
        "task_code": summary["task_code"],
        "url": f"#/tasks/{summary['task_code']}",
        "handoff_prompt": summary["agent_prompt"],
    }


@router.get("/{vi_id}")
def get_brand_vi_detail(vi_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    row = get_brand_vi(db, vi_id)
    if row is None:
        raise HTTPException(status_code=404, detail="brand vi not found")
    return {
        "item": serialize_brand_vi(row),
        "conflicts": _conflicts_for_item(db, row),
    }


@router.patch("/{vi_id}")
def patch_brand_vi(
    vi_id: str,
    payload: BrandViUpdateRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        updates = payload.model_dump(exclude_unset=True, exclude={"archive_conflicting"})
        row = update_brand_vi(
            db,
            vi_id,
            updates,
            archive_conflicting=payload.archive_conflicting,
        )
        if row is None:
            raise HTTPException(status_code=404, detail="brand vi not found")
        db.commit()
        db.refresh(row)
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "item": serialize_brand_vi(row),
        "conflicts": _conflicts_for_item(db, row),
    }


@router.delete("/{vi_id}")
def remove_brand_vi(vi_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    deleted = delete_brand_vi(db, vi_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="brand vi not found")
    db.commit()
    return {"ok": True, "deleted": vi_id}


@router.post("/{vi_id}/activate")
def post_activate_brand_vi(
    vi_id: str,
    payload: BrandViActivateRequest | None = None,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    opts = payload or BrandViActivateRequest()
    row = activate_brand_vi(db, vi_id, archive_conflicting=opts.archive_conflicting)
    if row is None:
        raise HTTPException(status_code=404, detail="brand vi not found")
    db.commit()
    db.refresh(row)
    return {
        "item": serialize_brand_vi(row),
        "conflicts": _conflicts_for_item(db, row),
    }


@router.get("/{vi_id}/markdown")
def get_brand_vi_markdown(vi_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    row = get_brand_vi(db, vi_id)
    if row is None:
        raise HTTPException(status_code=404, detail="brand vi not found")
    safe_name = "".join(ch if ch.isalnum() or ch in "-_" else "-" for ch in row.name.lower()).strip("-") or "brand-vi"
    return {
        "filename": f"{safe_name}-vi.md",
        "markdown": render_brand_vi_markdown(row),
    }


@router.post("/{vi_id}/media")
async def upload_brand_vi_media(
    vi_id: str,
    bucket: str = Form("logos"),
    label: str = Form(""),
    variant: str = Form("primary"),
    kind: str = Form("on_brand"),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    raw = await file.read()
    try:
        entry, row = add_brand_vi_media(
            db,
            vi_id,
            bucket=bucket,
            label=label,
            variant=variant,
            kind=kind,
            raw_bytes=raw,
            filename=file.filename or "asset.png",
        )
        db.commit()
        db.refresh(row)
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "media": entry,
        "item": serialize_brand_vi(row),
    }


@router.delete("/{vi_id}/media/{media_id}")
def delete_brand_vi_media(
    vi_id: str,
    media_id: str,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    removed, row = remove_brand_vi_media(db, vi_id, media_id)
    if row is None:
        raise HTTPException(status_code=404, detail="brand vi not found")
    if not removed:
        raise HTTPException(status_code=404, detail="brand vi media not found")
    db.commit()
    db.refresh(row)
    return {
        "ok": True,
        "deleted": media_id,
        "item": serialize_brand_vi(row),
    }


def _is_raster_uri(uri: str) -> bool:
    clean = uri.strip().lower().split("?", 1)[0]
    return Path(clean).suffix in _RASTER_EXTENSIONS


@router.post("/{vi_id}/attach-to-task/{task_ref}")
def attach_vi_to_task(
    vi_id: str,
    task_ref: str,
    payload: AttachViToTaskRequest | None = None,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = get_brand_vi(db, vi_id)
    if row is None:
        raise HTTPException(status_code=404, detail="brand vi not found")
    run = resolve_run_or_task(db, task_ref)
    if run is None:
        raise HTTPException(status_code=404, detail="task not found")

    opts = payload or AttachViToTaskRequest()
    serialized = serialize_brand_vi(row)
    guide = serialized["guide"]

    session = BoardToolSession(
        db,
        run,
        board_id=opts.board_id,
        actor=opts.actor or "human",
        stage_task_id=f"vi-{uuid.uuid4().hex[:8]}",
    )

    pinned_items: list[dict[str, Any]] = []
    if opts.pin_images:
        existing_uris = {
            item.uri for item in session.scene.items if getattr(item, "type", None) == "asset"
        }
        candidates: list[dict[str, str]] = []
        for logo in guide["logos"]:
            uri = str(logo.get("uri") or "")
            if uri and _is_raster_uri(uri) and uri not in existing_uris:
                candidates.append(
                    {
                        "uri": uri,
                        "role": "reference",
                        "caption": f"{row.name} · {logo.get('label') or logo.get('variant')}",
                    }
                )
                break
        for ref in guide["references"]:
            if len(candidates) >= 3:
                break
            uri = str(ref.get("uri") or "")
            if (
                ref.get("kind") == "on_brand"
                and uri
                and _is_raster_uri(uri)
                and uri not in existing_uris
                and all(c["uri"] != uri for c in candidates)
            ):
                candidates.append(
                    {
                        "uri": uri,
                        "role": "style",
                        "caption": f"{row.name} · {ref.get('label') or 'On-brand'}",
                    }
                )
        if candidates:
            pin_res = session.execute("place_assets", {"items": candidates[:3], "layout": "row"})
            if pin_res.ok:
                pinned_items = list(pin_res.data.get("nodes") or [])

    colors_text = ", ".join(f"{c['name']} {c['hex']} ({c['role']})" for c in guide["colors"][:8])
    typo = guide["typography"]
    typo_parts = [
        f"Display: {typo['display_font']}" if typo.get("display_font") else "",
        f"Body: {typo['body_font']}" if typo.get("body_font") else "",
        typo.get("notes") or "",
    ]
    typo_text = " · ".join(p for p in typo_parts if p)[:500]
    logo_uris = ", ".join(str(lg.get("uri") or "") for lg in guide["logos"][:3] if lg.get("uri"))[:500]

    fields = [
        {"label": "VI ID", "value": row.id},
        {"label": "Scope", "value": f"{row.scope}" + (f" ({row.scope_label})" if row.scope_label else "")},
        {"label": "Colors", "value": colors_text[:500] or "—"},
        {"label": "Typography", "value": typo_text or "—"},
        {"label": "Do", "value": "; ".join(guide["dos"][:6])[:500] or "—"},
        {"label": "Avoid", "value": "; ".join(guide["donts"][:6])[:500] or "—"},
    ]
    if logo_uris:
        fields.append({"label": "Logos", "value": logo_uris})

    card_body = (row.summary or guide["visual_style"] or "")[:2000]
    if row.summary and guide["visual_style"] and guide["visual_style"] != row.summary:
        card_body = f"{row.summary}\n\n{guide['visual_style']}"[:2000]

    existing_vi = next(
        (
            item
            for item in session.scene.items
            if isinstance(item, BoardBriefNode)
            and item.section == "brand_vi"
            and any(f.label.lower() == "vi id" and f.value == row.id for f in item.fields)
        ),
        None,
    )
    if existing_vi is not None and existing_vi.created_by == session.actor:
        brief_res = session.execute(
            "update_brief_card",
            {
                "node_id": existing_vi.id,
                "title": f"Brand VI · {row.name}"[:120],
                "body": card_body,
                "fields": fields[:20],
            },
        )
    else:
        brief_res = session.execute(
            "create_brief_card",
            {
                "section": "brand_vi",
                "title": f"Brand VI · {row.name}"[:120],
                "body": card_body,
                "fields": fields[:20],
            },
        )
    if not brief_res.ok:
        db.rollback()
        raise HTTPException(status_code=400, detail=brief_res.error)

    board = session.commit(summary=f"Attach Brand VI {row.name}")
    db.commit()
    return {
        "ok": True,
        "run_id": run.id,
        "task_code": run.task_code or run.id,
        "board_id": board.id if board else session.board_id,
        "revision": int(board.revision) if board else 0,
        "brief_node_id": brief_res.data.get("node_id"),
        "pinned": pinned_items,
    }
