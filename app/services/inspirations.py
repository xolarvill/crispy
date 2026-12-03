"""Service layer for the editable Inspiration Library ("灵感库")."""
from __future__ import annotations

import base64
import binascii
import io
import re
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

DEFAULT_INSPIRATIONS: tuple[dict[str, Any], ...] = (
    {
        "seed_key": "product_hero",
        "title": "商品主图 · 浅底目录照",
        "media_type": "image",
        "media_url": "/dress.jpg",
        "poster_url": "",
        "prompt": (
            "为参考图中的木柄鞋刷拍一张方形商品目录照。刷柄从左下向右上延伸，"
            "镜头从略高于桌面的角度看过去，同时看清柄尾轮廓和刷毛长度。"
            "浅灰背景平整连续，一侧柔光勾出木纹，刷毛下方保留细窄接触阴影。"
            "整件商品入镜，四周留出裁切余量。照参考图保留形状、颜色和已有标记，"
            "画面只出现这一把鞋刷。"
        ),
        "category": "商品主图",
        "tags": ["目录照", "浅灰底", "柔光", "电商主图"],
        "credit_name": "crispy 内置库",
        "credit_url": "",
        "notes": "浅底目录照 · 完整识别商品结构与轮廓，适合首图与产品卡。",
        "sort_order": 10,
    },
    {
        "seed_key": "in_use",
        "title": "功能演示 · 动作近景",
        "media_type": "image",
        "media_url": "/silver.jpg",
        "poster_url": "",
        "prompt": (
            "拍一张木柄鞋刷接触皮鞋的竖幅近景。鞋面占画面下半部，手从右侧握住刷柄，"
            "镜头与接触面近乎齐平。对焦在毛尖顺着皮革曲面轻微弯曲的位置，"
            "让侧光分开黑色刷毛与深色皮面。保留一段清晰的刷柄和鞋头轮廓，"
            "让读者能认出动作。依照产品参考图还原刷毛与柄身的连接方式，背景保持安静。"
        ),
        "category": "场景演示",
        "tags": ["动作近景", "人手交互", "侧光", "竖幅"],
        "credit_name": "crispy 内置库",
        "credit_url": "",
        "notes": "动作近景 · 看清产品如何工作与接触面细节。",
        "sort_order": 20,
    },
    {
        "seed_key": "material_close_up",
        "title": "材质特写 · 局部摄影",
        "media_type": "image",
        "media_url": "/robe.jpg",
        "poster_url": "",
        "prompt": (
            "为一只素色陶杯拍材质细节图。让杯口弧线穿过画面上半部，"
            "正面留出一片连续釉面，焦点放在杯沿与杯壁交界处。"
            "从侧后方打一道宽柔光，用高光向暗部的过渡表现曲率。"
            "杯外背景取釉色的低对比邻近色。按照参考图呈现真实纹理、色泽和边缘厚度，"
            "只突出能够从原物辨认的工艺细节。"
        ),
        "category": "材质细节",
        "tags": ["微距", "釉面质感", "工艺细节", "低对比"],
        "credit_name": "crispy 内置库",
        "credit_url": "",
        "notes": "局部摄影 · 呈现触感、光线过渡与工艺细节。",
        "sort_order": 30,
    },
    {
        "seed_key": "in_context",
        "title": "使用场景 · 生活方式摄影",
        "media_type": "image",
        "media_url": "/dress.jpg",
        "poster_url": "",
        "prompt": (
            "拍一张玄关里的帆布托特包。包放在矮凳边沿，一只手正提起其中一侧提带；"
            "另一侧自然垂下。用与凳面接近的机位拍摄，让包底、提带和手之间的位置关系清晰。"
            "门外的晨光沿布面擦过，后景只保留虚焦的门框。"
            "以参考图为准还原织纹、包型与已有印花，让手提供尺度，画面里不加促销文字。"
        ),
        "category": "场景演示",
        "tags": ["生活方式", "自然晨光", "空间尺度", "家居场景"],
        "credit_name": "crispy 内置库",
        "credit_url": "",
        "notes": "生活方式摄影 · 交代真实空间与比例尺度。",
        "sort_order": 40,
    },
    {
        "seed_key": "social_cover",
        "title": "社媒封面 · 留白构图",
        "media_type": "image",
        "media_url": "/silver.jpg",
        "poster_url": "",
        "prompt": (
            "为咖啡新品制作一张 3:4 竖版封面底图。参考包装立在画面右下方，正面朝向镜头，"
            "标签保持可读。左上三分之一是受窗光照亮的平静墙面，供后期排两行深色标题。"
            "桌面与背景的交界线落在标题区下方，柔和阴影朝右延伸。"
            "保留品牌包装上的原有文字和配色，底图不另行生成标题或角标。"
        ),
        "category": "社媒封面",
        "tags": ["3:4 竖版", "标题留白", "小红书/社媒", "窗光"],
        "credit_name": "crispy 内置库",
        "credit_url": "",
        "notes": "竖版图文 · 为后期排版标题与角标预留干净空间。",
        "sort_order": 50,
    },
    {
        "seed_key": "narrative_illustration",
        "title": "叙事插画 · 木刻版画风",
        "media_type": "image",
        "media_url": "/robe.jpg",
        "poster_url": "",
        "prompt": (
            "画一幅雨后街角面馆的竖幅木刻版画。从街对面的屋檐下望去，"
            "门内的人俯身把一碗面端上桌。以大片墨黑压住近处屋檐，"
            "用短促的白色刻线勾出蒸汽、湿石板和水面倒影。"
            "只给店内灯光留一小块暖橙色，让视线沿倒影回到门口。"
            "画面边缘保留木板纹路，招牌只画轮廓。"
        ),
        "category": "插画风格",
        "tags": ["木刻版画", "明暗对比", "局部暖色", "故事感"],
        "credit_name": "crispy 内置库",
        "credit_url": "",
        "notes": "木刻版画 · 通过强明暗与单一暖色焦点建立叙事感。",
        "sort_order": 60,
    },
)

_SEED_BY_KEY: dict[str, dict[str, Any]] = {item["seed_key"]: item for item in DEFAULT_INSPIRATIONS}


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
    for seed_key, seed in _SEED_BY_KEY.items():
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


def ingest_inspiration_media(
    *,
    local_path: str | None = None,
    data_uri: str | None = None,
    media_url: str | None = None,
    media_type: str | None = None,
    download_media: bool = True,
    root: Path | None = None,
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
                chunks: list[bytes] = []
                total = 0
                with httpx.Client(
                    timeout=20.0,
                    follow_redirects=True,
                    headers={"User-Agent": "crispy-workbench-mcp/0.1"},
                ) as client:
                    with client.stream("GET", validated_url) as resp:
                        resp.raise_for_status()
                        content_type = (resp.headers.get("content-type") or "").split(";", 1)[0].strip().lower()
                        if content_type.startswith("text/") or content_type == "application/json":
                            return {
                                "media_url": validated_url,
                                "media_type": inferred_type,
                                "media_downloaded": False,
                                "download_warning": (
                                    f"Remote URL returned non-media content ({content_type}); "
                                    "kept original URL. Pass the direct image/video URL in media_url "
                                    "and the post URL in credit_url."
                                ),
                            }
                        for chunk in resp.iter_bytes():
                            total += len(chunk)
                            if total > MAX_UPLOAD_BYTES:
                                return {
                                    "media_url": validated_url,
                                    "media_type": inferred_type,
                                    "media_downloaded": False,
                                    "download_warning": "Remote media exceeded the 50 MB limit; kept remote URL.",
                                }
                            chunks.append(chunk)
                raw = b"".join(chunks)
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
