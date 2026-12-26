"""Service layer for the editable Inspiration Library ("灵感库")."""
from __future__ import annotations

import base64
import binascii
from concurrent.futures import ThreadPoolExecutor
import io
import re
import time
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import httpx
from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.data.models import InspirationItem
from app.services.inspiration_import import (
    MAX_BATCH_ITEMS,
    RequestPacer,
    _RETRYABLE_STATUS_CODES,
    _retry_delay_seconds,
    canonicalize_inspiration_url,
    load_existing_canonical_urls,
    resolve_x_post,
)

ALLOWED_MEDIA_TYPES = ("image", "video")
ALLOWED_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"}
ALLOWED_VIDEO_EXTS = {".mp4", ".mov", ".webm", ".m4v"}
MAX_UPLOAD_BYTES = 50 * 1024 * 1024  # 50 MB
MAX_TAGS = 20
MAX_MEDIA_ITEMS = 20

_DATA_URI_RE = re.compile(
    r"^data:(image|video)/([a-zA-Z0-9.+-]+);base64,(.+)$",
    re.IGNORECASE | re.DOTALL,
)
_MIME_SUBTYPE_TO_EXT = {
    "png": ".png",
    "jpeg": ".jpg",
    "jpg": ".jpg",
    "webp": ".webp",
    "gif": ".gif",
    "avif": ".avif",
    "mp4": ".mp4",
    "webm": ".webm",
    "quicktime": ".mov",
    "x-m4v": ".m4v",
    "m4v": ".m4v",
}
_CONTENT_TYPE_TO_EXT = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "image/avif": ".avif",
    "video/mp4": ".mp4",
    "video/webm": ".webm",
    "video/quicktime": ".mov",
    "video/x-m4v": ".m4v",
}
_PIL_FORMAT_TO_EXT = {
    "PNG": ".png",
    "JPEG": ".jpg",
    "JPG": ".jpg",
    "WEBP": ".webp",
    "GIF": ".gif",
    "AVIF": ".avif",
}

DEFAULT_INSPIRATIONS: tuple[dict[str, Any], ...] = ()


def _seed_by_key() -> dict[str, dict[str, Any]]:
    return {item["seed_key"]: item for item in DEFAULT_INSPIRATIONS}


class InspirationValidationError(ValueError):
    """Raised when an inspiration payload or upload violates validation rules."""


def _validate_url(value: str | None, *, field_name: str) -> str:
    cleaned = (value or "").strip()
    if not cleaned:
        return ""
    if len(cleaned) > 1024:
        raise InspirationValidationError(f"{field_name} exceeds maximum length of 1024 characters")
    parsed = urlsplit(cleaned)
    scheme = parsed.scheme.lower()
    if scheme in ("http", "https"):
        if not parsed.netloc:
            raise InspirationValidationError(f"{field_name} must be a valid http(s) URL")
        return cleaned
    if scheme:
        # Allow Windows drive-letter paths (e.g. C:\...) to fall through to assets_dir check.
        is_windows_drive = len(scheme) == 1 and cleaned[1:2] == ":" and cleaned[2:3] in ("\\", "/")
        if not is_windows_drive:
            raise InspirationValidationError(f"{field_name} uses an unsupported URL scheme")
    if cleaned.startswith("//"):
        raise InspirationValidationError(f"{field_name} cannot use protocol-relative URLs")
    if cleaned.startswith("/"):
        return cleaned
    # Allow relative or absolute local paths inside assets_dir
    candidate = Path(cleaned).expanduser()
    resolved = candidate.resolve() if candidate.is_absolute() else (Path.cwd() / candidate).resolve()
    assets_root = get_settings().assets_dir.resolve()
    if resolved.is_relative_to(assets_root):
        return cleaned
    raise InspirationValidationError(
        f"{field_name} must be an http(s) URL, root-relative path, or path inside assets directory"
    )


def normalize_tags(tags: list[str] | None) -> list[str]:
    if not tags:
        return []
    result: list[str] = []
    seen: set[str] = set()
    for raw in tags:
        cleaned = str(raw).strip()
        if not cleaned:
            continue
        key = cleaned.lower()
        if key in seen:
            continue
        seen.add(key)
        result.append(cleaned[:48])
        if len(result) >= MAX_TAGS:
            break
    return result


def normalize_media_items(raw_items: list[dict[str, Any]] | None) -> list[dict[str, str]]:
    if not raw_items:
        return []
    result: list[dict[str, str]] = []
    seen: set[tuple[str, str]] = set()
    for entry in raw_items:
        if not isinstance(entry, dict):
            raise InspirationValidationError("Each media_items entry must be an object")
        media_url = _validate_url(entry.get("media_url"), field_name="media_url")
        if not media_url:
            raise InspirationValidationError("Each media_items entry requires a non-empty media_url")
        media_type = str(entry.get("media_type") or "image").strip().lower()
        if media_type not in ALLOWED_MEDIA_TYPES:
            raise InspirationValidationError("media_type must be 'image' or 'video'")
        poster_url = _validate_url(entry.get("poster_url"), field_name="poster_url")
        dedup_key = (media_type, media_url)
        if dedup_key in seen:
            continue
        seen.add(dedup_key)
        result.append(
            {
                "media_type": media_type,
                "media_url": media_url,
                "poster_url": poster_url,
            }
        )
        if len(result) >= MAX_MEDIA_ITEMS:
            break
    return result


def _effective_media_items(row: InspirationItem) -> list[dict[str, str]]:
    stored = row.media_items or []
    if stored:
        items: list[dict[str, str]] = []
        for entry in stored:
            if not isinstance(entry, dict):
                continue
            url = str(entry.get("media_url") or "").strip()
            if not url:
                continue
            mtype = str(entry.get("media_type") or "image").strip().lower()
            if mtype not in ALLOWED_MEDIA_TYPES:
                mtype = "image"
            items.append(
                {
                    "media_type": mtype,
                    "media_url": url,
                    "poster_url": str(entry.get("poster_url") or "").strip(),
                }
            )
        if items:
            return items
    if (row.media_url or "").strip():
        return [
            {
                "media_type": row.media_type if row.media_type in ALLOWED_MEDIA_TYPES else "image",
                "media_url": row.media_url.strip(),
                "poster_url": (row.poster_url or "").strip(),
            }
        ]
    return []


def serialize_inspiration(row: InspirationItem) -> dict[str, Any]:
    media_items = _effective_media_items(row)
    primary = media_items[0] if media_items else None
    return {
        "id": row.id,
        "seed_key": row.seed_key,
        "is_default": row.seed_key is not None,
        "is_customized": bool(row.is_customized),
        "is_hidden": bool(row.is_hidden),
        "title": row.title,
        "media_type": primary["media_type"] if primary else row.media_type,
        "media_url": primary["media_url"] if primary else row.media_url,
        "poster_url": primary["poster_url"] if primary else row.poster_url,
        "media_items": media_items,
        "media_count": len(media_items),
        "prompt": row.prompt,
        "category": row.category,
        "tags": list(row.tags or []),
        "credit_name": row.credit_name,
        "model": row.model or "",
        "credit_url": row.credit_url,
        "notes": row.notes,
        "sort_order": row.sort_order,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def ensure_default_inspirations(db: Session) -> None:
    """Seed missing developer defaults without resurrecting soft-hidden defaults."""
    existing_keys = set(
        db.scalars(select(InspirationItem.seed_key).where(InspirationItem.seed_key.isnot(None))).all()
    )
    added = False
    for seed in DEFAULT_INSPIRATIONS:
        if seed["seed_key"] in existing_keys:
            continue
        seed_items = (
            [
                {
                    "media_type": seed["media_type"],
                    "media_url": seed["media_url"],
                    "poster_url": seed["poster_url"],
                }
            ]
            if seed["media_url"]
            else []
        )
        db.add(
            InspirationItem(
                seed_key=seed["seed_key"],
                title=seed["title"],
                media_type=seed["media_type"],
                media_url=seed["media_url"],
                poster_url=seed["poster_url"],
                media_items=seed_items,
                prompt=seed["prompt"],
                category=seed["category"],
                tags=list(seed["tags"]),
                credit_name=seed["credit_name"],
                model=seed.get("model", ""),
                credit_url=seed["credit_url"],
                notes=seed["notes"],
                sort_order=seed["sort_order"],
                is_hidden=False,
                is_customized=False,
            )
        )
        added = True
    if added:
        db.commit()


def list_inspirations(
    db: Session,
    *,
    category: str | None = None,
    media_type: str | None = None,
    q: str | None = None,
    tags: list[str] | None = None,
    limit: int | None = None,
    include_hidden: bool = False,
) -> dict[str, Any]:
    ensure_default_inspirations(db)

    all_rows = db.scalars(
        select(InspirationItem).order_by(InspirationItem.sort_order.asc(), InspirationItem.updated_at.desc())
    ).all()

    has_customized_defaults = any(
        row.seed_key is not None and (row.is_customized or row.is_hidden)
        for row in all_rows
    )

    visible_rows = all_rows if include_hidden else [row for row in all_rows if not row.is_hidden]

    categories: list[str] = []
    seen_categories: set[str] = set()
    tag_counts: dict[str, dict[str, Any]] = {}
    for row in visible_rows:
        cat = (row.category or "").strip()
        if cat and cat not in seen_categories:
            seen_categories.add(cat)
            categories.append(cat)
        for raw_tag in row.tags or []:
            cleaned_tag = str(raw_tag).strip()
            if not cleaned_tag:
                continue
            key = cleaned_tag.lower()
            entry = tag_counts.get(key)
            if entry:
                entry["count"] += 1
            else:
                tag_counts[key] = {"tag": cleaned_tag, "count": 1}

    tag_summary = sorted(
        tag_counts.values(),
        key=lambda entry: (-int(entry["count"]), str(entry["tag"]).lower()),
    )

    filtered = visible_rows
    cat_filter = (category or "").strip()
    if cat_filter and cat_filter != "all":
        filtered = [row for row in filtered if row.category == cat_filter]

    type_filter = (media_type or "").strip().lower()
    if type_filter and type_filter != "all":
        filtered = [
            row
            for row in filtered
            if any(m["media_type"] == type_filter for m in _effective_media_items(row))
            or (not _effective_media_items(row) and row.media_type == type_filter)
        ]

    required_tags = [str(tag).strip().lower() for tag in (tags or []) if str(tag).strip()]
    if required_tags:
        filtered = [
            row
            for row in filtered
            if all(
                req in {str(tag).strip().lower() for tag in (row.tags or [])}
                for req in required_tags
            )
        ]

    query_text = (q or "").strip().lower()
    if query_text:
        filtered = [
            row
            for row in filtered
            if query_text
            in " ".join(
                [
                    row.title,
                    row.prompt,
                    row.category,
                    row.credit_name,
                    row.model or "",
                    row.notes,
                    " ".join(str(tag) for tag in (row.tags or [])),
                ]
            ).lower()
        ]

    if limit is not None and limit >= 0:
        filtered = filtered[:limit]

    return {
        "items": [serialize_inspiration(row) for row in filtered],
        "categories": categories,
        "tags": tag_summary,
        "total": len(visible_rows),
        "has_customized_defaults": has_customized_defaults,
    }


def _apply_validated_fields(row: InspirationItem, payload: dict[str, Any], *, partial: bool) -> None:
    if not partial or "title" in payload:
        title = str(payload.get("title") or "").strip()
        if not title:
            raise InspirationValidationError("title is required")
        row.title = title[:160]
    if not partial or "model" in payload:
        row.model = str(payload.get("model") or "").strip()[:160]

    has_media_items = "media_items" in payload and payload["media_items"] is not None
    if has_media_items:
        normalized_items = normalize_media_items(payload["media_items"])
        row.media_items = normalized_items
        if normalized_items:
            row.media_type = normalized_items[0]["media_type"]
            row.media_url = normalized_items[0]["media_url"]
            row.poster_url = normalized_items[0]["poster_url"]
        else:
            fallback_type = str(payload.get("media_type") or row.media_type or "image").strip().lower()
            if fallback_type not in ALLOWED_MEDIA_TYPES:
                raise InspirationValidationError("media_type must be 'image' or 'video'")
            row.media_type = fallback_type
            row.media_url = ""
            row.poster_url = ""
    else:
        if not partial or "media_type" in payload:
            media_type = str(payload.get("media_type") or "image").strip().lower()
            if media_type not in ALLOWED_MEDIA_TYPES:
                raise InspirationValidationError("media_type must be 'image' or 'video'")
            row.media_type = media_type

        if not partial or "media_url" in payload:
            row.media_url = _validate_url(payload.get("media_url"), field_name="media_url")

        if not partial or "poster_url" in payload:
            row.poster_url = _validate_url(payload.get("poster_url"), field_name="poster_url")

        if not partial or any(k in payload for k in ("media_url", "media_type", "poster_url")):
            if (row.media_url or "").strip():
                primary_entry = {
                    "media_type": row.media_type,
                    "media_url": row.media_url,
                    "poster_url": row.poster_url or "",
                }
                existing_items = _effective_media_items(row) if partial else []
                if len(existing_items) > 1:
                    row.media_items = [primary_entry, *existing_items[1:]]
                else:
                    row.media_items = [primary_entry]
            else:
                row.media_items = []

    if not partial or "prompt" in payload:
        row.prompt = str(payload.get("prompt") or "").strip()

    if not partial or "category" in payload:
        category = str(payload.get("category") or "").strip() or "general"
        row.category = category[:64]

    if not partial or "tags" in payload:
        row.tags = normalize_tags(payload.get("tags"))

    if not partial or "credit_name" in payload:
        row.credit_name = str(payload.get("credit_name") or "").strip()[:160]

    if not partial or "credit_url" in payload:
        row.credit_url = _validate_url(payload.get("credit_url"), field_name="credit_url")

    if not partial or "notes" in payload:
        row.notes = str(payload.get("notes") or "").strip()[:2000]

    if "sort_order" in payload and payload["sort_order"] is not None:
        row.sort_order = int(payload["sort_order"])


def create_inspiration(db: Session, payload: dict[str, Any]) -> InspirationItem:
    row = InspirationItem(seed_key=None, is_hidden=False, is_customized=False)
    _apply_validated_fields(row, payload, partial=False)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def update_inspiration(db: Session, item_id: str, payload: dict[str, Any]) -> InspirationItem | None:
    row = db.get(InspirationItem, item_id)
    if row is None:
        return None
    _apply_validated_fields(row, payload, partial=True)
    if row.seed_key is not None:
        row.is_customized = True
    db.commit()
    db.refresh(row)
    return row


def _url_still_referenced(db: Session, cleaned: str) -> bool:
    for row in db.scalars(select(InspirationItem)).all():
        if row.media_url == cleaned or row.poster_url == cleaned:
            return True
        for entry in row.media_items or []:
            if isinstance(entry, dict) and (
                entry.get("media_url") == cleaned or entry.get("poster_url") == cleaned
            ):
                return True
    return False


def _safe_remove_uploaded_file(db: Session, url: str) -> None:
    cleaned = (url or "").strip()
    if not cleaned or cleaned.startswith(("http://", "https://", "data:", "blob:")):
        return
    candidate = Path(cleaned).expanduser()
    resolved = candidate.resolve() if candidate.is_absolute() else (Path.cwd() / candidate).resolve()
    inspirations_dir = (get_settings().assets_dir / "inspirations").resolve()
    if not resolved.is_relative_to(inspirations_dir) or not resolved.is_file():
        return
    # Do not delete if another inspiration still points to the same file
    if _url_still_referenced(db, cleaned):
        return
    resolved.unlink(missing_ok=True)


def delete_inspiration(db: Session, item_id: str) -> dict[str, Any] | None:
    row = db.get(InspirationItem, item_id)
    if row is None:
        return None
    if row.seed_key is not None:
        row.is_hidden = True
        row.is_customized = True
        db.commit()
        return {"deleted": True, "soft_hidden": True, "id": item_id}

    urls_to_check: list[str] = [row.media_url, row.poster_url]
    for entry in row.media_items or []:
        if isinstance(entry, dict):
            urls_to_check.append(str(entry.get("media_url") or ""))
            urls_to_check.append(str(entry.get("poster_url") or ""))
    db.delete(row)
    db.commit()
    for url in dict.fromkeys(u for u in urls_to_check if u):
        _safe_remove_uploaded_file(db, url)
    return {"deleted": True, "soft_hidden": False, "id": item_id}


def reset_default_inspirations(db: Session) -> dict[str, Any]:
    existing = {
        row.seed_key: row
        for row in db.scalars(select(InspirationItem).where(InspirationItem.seed_key.isnot(None))).all()
        if row.seed_key
    }
    for seed_key, seed in _seed_by_key().items():
        row = existing.get(seed_key)
        if row is None:
            row = InspirationItem(seed_key=seed_key)
            db.add(row)
        row.title = seed["title"]
        row.media_type = seed["media_type"]
        row.media_url = seed["media_url"]
        row.poster_url = seed["poster_url"]
        row.media_items = (
            [
                {
                    "media_type": seed["media_type"],
                    "media_url": seed["media_url"],
                    "poster_url": seed["poster_url"],
                }
            ]
            if seed["media_url"]
            else []
        )
        row.prompt = seed["prompt"]
        row.category = seed["category"]
        row.tags = list(seed["tags"])
        row.credit_name = seed["credit_name"]
        row.model = seed.get("model", "")
        row.credit_url = seed["credit_url"]
        row.notes = seed["notes"]
        row.sort_order = seed["sort_order"]
        row.is_hidden = False
        row.is_customized = False
    db.commit()
    return list_inspirations(db)


def save_inspiration_upload(
    *,
    filename: str | None,
    content: bytes,
    content_type: str | None = None,
) -> dict[str, Any]:
    original_name = Path(filename or "upload").name
    ext = Path(original_name).suffix.lower()

    if ext in ALLOWED_IMAGE_EXTS:
        media_type = "image"
    elif ext in ALLOWED_VIDEO_EXTS:
        media_type = "video"
    else:
        ct = (content_type or "").lower()
        if ct.startswith("image/") and ext == ".jpg":
            media_type = "image"
        else:
            raise InspirationValidationError(
                f"Unsupported media file extension '{ext or '(none)'}'. "
                "Allowed images: png/jpg/jpeg/webp/gif/avif; videos: mp4/mov/webm/m4v."
            )

    if not content:
        raise InspirationValidationError("Uploaded file is empty")
    if len(content) > MAX_UPLOAD_BYTES:
        raise InspirationValidationError("Uploaded file exceeds the 50 MB limit")

    target_dir = get_settings().assets_dir / "inspirations"
    target_dir.mkdir(parents=True, exist_ok=True)
    target_path = (target_dir / f"{uuid.uuid4().hex}{ext}").resolve()
    target_path.write_bytes(content)

    cwd_resolved = Path.cwd().resolve()
    if target_path.is_relative_to(cwd_resolved):
        media_url = target_path.relative_to(cwd_resolved).as_posix()
    else:
        media_url = str(target_path)

    return {
        "media_url": media_url,
        "media_type": media_type,
        "filename": original_name,
        "size_bytes": len(content),
    }


def _infer_media_type_from_url(url: str, explicit_media_type: str | None) -> str:
    if explicit_media_type in ALLOWED_MEDIA_TYPES:
        return explicit_media_type
    suffix = Path(urlsplit(url).path).suffix.lower()
    if suffix in ALLOWED_VIDEO_EXTS:
        return "video"
    return "image"


def _resolve_ext_for_remote_media(
    *,
    content_type: str,
    url: str,
    raw: bytes,
) -> str | None:
    if content_type in _CONTENT_TYPE_TO_EXT:
        return _CONTENT_TYPE_TO_EXT[content_type]
    suffix = Path(urlsplit(url).path).suffix.lower()
    if suffix in ALLOWED_IMAGE_EXTS or suffix in ALLOWED_VIDEO_EXTS:
        return suffix
    if content_type.startswith("image/") or not content_type:
        try:
            with Image.open(io.BytesIO(raw)) as img:
                fmt = (img.format or "").upper()
            if fmt in _PIL_FORMAT_TO_EXT:
                return _PIL_FORMAT_TO_EXT[fmt]
        except Exception:
            return None
    return None


def _stream_remote_media(
    client: httpx.Client,
    url: str,
    *,
    pacer: RequestPacer | None = None,
    max_retries: int = 2,
    retry_base_delay: float = 1.0,
) -> tuple[bytes | None, str, str | None]:
    """Stream remote HTTP(S) media with pacing and retry/backoff on 429/5xx."""
    attempts = max(0, int(max_retries)) + 1
    last_warning: str | None = None
    for attempt in range(attempts):
        if pacer is not None:
            pacer.wait()
        try:
            with client.stream("GET", url) as resp:
                if resp.status_code in _RETRYABLE_STATUS_CODES and attempt + 1 < attempts:
                    wait_for = _retry_delay_seconds(resp, attempt, base_delay=retry_base_delay)
                    last_warning = f"HTTP {resp.status_code}"
                    time.sleep(wait_for)
                    continue
                resp.raise_for_status()
                content_type = (resp.headers.get("content-type") or "").split(";", 1)[0].strip().lower()
                if content_type.startswith("text/") or content_type == "application/json":
                    return (
                        None,
                        content_type,
                        (
                            f"Remote URL returned non-media content ({content_type}); "
                            "kept original URL. Pass the direct image/video URL in media_url "
                            "and the post URL in credit_url."
                        ),
                    )
                chunks: list[bytes] = []
                total = 0
                for chunk in resp.iter_bytes():
                    total += len(chunk)
                    if total > MAX_UPLOAD_BYTES:
                        return (
                            None,
                            content_type,
                            "Remote media exceeded the 50 MB limit; kept remote URL.",
                        )
                    chunks.append(chunk)
                return b"".join(chunks), content_type, None
        except httpx.HTTPError as exc:
            last_warning = f"Failed to download remote media ({exc}); kept remote URL."
            if attempt + 1 < attempts:
                time.sleep(_retry_delay_seconds(None, attempt, base_delay=retry_base_delay))
                continue
            return None, "", last_warning
    return None, "", last_warning or "Failed to download remote media; kept remote URL."


def ingest_inspiration_media(
    *,
    local_path: str | None = None,
    data_uri: str | None = None,
    media_url: str | None = None,
    media_type: str | None = None,
    download_media: bool = True,
    root: Path | None = None,
    client: httpx.Client | None = None,
    pacer: RequestPacer | None = None,
    max_retries: int = 2,
    retry_base_delay: float = 1.0,
) -> dict[str, Any]:
    """Resolve and optionally persist local, data-URI, or remote HTTP media for an inspiration item."""
    clean_local = (local_path or "").strip()
    clean_data = (data_uri or "").strip()
    clean_url = (media_url or "").strip()
    explicit_type = (media_type or "").strip().lower() or None
    if explicit_type is not None and explicit_type not in ALLOWED_MEDIA_TYPES:
        raise InspirationValidationError("media_type must be 'image' or 'video'")

    provided_count = sum(1 for val in (clean_local, clean_data, clean_url) if val)
    if provided_count > 1:
        raise InspirationValidationError("Provide only one of local_path, data_uri, or media_url")

    if clean_local:
        candidate = Path(clean_local).expanduser()
        if candidate.is_absolute():
            resolved = candidate.resolve()
        else:
            base = root.resolve() if root else Path.cwd().resolve()
            resolved = (base / candidate).resolve()
            if not resolved.is_file():
                resolved = (Path.cwd().resolve() / candidate).resolve()
        if not resolved.exists() or not resolved.is_file():
            raise InspirationValidationError(f"Local media file not found: {clean_local}")
        if resolved.stat().st_size > MAX_UPLOAD_BYTES:
            raise InspirationValidationError("Local media file exceeds the 50 MB limit")
        raw = resolved.read_bytes()
        saved = save_inspiration_upload(filename=resolved.name, content=raw)
        if explicit_type and explicit_type != saved["media_type"]:
            raise InspirationValidationError(
                f"media_type '{explicit_type}' does not match file type '{saved['media_type']}'"
            )
        return {
            "media_url": saved["media_url"],
            "media_type": saved["media_type"],
            "media_downloaded": True,
            "download_warning": None,
        }

    if clean_data:
        match = _DATA_URI_RE.match(clean_data)
        if not match:
            raise InspirationValidationError("Invalid data_uri media payload")
        kind = match.group(1).lower()
        subtype = match.group(2).lower()
        ext = _MIME_SUBTYPE_TO_EXT.get(subtype)
        if not ext:
            raise InspirationValidationError(f"Unsupported data_uri subtype '{subtype}'")
        try:
            raw = base64.b64decode(re.sub(r"\s+", "", match.group(3)), validate=True)
        except (binascii.Error, ValueError) as exc:
            raise InspirationValidationError(f"Invalid base64 data_uri payload: {exc}") from exc
        if explicit_type and explicit_type != kind:
            raise InspirationValidationError(
                f"media_type '{explicit_type}' does not match data_uri kind '{kind}'"
            )
        saved = save_inspiration_upload(
            filename=f"inline{ext}",
            content=raw,
            content_type=f"{kind}/{subtype}",
        )
        return {
            "media_url": saved["media_url"],
            "media_type": saved["media_type"],
            "media_downloaded": True,
            "download_warning": None,
        }

    if clean_url:
        validated_url = _validate_url(clean_url, field_name="media_url")
        inferred_type = _infer_media_type_from_url(validated_url, explicit_type)
        if validated_url.lower().startswith(("http://", "https://")) and download_media:
            try:
                if client is not None:
                    raw, content_type, stream_warning = _stream_remote_media(
                        client,
                        validated_url,
                        pacer=pacer,
                        max_retries=max_retries,
                        retry_base_delay=retry_base_delay,
                    )
                else:
                    with httpx.Client(
                        timeout=20.0,
                        follow_redirects=True,
                        headers={"User-Agent": "crispy-workbench-mcp/0.1"},
                    ) as owned_client:
                        raw, content_type, stream_warning = _stream_remote_media(
                            owned_client,
                            validated_url,
                            pacer=pacer,
                            max_retries=max_retries,
                            retry_base_delay=retry_base_delay,
                        )
                if raw is None:
                    return {
                        "media_url": validated_url,
                        "media_type": inferred_type,
                        "media_downloaded": False,
                        "download_warning": stream_warning,
                    }
                ext = _resolve_ext_for_remote_media(
                    content_type=content_type,
                    url=validated_url,
                    raw=raw,
                )
                if not ext:
                    return {
                        "media_url": validated_url,
                        "media_type": inferred_type,
                        "media_downloaded": False,
                        "download_warning": (
                            f"Could not verify supported image/video format "
                            f"(content-type: {content_type or 'unknown'}); kept remote URL."
                        ),
                    }
                saved = save_inspiration_upload(
                    filename=f"remote{ext}",
                    content=raw,
                    content_type=content_type or None,
                )
                return {
                    "media_url": saved["media_url"],
                    "media_type": explicit_type or saved["media_type"],
                    "media_downloaded": True,
                    "download_warning": None,
                }
            except (httpx.HTTPError, InspirationValidationError, OSError) as exc:
                return {
                    "media_url": validated_url,
                    "media_type": inferred_type,
                    "media_downloaded": False,
                    "download_warning": f"Failed to download remote media ({exc}); kept remote URL.",
                }
        return {
            "media_url": validated_url,
            "media_type": inferred_type,
            "media_downloaded": False,
            "download_warning": None,
        }

    return {
        "media_url": "",
        "media_type": explicit_type or "image",
        "media_downloaded": False,
        "download_warning": None,
    }


def _unlink_saved_files(paths: list[str]) -> None:
    inspirations_dir = (get_settings().assets_dir / "inspirations").resolve()
    for raw_path in dict.fromkeys(paths):
        cleaned = (raw_path or "").strip()
        if not cleaned or cleaned.startswith(("http://", "https://", "data:", "blob:")):
            continue
        candidate = Path(cleaned).expanduser()
        resolved = candidate.resolve() if candidate.is_absolute() else (Path.cwd() / candidate).resolve()
        if resolved.is_relative_to(inspirations_dir) and resolved.is_file():
            resolved.unlink(missing_ok=True)


def _ingest_single_item_media(
    payload: dict[str, Any],
    *,
    default_download_media: bool,
    root: Path | None,
    client: httpx.Client,
    pacer: RequestPacer,
    max_retries: int,
) -> tuple[dict[str, Any], bool, list[str], list[str]]:
    """Ingest media entries for one batch item. Returns (normalized_fields, any_downloaded, warnings, saved_paths)."""
    item_download = (
        bool(payload["download_media"])
        if payload.get("download_media") is not None
        else default_download_media
    )
    raw_media_items = payload.get("media_items")
    has_single = any(
        payload.get(k) not in (None, "")
        for k in ("local_path", "data_uri", "media_url", "poster_local_path", "poster_url")
    )
    saved_paths: list[str] = []
    warnings: list[str] = []
    any_downloaded = False

    if raw_media_items is not None:
        if has_single:
            raise InspirationValidationError(
                "Provide either media_items or top-level media_url/local_path/data_uri, not both"
            )
        ingested_list: list[dict[str, str]] = []
        for entry in raw_media_items:
            if not isinstance(entry, dict):
                raise InspirationValidationError("Each media_items entry must be an object")
            if not (entry.get("local_path") or entry.get("data_uri") or entry.get("media_url")):
                raise InspirationValidationError(
                    "Each media_items entry must provide local_path, data_uri, or media_url"
                )
            ingested = ingest_inspiration_media(
                local_path=entry.get("local_path"),
                data_uri=entry.get("data_uri"),
                media_url=entry.get("media_url"),
                media_type=entry.get("media_type"),
                download_media=item_download,
                root=root,
                client=client,
                pacer=pacer,
                max_retries=max_retries,
            )
            if ingested["media_downloaded"]:
                any_downloaded = True
                saved_paths.append(ingested["media_url"])
            poster_ingested = (
                ingest_inspiration_media(
                    local_path=entry.get("poster_local_path"),
                    media_url=entry.get("poster_url"),
                    media_type="image",
                    download_media=item_download,
                    root=root,
                    client=client,
                    pacer=pacer,
                    max_retries=max_retries,
                )
                if (entry.get("poster_local_path") or entry.get("poster_url"))
                else {"media_url": "", "media_downloaded": False, "download_warning": None}
            )
            if poster_ingested.get("media_downloaded"):
                saved_paths.append(poster_ingested["media_url"])
            for warn in (ingested.get("download_warning"), poster_ingested.get("download_warning")):
                if warn:
                    warnings.append(str(warn))
            ingested_list.append(
                {
                    "media_type": ingested["media_type"],
                    "media_url": ingested["media_url"],
                    "poster_url": poster_ingested["media_url"],
                }
            )
        primary_type = (
            ingested_list[0]["media_type"]
            if ingested_list
            else (str(payload.get("media_type") or "image").strip().lower() or "image")
        )
        primary_url = ingested_list[0]["media_url"] if ingested_list else ""
        primary_poster = ingested_list[0]["poster_url"] if ingested_list else ""
        return (
            {
                "media_type": primary_type,
                "media_url": primary_url,
                "poster_url": primary_poster,
                "media_items": ingested_list,
            },
            any_downloaded,
            warnings,
            saved_paths,
        )

    ingested = ingest_inspiration_media(
        local_path=payload.get("local_path"),
        data_uri=payload.get("data_uri"),
        media_url=payload.get("media_url"),
        media_type=payload.get("media_type"),
        download_media=item_download,
        root=root,
        client=client,
        pacer=pacer,
        max_retries=max_retries,
    )
    if ingested["media_downloaded"]:
        any_downloaded = True
        saved_paths.append(ingested["media_url"])
    poster_ingested = (
        ingest_inspiration_media(
            local_path=payload.get("poster_local_path"),
            media_url=payload.get("poster_url"),
            media_type="image",
            download_media=item_download,
            root=root,
            client=client,
            pacer=pacer,
            max_retries=max_retries,
        )
        if (payload.get("poster_local_path") or payload.get("poster_url"))
        else {"media_url": "", "media_downloaded": False, "download_warning": None}
    )
    if poster_ingested.get("media_downloaded"):
        saved_paths.append(poster_ingested["media_url"])
    for warn in (ingested.get("download_warning"), poster_ingested.get("download_warning")):
        if warn:
            warnings.append(str(warn))
    primary_type = ingested["media_type"]
    primary_url = ingested["media_url"]
    primary_poster = poster_ingested["media_url"]
    media_items_list = (
        [{"media_type": primary_type, "media_url": primary_url, "poster_url": primary_poster}]
        if primary_url
        else []
    )
    return (
        {
            "media_type": primary_type,
            "media_url": primary_url,
            "poster_url": primary_poster,
            "media_items": media_items_list,
        },
        any_downloaded,
        warnings,
        saved_paths,
    )


def batch_create_inspirations(
    db: Session,
    items: list[dict[str, Any]],
    *,
    download_media: bool = True,
    skip_duplicates: bool = True,
    continue_on_error: bool = True,
    concurrency: int = 3,
    request_delay_ms: int = 200,
    max_retries: int = 2,
    root: Path | None = None,
) -> dict[str, Any]:
    """Batch-create inspirations with optional URL resolution, dedup, pooled downloads, and single commit."""
    if not items:
        raise InspirationValidationError("items must contain at least 1 entry")
    if len(items) > MAX_BATCH_ITEMS:
        raise InspirationValidationError(f"items exceeds maximum batch size of {MAX_BATCH_ITEMS}")

    existing_by_canonical = load_existing_canonical_urls(db) if skip_duplicates else {}
    seen_in_batch: set[str] = set()
    pacer = RequestPacer(delay_seconds=max(0, request_delay_ms) / 1000.0)
    workers = max(1, min(int(concurrency), 8))
    limits = httpx.Limits(max_connections=16, max_keepalive_connections=8)
    headers = {"User-Agent": "crispy-workbench-mcp/0.1"}

    skipped: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []
    all_saved_paths: list[str] = []

    def _abort_or_record(index: int, message: str, *, item_ref: str = "") -> None:
        errors.append({"index": index, "ref": item_ref, "error": message})
        if not continue_on_error:
            _unlink_saved_files(all_saved_paths)
            raise InspirationValidationError(f"Batch item {index} failed: {message}")

    def _prepare_item(http_client: httpx.Client, index: int, raw: dict[str, Any]) -> tuple[int, dict[str, Any] | None, str | None]:
        payload = dict(raw or {})
        source_url = str(payload.get("source_url") or "").strip()
        explicit_credit_url = str(payload.get("credit_url") or "").strip()
        ref = source_url or explicit_credit_url or str(payload.get("title") or f"item#{index}")

        has_explicit_media = payload.get("media_items") is not None or any(
            payload.get(k) not in (None, "") for k in ("media_url", "local_path", "data_uri")
        )
        has_title = bool(str(payload.get("title") or "").strip())

        if source_url and (not has_explicit_media or not has_title):
            try:
                resolved = resolve_x_post(
                    source_url,
                    client=http_client,
                    pacer=pacer,
                    max_retries=max_retries,
                )
            except Exception as exc:
                return index, None, f"Failed to resolve source_url '{source_url}': {exc}"
            if not explicit_credit_url:
                payload["credit_url"] = resolved.get("canonical_url") or canonicalize_inspiration_url(source_url)
            if not str(payload.get("credit_name") or "").strip():
                payload["credit_name"] = resolved.get("credit_name") or ""
            if not has_title:
                payload["title"] = resolved.get("suggested_title") or "X post"
            if not has_explicit_media and resolved.get("media_items"):
                payload["media_items"] = list(resolved["media_items"])
            if not str(payload.get("notes") or "").strip() and resolved.get("text"):
                payload["notes"] = str(resolved["text"])[:2000]
        elif source_url and not explicit_credit_url:
            payload["credit_url"] = canonicalize_inspiration_url(source_url)

        payload["_ref"] = ref
        return index, payload, None

    with httpx.Client(timeout=25.0, follow_redirects=True, limits=limits, headers=headers) as http_client:
        # Phase 1: resolve source_url metadata where needed (preserving order).
        # Check dedup before calling resolve_x_post when canonical source/credit URL already exists.
        to_resolve: list[tuple[int, dict[str, Any]]] = []
        prepared_map: dict[int, dict[str, Any]] = {}
        for idx, raw in enumerate(items):
            if not isinstance(raw, dict):
                _abort_or_record(idx, "Each item must be an object")
                continue
            source_url = str(raw.get("source_url") or "").strip()
            credit_url = str(raw.get("credit_url") or "").strip()
            pre_canon = canonicalize_inspiration_url(credit_url or source_url)
            if skip_duplicates and pre_canon:
                existing_id = existing_by_canonical.get(pre_canon)
                if existing_id is not None:
                    skipped.append(
                        {
                            "index": idx,
                            "reason": "duplicate_existing",
                            "canonical_url": pre_canon,
                            "existing_item_id": existing_id,
                        }
                    )
                    continue
                if pre_canon in seen_in_batch:
                    skipped.append(
                        {
                            "index": idx,
                            "reason": "duplicate_in_batch",
                            "canonical_url": pre_canon,
                            "existing_item_id": None,
                        }
                    )
                    continue
            to_resolve.append((idx, raw))

        if to_resolve:
            resolve_workers = min(workers, 4, len(to_resolve))
            if resolve_workers <= 1:
                resolve_results = [_prepare_item(http_client, idx, raw) for idx, raw in to_resolve]
            else:
                with ThreadPoolExecutor(max_workers=resolve_workers) as pool:
                    resolve_results = list(
                        pool.map(lambda pair: _prepare_item(http_client, pair[0], pair[1]), to_resolve)
                    )
            for idx, payload, err in resolve_results:
                if err or payload is None:
                    _abort_or_record(idx, err or "Failed to prepare item")
                    continue
                canon = canonicalize_inspiration_url(payload.get("credit_url"))
                if skip_duplicates and canon:
                    existing_id = existing_by_canonical.get(canon)
                    if existing_id is not None:
                        skipped.append(
                            {
                                "index": idx,
                                "reason": "duplicate_existing",
                                "canonical_url": canon,
                                "existing_item_id": existing_id,
                            }
                        )
                        continue
                    if canon in seen_in_batch:
                        skipped.append(
                            {
                                "index": idx,
                                "reason": "duplicate_in_batch",
                                "canonical_url": canon,
                                "existing_item_id": None,
                            }
                        )
                        continue
                    seen_in_batch.add(canon)
                prepared_map[idx] = payload

        # Phase 2: validate core metadata before downloading and ingest media concurrently.
        work_items: list[tuple[int, dict[str, Any]]] = sorted(prepared_map.items(), key=lambda kv: kv[0])

        def _ingest_one(pair: tuple[int, dict[str, Any]]) -> tuple[int, dict[str, Any] | None, bool, list[str], list[str], str | None]:
            idx, payload = pair
            try:
                title = str(payload.get("title") or "").strip()
                if not title:
                    raise InspirationValidationError("title is required (or provide a resolvable source_url)")
                media_fields, any_dl, item_warnings, saved_paths = _ingest_single_item_media(
                    payload,
                    default_download_media=download_media,
                    root=root,
                    client=http_client,
                    pacer=pacer,
                    max_retries=max_retries,
                )
                merged = {**payload, **media_fields, "title": title}
                return idx, merged, any_dl, item_warnings, saved_paths, None
            except Exception as exc:
                return idx, None, False, [], [], str(exc)

        ingested_results: list[tuple[int, dict[str, Any] | None, bool, list[str], list[str], str | None]]
        if work_items:
            dl_workers = min(workers, len(work_items))
            if dl_workers <= 1:
                ingested_results = [_ingest_one(pair) for pair in work_items]
            else:
                with ThreadPoolExecutor(max_workers=dl_workers) as pool:
                    ingested_results = list(pool.map(_ingest_one, work_items))
        else:
            ingested_results = []

    # Phase 3: validate ORM rows and commit once.
    rows_to_insert: list[InspirationItem] = []
    media_downloaded_count = 0
    for idx, merged, any_dl, item_warnings, saved_paths, err in ingested_results:
        all_saved_paths.extend(saved_paths)
        if err or merged is None:
            _unlink_saved_files(saved_paths)
            _abort_or_record(idx, err or "Failed to ingest item", item_ref=str(prepared_map[idx].get("_ref") or ""))
            continue
        row = InspirationItem(seed_key=None, is_hidden=False, is_customized=False)
        try:
            _apply_validated_fields(row, merged, partial=False)
        except (InspirationValidationError, ValueError) as exc:
            _unlink_saved_files(saved_paths)
            _abort_or_record(idx, str(exc), item_ref=str(merged.get("_ref") or ""))
            continue
        rows_to_insert.append(row)
        if any_dl:
            media_downloaded_count += 1
        for warn in item_warnings:
            warnings.append({"index": idx, "ref": str(merged.get("_ref") or ""), "warning": warn})

    if rows_to_insert:
        db.add_all(rows_to_insert)
        db.commit()
        for row in rows_to_insert:
            db.refresh(row)

    created = [serialize_inspiration(row) for row in rows_to_insert]
    return {
        "created": created,
        "skipped": skipped,
        "errors": errors,
        "warnings": warnings,
        "summary": {
            "requested": len(items),
            "created_count": len(created),
            "skipped_count": len(skipped),
            "error_count": len(errors),
            "media_downloaded_count": media_downloaded_count,
        },
    }
