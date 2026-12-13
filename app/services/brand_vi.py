"""Concise, endurable Brand VI (Visual Identity) service, storage, and conflict detection."""
from __future__ import annotations

import base64
import io
import re
import shutil
import uuid
from copy import deepcopy
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import unquote

from PIL import Image
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.data.models import BrandVi

VALID_STATUSES = ("draft", "active", "archived")
VALID_SCOPES = ("primary", "sub_brand", "campaign", "channel")
VALID_SOURCE_MODES = ("imported", "co_created", "manual")
VALID_COLOR_ROLES = ("primary", "secondary", "accent", "neutral")
VALID_LOGO_VARIANTS = ("primary", "dark", "light", "mark")
VALID_REF_KINDS = ("on_brand", "off_brand", "source")

_HEX_RE = re.compile(r"^#?(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")
_DATA_URI_RE = re.compile(r"^data:([a-zA-Z0-9.+/-]+)(;[^,]*)?,(.*)$", re.DOTALL)
_SVG_DANGEROUS_RE = re.compile(r"<\s*script\b|javascript\s*:|\bon[a-z]+\s*=", re.IGNORECASE)
_IMAGE_FORMAT_TO_EXT = {
    "PNG": "png",
    "JPEG": "jpg",
    "JPG": "jpg",
    "WEBP": "webp",
    "GIF": "gif",
}


def _utcnow() -> datetime:
    return datetime.now(UTC)


def normalize_status(raw: str | None) -> str:
    val = (raw or "draft").strip().lower()
    if val not in VALID_STATUSES:
        raise ValueError(f"invalid status '{raw}'; expected one of {VALID_STATUSES}")
    return val


def normalize_scope(raw: str | None) -> str:
    val = (raw or "primary").strip().lower()
    if val not in VALID_SCOPES:
        raise ValueError(f"invalid scope '{raw}'; expected one of {VALID_SCOPES}")
    return val


def normalize_source_mode(raw: str | None) -> str:
    val = (raw or "manual").strip().lower()
    if val not in VALID_SOURCE_MODES:
        raise ValueError(f"invalid source_mode '{raw}'; expected one of {VALID_SOURCE_MODES}")
    return val


def normalize_hex(raw: str | None) -> str:
    text = (raw or "").strip()
    if not _HEX_RE.fullmatch(text):
        raise ValueError(f"invalid hex color '{raw}'; expected #RGB or #RRGGBB")
    hex_body = text.lstrip("#")
    if len(hex_body) == 3:
        hex_body = "".join(ch * 2 for ch in hex_body)
    return f"#{hex_body.upper()}"


def _empty_guide() -> dict[str, Any]:
    return {
        "colors": [],
        "typography": {"display_font": "", "body_font": "", "notes": ""},
        "visual_style": "",
        "dos": [],
        "donts": [],
        "logos": [],
        "references": [],
        "notes": "",
    }


def _validate_and_clean_svg(raw: bytes) -> None:
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ValueError("SVG file must be valid UTF-8 text") from exc
    if "<svg" not in text.lower():
        raise ValueError("Invalid SVG file: missing <svg root element")
    if _SVG_DANGEROUS_RE.search(text):
        raise ValueError("Unsafe SVG rejected: scripts and inline event handlers are not allowed")


def persist_brand_vi_media(
    vi_id: str,
    *,
    raw_bytes: bytes | None = None,
    data_uri: str | None = None,
    local_path: str | None = None,
    filename: str = "asset.png",
    root: Path | None = None,
) -> str:
    """Validate and store a raster image or safe SVG under `assets/brand_vi/<vi_id>/`."""
    mime_hint = ""
    raw: bytes | None = raw_bytes

    if raw is None and data_uri:
        match = _DATA_URI_RE.match(data_uri.strip())
        if not match:
            raise ValueError("Invalid data_uri image payload")
        mime_hint = match.group(1).lower()
        params = (match.group(2) or "").lower()
        body = match.group(3)
        if ";base64" in params:
            raw = base64.b64decode(re.sub(r"\s+", "", body))
        else:
            raw = unquote(body).encode("utf-8")
    elif raw is None and local_path:
        cand = Path(local_path.strip()).expanduser()
        bases = [cand] if cand.is_absolute() else [Path(root or Path.cwd()) / cand, Path.cwd() / cand]
        resolved = next((p.resolve() for p in bases if p.is_file()), None)
        if resolved is None:
            raise ValueError(f"Local media file not found: {local_path}")
        raw = resolved.read_bytes()
        if not filename or filename == "asset.png":
            filename = resolved.name

    if not raw:
        raise ValueError("Media payload is empty")

    is_svg = (
        Path(filename or "").suffix.lower() == ".svg"
        or mime_hint == "image/svg+xml"
        or raw.lstrip()[:256].lower().startswith((b"<svg", b"<?xml"))
    )

    if is_svg:
        _validate_and_clean_svg(raw)
        ext = "svg"
    else:
        try:
            with Image.open(io.BytesIO(raw)) as img:
                img.verify()
            with Image.open(io.BytesIO(raw)) as img:
                fmt = (img.format or "PNG").upper()
        except Exception as exc:
            raise ValueError(f"Payload is not a valid image: {exc}") from exc
        if fmt not in _IMAGE_FORMAT_TO_EXT:
            raise ValueError(f"Unsupported image format: {fmt}")
        ext = _IMAGE_FORMAT_TO_EXT[fmt]

    stem = re.sub(r"[^a-zA-Z0-9_-]+", "_", Path(filename or "asset").stem).strip("_")[:32] or "asset"
    target_dir = get_settings().assets_dir / "brand_vi" / vi_id
    target_dir.mkdir(parents=True, exist_ok=True)
    target = target_dir / f"{stem}_{uuid.uuid4().hex[:8]}.{ext}"
    target.write_bytes(raw)
    return str(target).replace("\\", "/")


def _normalize_string_list(raw: Any, *, max_items: int = 24, max_len: int = 300) -> list[str]:
    if not isinstance(raw, list):
        return []
    out: list[str] = []
    seen: set[str] = set()
    for item in raw:
        text = str(item or "").strip()[:max_len]
        if not text or text in seen:
            continue
        seen.add(text)
        out.append(text)
        if len(out) >= max_items:
            break
    return out


def _normalize_colors(raw: Any) -> list[dict[str, str]]:
    if not isinstance(raw, list):
        return []
    colors: list[dict[str, str]] = []
    for entry in raw:
        if not isinstance(entry, dict):
            continue
        hex_raw = str(entry.get("hex") or "").strip()
        if not hex_raw:
            continue
        hex_val = normalize_hex(hex_raw)
        role = str(entry.get("role") or "primary").strip().lower()
        if role not in VALID_COLOR_ROLES:
            role = "accent"
        name = str(entry.get("name") or hex_val).strip()[:80]
        colors.append({"name": name, "hex": hex_val, "role": role})
        if len(colors) >= 24:
            break
    return colors


def _normalize_media_list(
    raw: Any,
    *,
    bucket: str,
    vi_id: str | None,
    root: Path | None,
) -> list[dict[str, str]]:
    if not isinstance(raw, list):
        return []
    items: list[dict[str, str]] = []
    for entry in raw:
        if not isinstance(entry, dict):
            continue
        uri = str(entry.get("uri") or "").strip()
        local_path = str(entry.get("local_path") or "").strip() or None
        data_uri = str(entry.get("data_uri") or "").strip() or None
        label = str(entry.get("label") or "").strip()[:120]
        if (local_path or data_uri) and vi_id:
            uri = persist_brand_vi_media(
                vi_id,
                local_path=local_path,
                data_uri=data_uri,
                filename=Path(local_path).name if local_path else f"{bucket}.png",
                root=root,
            )
        if not uri:
            continue
        item_id = str(entry.get("id") or "").strip()[:48] or f"{'lg' if bucket == 'logos' else 'rf'}_{uuid.uuid4().hex[:8]}"
        if bucket == "logos":
            variant = str(entry.get("variant") or "primary").strip().lower()
            if variant not in VALID_LOGO_VARIANTS:
                variant = "primary"
            items.append(
                {
                    "id": item_id,
                    "label": label or f"{variant.title()} Logo",
                    "uri": uri,
                    "variant": variant,
                }
            )
        else:
            kind = str(entry.get("kind") or "on_brand").strip().lower()
            if kind not in VALID_REF_KINDS:
                kind = "on_brand"
            items.append(
                {
                    "id": item_id,
                    "label": label or "Reference",
                    "uri": uri,
                    "kind": kind,
                }
            )
        if len(items) >= 24:
            break
    return items


def normalize_guide(
    raw: dict[str, Any] | None,
    *,
    vi_id: str | None = None,
    root: Path | None = None,
) -> dict[str, Any]:
    src = raw if isinstance(raw, dict) else {}
    typo_raw = src.get("typography") if isinstance(src.get("typography"), dict) else {}
    return {
        "colors": _normalize_colors(src.get("colors")),
        "typography": {
            "display_font": str(typo_raw.get("display_font") or "").strip()[:120],
            "body_font": str(typo_raw.get("body_font") or "").strip()[:120],
            "notes": str(typo_raw.get("notes") or "").strip()[:600],
        },
        "visual_style": str(src.get("visual_style") or "").strip()[:2000],
        "dos": _normalize_string_list(src.get("dos")),
        "donts": _normalize_string_list(src.get("donts")),
        "logos": _normalize_media_list(src.get("logos"), bucket="logos", vi_id=vi_id, root=root),
        "references": _normalize_media_list(src.get("references"), bucket="references", vi_id=vi_id, root=root),
        "notes": str(src.get("notes") or "").strip()[:2000],
    }


def _scope_group_key(row: BrandVi) -> tuple[str | None, str, str]:
    proj = (row.workspace_project_id or "").strip() or None
    scope = (row.scope or "primary").strip().lower()
    label = (row.scope_label or "").strip().lower() if scope != "primary" else ""
    return (proj, scope, label)


def _archive_conflicting_active(db: Session, row: BrandVi) -> None:
    target_key = _scope_group_key(row)
    stmt = select(BrandVi).where(
        BrandVi.id != row.id,
        BrandVi.status == "active",
        BrandVi.scope == row.scope,
    )
    if target_key[0] is None:
        stmt = stmt.where(BrandVi.workspace_project_id.is_(None))
    else:
        stmt = stmt.where(BrandVi.workspace_project_id == target_key[0])

    for other in db.scalars(stmt).all():
        if _scope_group_key(other) == target_key:
            other.status = "archived"
            other.updated_at = _utcnow()
            db.add(other)


def list_brand_vis(
    db: Session,
    *,
    workspace_project_id: str | None = None,
    include_shared: bool = True,
    status: str | None = None,
    scope: str | None = None,
    query: str | None = None,
) -> list[BrandVi]:
    stmt = select(BrandVi).order_by(BrandVi.updated_at.desc(), BrandVi.created_at.desc())
    clean_proj = (workspace_project_id or "").strip() or None
    if clean_proj:
        if include_shared:
            stmt = stmt.where(
                or_(
                    BrandVi.workspace_project_id == clean_proj,
                    BrandVi.workspace_project_id.is_(None),
                )
            )
        else:
            stmt = stmt.where(BrandVi.workspace_project_id == clean_proj)
    elif not include_shared:
        stmt = stmt.where(BrandVi.workspace_project_id.is_not(None))

    if status and status.strip() and status.strip().lower() != "all":
        stmt = stmt.where(BrandVi.status == normalize_status(status))
    if scope and scope.strip() and scope.strip().lower() != "all":
        stmt = stmt.where(BrandVi.scope == normalize_scope(scope))

    rows = list(db.scalars(stmt).all())
    clean_q = (query or "").strip().lower()
    if clean_q:
        rows = [
            row
            for row in rows
            if clean_q in (row.name or "").lower()
            or clean_q in (row.summary or "").lower()
            or clean_q in (row.scope_label or "").lower()
            or clean_q in str((row.guide or {}).get("visual_style") or "").lower()
        ]
    return rows


def get_brand_vi(db: Session, vi_id: str) -> BrandVi | None:
    clean = (vi_id or "").strip()
    if not clean:
        return None
    return db.get(BrandVi, clean)


def get_active_brand_vi(
    db: Session,
    *,
    workspace_project_id: str | None = None,
) -> BrandVi | None:
    """Return active primary VI for `workspace_project_id` (falling back to any project active, then shared)."""
    clean_proj = (workspace_project_id or "").strip() or None
    rows = list_brand_vis(
        db,
        workspace_project_id=clean_proj,
        include_shared=True,
        status="active",
    )
    if not rows:
        return None

    def _rank(row: BrandVi) -> tuple[int, int, float]:
        proj_match = 0 if (clean_proj and row.workspace_project_id == clean_proj) else 1
        scope_match = 0 if row.scope == "primary" else 1
        ts = -(row.updated_at.timestamp() if row.updated_at else 0.0)
        return (proj_match, scope_match, ts)

    return min(rows, key=_rank)


def create_brand_vi(
    db: Session,
    payload: dict[str, Any],
    *,
    root: Path | None = None,
    archive_conflicting: bool = False,
) -> BrandVi:
    name = str(payload.get("name") or "").strip()
    if not name:
        raise ValueError("name is required")

    vi_id = str(uuid.uuid4())
    proj_id = (payload.get("workspace_project_id") or "").strip() or None
    status = normalize_status(payload.get("status"))
    scope = normalize_scope(payload.get("scope"))
    scope_label = "" if scope == "primary" else str(payload.get("scope_label") or "").strip()[:128]
    source_mode = normalize_source_mode(payload.get("source_mode"))
    source_task_code = (str(payload.get("source_task_code") or "").strip() or None)
    summary = str(payload.get("summary") or "").strip()[:1000]
    guide = normalize_guide(payload.get("guide"), vi_id=vi_id, root=root)

    row = BrandVi(
        id=vi_id,
        workspace_project_id=proj_id,
        name=name[:160],
        status=status,
        scope=scope,
        scope_label=scope_label,
        source_mode=source_mode,
        source_task_code=source_task_code[:32] if source_task_code else None,
        summary=summary,
        guide=guide,
    )
    db.add(row)
    db.flush()
    if archive_conflicting and row.status == "active":
        _archive_conflicting_active(db, row)
        db.flush()
    return row


def update_brand_vi(
    db: Session,
    vi_id: str,
    updates: dict[str, Any],
    *,
    root: Path | None = None,
    archive_conflicting: bool = False,
) -> BrandVi | None:
    row = get_brand_vi(db, vi_id)
    if row is None:
        return None

    if "name" in updates and updates["name"] is not None:
        clean_name = str(updates["name"]).strip()
        if not clean_name:
            raise ValueError("name cannot be empty")
        row.name = clean_name[:160]
    if "workspace_project_id" in updates:
        row.workspace_project_id = (updates["workspace_project_id"] or "").strip() or None
    if "status" in updates and updates["status"] is not None:
        row.status = normalize_status(updates["status"])
    if "scope" in updates and updates["scope"] is not None:
        row.scope = normalize_scope(updates["scope"])
        if row.scope == "primary":
            row.scope_label = ""
    if "scope_label" in updates and updates["scope_label"] is not None:
        row.scope_label = "" if row.scope == "primary" else str(updates["scope_label"]).strip()[:128]
    if "source_mode" in updates and updates["source_mode"] is not None:
        row.source_mode = normalize_source_mode(updates["source_mode"])
    if "source_task_code" in updates:
        val = (str(updates["source_task_code"] or "").strip() or None)
        row.source_task_code = val[:32] if val else None
    if "summary" in updates and updates["summary"] is not None:
        row.summary = str(updates["summary"]).strip()[:1000]
    if "guide" in updates and updates["guide"] is not None:
        row.guide = normalize_guide(updates["guide"], vi_id=row.id, root=root)

    row.updated_at = _utcnow()
    db.add(row)
    db.flush()
    if archive_conflicting and row.status == "active":
        _archive_conflicting_active(db, row)
        db.flush()
    return row


def activate_brand_vi(
    db: Session,
    vi_id: str,
    *,
    archive_conflicting: bool = True,
) -> BrandVi | None:
    row = get_brand_vi(db, vi_id)
    if row is None:
        return None
    row.status = "active"
    row.updated_at = _utcnow()
    db.add(row)
    db.flush()
    if archive_conflicting:
        _archive_conflicting_active(db, row)
        db.flush()
    return row


def delete_brand_vi(db: Session, vi_id: str) -> bool:
    row = get_brand_vi(db, vi_id)
    if row is None:
        return False
    asset_dir = get_settings().assets_dir / "brand_vi" / row.id
    db.delete(row)
    db.flush()
    if asset_dir.exists() and asset_dir.is_dir():
        shutil.rmtree(asset_dir, ignore_errors=True)
    return True


def add_brand_vi_media(
    db: Session,
    vi_id: str,
    *,
    bucket: str,
    label: str = "",
    variant: str = "primary",
    kind: str = "on_brand",
    raw_bytes: bytes | None = None,
    data_uri: str | None = None,
    local_path: str | None = None,
    uri: str | None = None,
    filename: str = "asset.png",
    root: Path | None = None,
) -> tuple[dict[str, str], BrandVi]:
    row = get_brand_vi(db, vi_id)
    if row is None:
        raise LookupError(f"brand vi not found: {vi_id}")
    clean_bucket = bucket.strip().lower()
    if clean_bucket not in ("logos", "references"):
        raise ValueError("bucket must be 'logos' or 'references'")

    resolved_uri = (uri or "").strip()
    if raw_bytes is not None or data_uri or local_path:
        resolved_uri = persist_brand_vi_media(
            row.id,
            raw_bytes=raw_bytes,
            data_uri=data_uri,
            local_path=local_path,
            filename=filename or f"{clean_bucket}.png",
            root=root,
        )
    if not resolved_uri:
        raise ValueError("file, data_uri, local_path, or uri is required")

    guide = normalize_guide(deepcopy(row.guide), vi_id=row.id, root=root)
    if clean_bucket == "logos":
        norm_variant = (variant or "primary").strip().lower()
        if norm_variant not in VALID_LOGO_VARIANTS:
            norm_variant = "primary"
        entry = {
            "id": f"lg_{uuid.uuid4().hex[:8]}",
            "label": (label or "").strip()[:120] or f"{norm_variant.title()} Logo",
            "uri": resolved_uri,
            "variant": norm_variant,
        }
        guide["logos"] = [item for item in guide["logos"] if item.get("variant") != norm_variant] + [entry]
    else:
        norm_kind = (kind or "on_brand").strip().lower()
        if norm_kind not in VALID_REF_KINDS:
            norm_kind = "on_brand"
        entry = {
            "id": f"rf_{uuid.uuid4().hex[:8]}",
            "label": (label or "").strip()[:120] or Path(filename or resolved_uri).stem[:60] or "Reference",
            "uri": resolved_uri,
            "kind": norm_kind,
        }
        guide["references"].append(entry)

    row.guide = guide
    row.updated_at = _utcnow()
    db.add(row)
    db.flush()
    return entry, row


def remove_brand_vi_media(db: Session, vi_id: str, media_id: str) -> tuple[bool, BrandVi | None]:
    row = get_brand_vi(db, vi_id)
    if row is None:
        return False, None
    guide = normalize_guide(deepcopy(row.guide))
    removed_uris: list[str] = []
    next_logos = []
    for item in guide["logos"]:
        if item.get("id") == media_id:
            if item.get("uri"):
                removed_uris.append(item["uri"])
        else:
            next_logos.append(item)
    next_refs = []
    for item in guide["references"]:
        if item.get("id") == media_id:
            if item.get("uri"):
                removed_uris.append(item["uri"])
        else:
            next_refs.append(item)

    if not removed_uris:
        return False, row

    guide["logos"] = next_logos
    guide["references"] = next_refs
    row.guide = guide
    row.updated_at = _utcnow()
    db.add(row)
    db.flush()

    vi_assets_root = (get_settings().assets_dir / "brand_vi" / row.id).resolve()
    for raw_uri in removed_uris:
        try:
            candidate = Path(raw_uri).expanduser().resolve()
            candidate.relative_to(vi_assets_root)
            if candidate.is_file():
                candidate.unlink()
        except (ValueError, OSError):
            pass

    return True, row


def _primary_colors_set(guide: dict[str, Any]) -> list[str]:
    colors = guide.get("colors") or []
    primaries = [str(c.get("hex") or "").upper() for c in colors if isinstance(c, dict) and c.get("role") == "primary" and c.get("hex")]
    if primaries:
        return sorted(set(primaries))
    fallback = [str(c.get("hex") or "").upper() for c in colors[:2] if isinstance(c, dict) and c.get("hex")]
    return sorted(set(fallback))


def _primary_logo_uri(guide: dict[str, Any]) -> str:
    logos = guide.get("logos") or []
    for item in logos:
        if isinstance(item, dict) and item.get("variant") == "primary" and item.get("uri"):
            return str(item["uri"])
    for item in logos:
        if isinstance(item, dict) and item.get("uri"):
            return str(item["uri"])
    return ""


def _guide_diffs(anchor: BrandVi, other: BrandVi) -> list[dict[str, Any]]:
    g_a = anchor.guide or {}
    g_b = other.guide or {}
    diffs: list[dict[str, Any]] = []

    c_a = _primary_colors_set(g_a)
    c_b = _primary_colors_set(g_b)
    if c_a and c_b and c_a != c_b:
        diffs.append({"field": "primary_colors", "primary": c_a, "conflicting": c_b})

    t_a = g_a.get("typography") or {}
    t_b = g_b.get("typography") or {}
    disp_a = str(t_a.get("display_font") or "").strip()
    disp_b = str(t_b.get("display_font") or "").strip()
    if disp_a and disp_b and disp_a.lower() != disp_b.lower():
        diffs.append({"field": "display_font", "primary": disp_a, "conflicting": disp_b})

    body_a = str(t_a.get("body_font") or "").strip()
    body_b = str(t_b.get("body_font") or "").strip()
    if body_a and body_b and body_a.lower() != body_b.lower():
        diffs.append({"field": "body_font", "primary": body_a, "conflicting": body_b})

    l_a = _primary_logo_uri(g_a)
    l_b = _primary_logo_uri(g_b)
    if l_a and l_b and l_a != l_b:
        diffs.append({"field": "primary_logo", "primary": l_a, "conflicting": l_b})

    return diffs


def detect_brand_vi_conflicts(rows: list[BrandVi]) -> list[dict[str, Any]]:
    """Detect active scope overlaps and diverging drafts within the same project & scope."""
    groups: dict[tuple[str | None, str, str], list[BrandVi]] = {}
    for row in rows:
        if row.status == "archived":
            continue
        groups.setdefault(_scope_group_key(row), []).append(row)

    conflicts: list[dict[str, Any]] = []
    for (_, scope, scope_label), members in groups.items():
        if len(members) < 2:
            continue
        actives = sorted(
            (m for m in members if m.status == "active"),
            key=lambda m: (m.updated_at or m.created_at or _utcnow()),
            reverse=True,
        )
        if not actives:
            continue
        anchor = actives[0]

        for other in actives[1:]:
            diffs = _guide_diffs(anchor, other)
            conflicts.append(
                {
                    "id": f"overlap:{anchor.id}:{other.id}",
                    "kind": "scope_overlap",
                    "scope": scope,
                    "scope_label": scope_label,
                    "vi_ids": [anchor.id, other.id],
                    "primary_vi_id": anchor.id,
                    "conflicting_vi_id": other.id,
                    "primary_name": anchor.name,
                    "conflicting_name": other.name,
                    "diffs": diffs,
                }
            )

        for draft in members:
            if draft.status != "draft":
                continue
            diffs = _guide_diffs(anchor, draft)
            if not diffs:
                continue
            conflicts.append(
                {
                    "id": f"draft:{anchor.id}:{draft.id}",
                    "kind": "draft_differs",
                    "scope": scope,
                    "scope_label": scope_label,
                    "vi_ids": [anchor.id, draft.id],
                    "primary_vi_id": anchor.id,
                    "conflicting_vi_id": draft.id,
                    "primary_name": anchor.name,
                    "conflicting_name": draft.name,
                    "diffs": diffs,
                }
            )

    return conflicts


def serialize_brand_vi(row: BrandVi) -> dict[str, Any]:
    guide = normalize_guide(row.guide)
    return {
        "id": row.id,
        "workspace_project_id": row.workspace_project_id,
        "scope_origin": "project" if row.workspace_project_id else "shared",
        "name": row.name,
        "status": row.status,
        "scope": row.scope,
        "scope_label": row.scope_label or "",
        "source_mode": row.source_mode or "manual",
        "source_task_code": row.source_task_code,
        "summary": row.summary or "",
        "guide": guide,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def serialize_brand_vi_compact(row: BrandVi) -> dict[str, Any]:
    guide = normalize_guide(row.guide)
    primary_logo_uri = _primary_logo_uri(guide)
    on_brand_uris = [
        str(ref["uri"])
        for ref in guide["references"]
        if ref.get("kind") == "on_brand" and ref.get("uri")
    ][:4]
    return {
        "id": row.id,
        "name": row.name,
        "scope": row.scope,
        "scope_label": row.scope_label or "",
        "summary": row.summary or "",
        "colors": guide["colors"],
        "typography": guide["typography"],
        "visual_style": guide["visual_style"],
        "dos": guide["dos"],
        "donts": guide["donts"],
        "primary_logo_uri": primary_logo_uri,
        "on_brand_uris": on_brand_uris,
    }


def format_brand_vi_prompt_block(compact_vi: dict[str, Any] | None) -> str:
    """Format compact Brand VI dict into a concise prompt block for stage agents."""
    if not isinstance(compact_vi, dict):
        return ""
    name = str(compact_vi.get("name") or "").strip()
    if not name:
        return ""
    scope = str(compact_vi.get("scope") or "").strip()
    scope_label = str(compact_vi.get("scope_label") or "").strip()
    scope_suffix = ""
    if scope and scope != "primary":
        scope_suffix = f" [{scope}: {scope_label}]" if scope_label else f" [{scope}]"

    lines = [f"[BRAND VI] {name}{scope_suffix}"]
    summary = str(compact_vi.get("summary") or "").strip()
    if summary:
        lines.append(f"  Summary: {summary}")

    colors = compact_vi.get("colors") or []
    if isinstance(colors, list) and colors:
        color_parts = []
        for item in colors[:6]:
            if not isinstance(item, dict):
                continue
            hex_val = str(item.get("hex") or "").strip()
            cname = str(item.get("name") or "").strip()
            role = str(item.get("role") or "").strip()
            if hex_val:
                label = f"{cname} {hex_val}".strip() if cname else hex_val
                if role:
                    label = f"{label} ({role})"
                color_parts.append(label)
        if color_parts:
            lines.append(f"  Colors: {', '.join(color_parts)}")

    typo = compact_vi.get("typography") or {}
    if isinstance(typo, dict):
        display_font = str(typo.get("display_font") or "").strip()
        body_font = str(typo.get("body_font") or "").strip()
        notes = str(typo.get("notes") or "").strip()
        font_pair = " / ".join(part for part in (display_font, body_font) if part)
        if font_pair or notes:
            typo_line = font_pair + (f" ({notes})" if notes else "")
            lines.append(f"  Typography: {typo_line.strip()}")

    visual_style = str(compact_vi.get("visual_style") or "").strip()
    if visual_style:
        lines.append(f"  Visual Style: {visual_style}")

    dos = [str(item).strip() for item in (compact_vi.get("dos") or []) if str(item).strip()]
    if dos:
        lines.append(f"  Do: {'; '.join(dos)}")

    donts = [str(item).strip() for item in (compact_vi.get("donts") or []) if str(item).strip()]
    if donts:
        lines.append(f"  Don't: {'; '.join(donts)}")

    return "\n".join(lines)


def render_brand_vi_markdown(row: BrandVi) -> str:
    data = serialize_brand_vi(row)
    guide = data["guide"]
    typo = guide["typography"]
    scope_text = data["scope"] if not data["scope_label"] else f"{data['scope']} ({data['scope_label']})"
    lines = [
        f"# {data['name']} — Brand VI",
        "",
        f"- **Status**: {data['status']}",
        f"- **Scope**: {scope_text}",
        f"- **Source**: {data['source_mode']}" + (f" ({data['source_task_code']})" if data["source_task_code"] else ""),
    ]
    if data["summary"]:
        lines.extend(["", "## Essence", "", data["summary"]])

    if guide["colors"]:
        lines.extend(["", "## Color Palette", ""])
        for c in guide["colors"]:
            lines.append(f"- **{c['name']}** (`{c['hex']}`) — {c['role']}")

    if typo.get("display_font") or typo.get("body_font") or typo.get("notes"):
        lines.extend(["", "## Typography", ""])
        if typo.get("display_font"):
            lines.append(f"- **Display**: {typo['display_font']}")
        if typo.get("body_font"):
            lines.append(f"- **Body**: {typo['body_font']}")
        if typo.get("notes"):
            lines.append(f"- **Notes**: {typo['notes']}")

    if guide["visual_style"]:
        lines.extend(["", "## Visual Style", "", guide["visual_style"]])

    if guide["dos"]:
        lines.extend(["", "## Do", ""])
        lines.extend(f"- {item}" for item in guide["dos"])

    if guide["donts"]:
        lines.extend(["", "## Don't", ""])
        lines.extend(f"- {item}" for item in guide["donts"])

    if guide["logos"]:
        lines.extend(["", "## Logos", ""])
        for logo in guide["logos"]:
            lines.append(f"- **{logo['label']}** ({logo['variant']}): `{logo['uri']}`")

    if guide["references"]:
        lines.extend(["", "## References", ""])
        for ref in guide["references"]:
            lines.append(f"- **{ref['label']}** ({ref['kind']}): `{ref['uri']}`")

    if guide["notes"]:
        lines.extend(["", "## Notes", "", guide["notes"]])

    return "\n".join(lines).strip() + "\n"
