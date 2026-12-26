"""Portable, WAL-safe export/import/sync bundles for the Inspiration Library.

Bundle format (schema_version = 1), identical for folders and .zip archives:
  manifest.json                  UTF-8 JSON metadata with portable media paths
  media/<sha256[:16]><ext>       Content-addressed image/video blobs
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import shutil
import tempfile
from typing import Any, Literal
import zipfile

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.data.models import InspirationItem
from app.services.inspiration_import import canonicalize_inspiration_url
from app.services.inspirations import (
    ALLOWED_IMAGE_EXTS,
    ALLOWED_MEDIA_TYPES,
    ALLOWED_VIDEO_EXTS,
    InspirationValidationError,
    MAX_UPLOAD_BYTES,
    _apply_validated_fields,
    _effective_media_items,
)

SCHEMA_VERSION = 1
MAX_ZIP_TOTAL_BYTES = 2 * 1024 * 1024 * 1024  # 2 GB safety cap
_ALLOWED_EXTS = ALLOWED_IMAGE_EXTS | ALLOWED_VIDEO_EXTS
ConflictStrategy = Literal["update_newer", "skip", "overwrite"]


def _parse_utc(raw: str | datetime | None) -> datetime | None:
    if raw is None:
        return None
    if isinstance(raw, datetime):
        return raw.replace(tzinfo=timezone.utc) if raw.tzinfo is None else raw.astimezone(timezone.utc)
    cleaned = str(raw).strip()
    if not cleaned:
        return None
    if cleaned.endswith("Z"):
        cleaned = f"{cleaned[:-1]}+00:00"
    try:
        parsed = datetime.fromisoformat(cleaned)
    except ValueError:
        return None
    return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed.astimezone(timezone.utc)


def _format_utc(raw: str | datetime | None) -> str | None:
    dt = _parse_utc(raw)
    return dt.isoformat() if dt is not None else None


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _is_remote_or_inline_uri(uri: str) -> bool:
    lower = uri.lower()
    return lower.startswith(("http://", "https://", "data:", "blob:"))


def _resolve_local_media_file(uri: str, *, root: Path | None = None) -> Path | None:
    cleaned = (uri or "").strip()
    if not cleaned or _is_remote_or_inline_uri(cleaned):
        return None
    candidate = Path(cleaned).expanduser()
    if candidate.is_absolute():
        resolved = candidate.resolve()
        return resolved if resolved.is_file() else None
    if cleaned.startswith("/"):
        # Root-relative web path (e.g. /dress.jpg) — skip unless an actual local file exists.
        return None
    base = root.resolve() if root else Path.cwd().resolve()
    resolved = (base / candidate).resolve()
    if resolved.is_file():
        return resolved
    fallback = (Path.cwd().resolve() / candidate).resolve()
    if fallback.is_file():
        return fallback
    return None


def _store_media_into_assets(filename: str, content: bytes, *, sha256_hex: str) -> tuple[str, bool]:
    """Persist content-addressed media under assets/inspirations/. Returns (media_url, was_written)."""
    ext = Path(filename).suffix.lower()
    if ext not in _ALLOWED_EXTS:
        raise InspirationValidationError(f"Unsupported media file extension '{ext or '(none)'}'")
    if not content:
        raise InspirationValidationError("Media file is empty")
    if len(content) > MAX_UPLOAD_BYTES:
        raise InspirationValidationError("Media file exceeds the 50 MB limit")

    target_dir = get_settings().assets_dir / "inspirations"
    target_dir.mkdir(parents=True, exist_ok=True)
    target_path = (target_dir / f"{sha256_hex[:16]}{ext}").resolve()

    was_written = False
    if target_path.is_file() and target_path.stat().st_size == len(content):
        was_written = False
    else:
        target_path.write_bytes(content)
        was_written = True

    cwd_resolved = Path.cwd().resolve()
    if target_path.is_relative_to(cwd_resolved):
        return target_path.relative_to(cwd_resolved).as_posix(), was_written
    return str(target_path), was_written


def _validate_bundle_relpath(relpath: str) -> str:
    cleaned = (relpath or "").strip().replace("\\", "/")
    if not cleaned:
        raise InspirationValidationError("Bundle media path is empty")
    if cleaned.startswith("/") or (len(cleaned) >= 2 and cleaned[1] == ":"):
        raise InspirationValidationError(f"Unsafe absolute bundle media path: {relpath}")
    pure = PurePosixPath(cleaned)
    parts = pure.parts
    if any(part in ("..", ".", "") for part in parts):
        raise InspirationValidationError(f"Unsafe bundle media path: {relpath}")
    if len(parts) != 2 or parts[0] != "media":
        raise InspirationValidationError(f"Bundle media path must be under 'media/': {relpath}")
    ext = pure.suffix.lower()
    if ext not in _ALLOWED_EXTS:
        raise InspirationValidationError(f"Unsupported bundle media extension '{ext or '(none)'}'")
    return pure.as_posix()


def _item_match_key(item: dict[str, Any]) -> tuple[str | None, str]:
    raw_id = str(item.get("id") or "").strip() or None
    canon = canonicalize_inspiration_url(item.get("credit_url"))
    return raw_id, canon


def _sort_manifest_items(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(
        items,
        key=lambda item: (
            int(item.get("sort_order") or 0),
            str(item.get("created_at") or ""),
            str(item.get("id") or ""),
        ),
    )


def _load_filtered_rows(
    db: Session,
    *,
    category: str | None = None,
    tags: list[str] | None = None,
    include_hidden: bool = False,
) -> list[InspirationItem]:
    stmt = select(InspirationItem).order_by(
        InspirationItem.sort_order.asc(),
        InspirationItem.created_at.asc(),
        InspirationItem.id.asc(),
    )
    rows = list(db.scalars(stmt).all())
    if not include_hidden:
        rows = [row for row in rows if not row.is_hidden]
    cat_filter = (category or "").strip()
    if cat_filter and cat_filter != "all":
        rows = [row for row in rows if row.category == cat_filter]
    required_tags = [str(tag).strip().lower() for tag in (tags or []) if str(tag).strip()]
    if required_tags:
        rows = [
            row
            for row in rows
            if all(req in {str(tag).strip().lower() for tag in (row.tags or [])} for req in required_tags)
        ]
    return rows


def _prepare_export_data(
    db: Session,
    *,
    category: str | None = None,
    tags: list[str] | None = None,
    include_hidden: bool = False,
    root: Path | None = None,
) -> tuple[list[dict[str, Any]], dict[str, Path], list[str]]:
    """Convert DB rows to manifest dicts and a map of bundle relpath -> source Path."""
    rows = _load_filtered_rows(db, category=category, tags=tags, include_hidden=include_hidden)
    manifest_items: list[dict[str, Any]] = []
    media_sources: dict[str, Path] = {}
    warnings: list[str] = []

    def _export_uri(raw_uri: str, *, item_title: str) -> tuple[str, str | None]:
        cleaned = (raw_uri or "").strip()
        if not cleaned:
            return "", None
        if _is_remote_or_inline_uri(cleaned):
            return cleaned, None
        local_file = _resolve_local_media_file(cleaned, root=root)
        if local_file is None:
            warnings.append(f"Missing local media for '{item_title}': {cleaned}")
            return cleaned, None
        ext = local_file.suffix.lower()
        if ext not in _ALLOWED_EXTS:
            warnings.append(f"Unsupported local media extension for '{item_title}': {cleaned}")
            return cleaned, None
        digest = _sha256_file(local_file)
        rel = f"media/{digest[:16]}{ext}"
        media_sources.setdefault(rel, local_file)
        return rel, digest

    for row in rows:
        exported_media: list[dict[str, Any]] = []
        for entry in _effective_media_items(row):
            m_url, m_sha = _export_uri(entry["media_url"], item_title=row.title)
            p_url, p_sha = _export_uri(entry.get("poster_url", ""), item_title=row.title)
            media_record: dict[str, Any] = {
                "media_type": entry["media_type"],
                "media_url": m_url,
                "poster_url": p_url,
            }
            if m_sha:
                media_record["sha256"] = m_sha
            if p_sha:
                media_record["poster_sha256"] = p_sha
            exported_media.append(media_record)

        primary_type = exported_media[0]["media_type"] if exported_media else (
            row.media_type if row.media_type in ALLOWED_MEDIA_TYPES else "image"
        )
        manifest_items.append(
            {
                "id": row.id,
                "title": row.title,
                "prompt": row.prompt or "",
                "category": row.category or "general",
                "tags": list(row.tags or []),
                "credit_name": row.credit_name or "",
                "model": row.model or "",
                "credit_url": row.credit_url or "",
                "notes": row.notes or "",
                "sort_order": int(row.sort_order or 0),
                "media_type": primary_type,
                "media_items": exported_media,
                "created_at": _format_utc(row.created_at),
                "updated_at": _format_utc(row.updated_at),
            }
        )

    return manifest_items, media_sources, warnings


def _merge_manifest_items(
    existing_items: list[dict[str, Any]],
    exported_items: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    merged: list[dict[str, Any]] = []
    by_id: dict[str, int] = {}
    by_canon: dict[str, int] = {}

    def _register(idx: int, item: dict[str, Any]) -> None:
        item_id, canon = _item_match_key(item)
        if item_id:
            by_id[item_id] = idx
        if canon:
            by_canon[canon] = idx

    def _is_newer(candidate: dict[str, Any], current: dict[str, Any]) -> bool:
        cand_dt = _parse_utc(candidate.get("updated_at"))
        curr_dt = _parse_utc(current.get("updated_at"))
        if cand_dt is not None and curr_dt is not None:
            return cand_dt >= curr_dt
        if cand_dt is not None and curr_dt is None:
            return True
        return False

    for item in existing_items:
        if not isinstance(item, dict):
            continue
        idx = len(merged)
        merged.append(item)
        _register(idx, item)

    for item in exported_items:
        item_id, canon = _item_match_key(item)
        match_idx = by_id.get(item_id) if item_id else None
        if match_idx is None and canon:
            match_idx = by_canon.get(canon)
        if match_idx is None:
            idx = len(merged)
            merged.append(item)
            _register(idx, item)
        elif _is_newer(item, merged[match_idx]):
            merged[match_idx] = item
            _register(match_idx, item)

    return _sort_manifest_items(merged)


def export_inspirations_bundle(
    db: Session,
    target_dir: Path,
    *,
    category: str | None = None,
    tags: list[str] | None = None,
    include_hidden: bool = False,
    merge_existing: bool = True,
    root: Path | None = None,
) -> dict[str, Any]:
    """Export inspirations to a directory bundle (manifest.json + incremental media/)."""
    target_dir = Path(target_dir).expanduser().resolve()
    media_dir = target_dir / "media"
    media_dir.mkdir(parents=True, exist_ok=True)

    exported_items, media_sources, warnings = _prepare_export_data(
        db,
        category=category,
        tags=tags,
        include_hidden=include_hidden,
        root=root,
    )

    copied = 0
    reused = 0
    for rel, src_path in sorted(media_sources.items()):
        dest = target_dir / rel
        if dest.is_file() and dest.stat().st_size == src_path.stat().st_size:
            reused += 1
        else:
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src_path, dest)
            copied += 1

    manifest_path = target_dir / "manifest.json"
    final_items = exported_items
    if merge_existing and manifest_path.is_file():
        try:
            existing_manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            if (
                isinstance(existing_manifest, dict)
                and int(existing_manifest.get("schema_version") or 0) == SCHEMA_VERSION
                and isinstance(existing_manifest.get("items"), list)
            ):
                final_items = _merge_manifest_items(existing_manifest["items"], exported_items)
        except (OSError, ValueError) as exc:
            warnings.append(f"Could not merge existing manifest.json ({exc}); overwrote it.")
            final_items = _sort_manifest_items(exported_items)
    else:
        final_items = _sort_manifest_items(exported_items)

    manifest = {
        "schema_version": SCHEMA_VERSION,
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "items": final_items,
    }
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    return {
        "target_dir": str(target_dir),
        "item_count": len(final_items),
        "media_files_total": len(media_sources),
        "media_files_copied": copied,
        "media_files_reused": reused,
        "warnings": warnings,
    }


def _import_media_uri(
    raw_uri: str,
    *,
    source_dir: Path,
    item_title: str,
    warnings: list[str],
) -> tuple[str, bool]:
    cleaned = (raw_uri or "").strip()
    if not cleaned:
        return "", False
    if _is_remote_or_inline_uri(cleaned):
        return cleaned, False
    if cleaned.startswith("/") and not cleaned.startswith("/media/"):
        return cleaned, False
    rel = _validate_bundle_relpath(cleaned)
    src_path = (source_dir / rel).resolve()
    source_root = source_dir.resolve()
    if not src_path.is_relative_to(source_root) or not src_path.is_file():
        warnings.append(f"Missing bundle media file for '{item_title}': {rel}")
        return "", False
    if src_path.stat().st_size > MAX_UPLOAD_BYTES:
        raise InspirationValidationError(f"Bundle media file exceeds 50 MB limit: {rel}")
    content = src_path.read_bytes()
    digest = _sha256_bytes(content)
    stored_url, was_written = _store_media_into_assets(src_path.name, content, sha256_hex=digest)
    return stored_url, was_written


def import_inspirations_bundle(
    db: Session,
    source_dir: Path,
    *,
    conflict_strategy: ConflictStrategy = "update_newer",
    root: Path | None = None,  # noqa: ARG001 - kept for signature symmetry
) -> dict[str, Any]:
    """Import inspirations from a directory bundle idempotently with conflict handling."""
    if conflict_strategy not in ("update_newer", "skip", "overwrite"):
        raise InspirationValidationError(f"Invalid conflict_strategy '{conflict_strategy}'")

    source_dir = Path(source_dir).expanduser().resolve()
    manifest_path = source_dir / "manifest.json"
    if not manifest_path.is_file():
        raise InspirationValidationError(f"Bundle manifest.json not found in {source_dir}")

    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise InspirationValidationError(f"Failed to read manifest.json: {exc}") from exc

    if not isinstance(manifest, dict) or int(manifest.get("schema_version") or 0) != SCHEMA_VERSION:
        raise InspirationValidationError(f"Unsupported bundle schema_version (expected {SCHEMA_VERSION})")
    raw_items = manifest.get("items")
    if not isinstance(raw_items, list):
        raise InspirationValidationError("manifest.json 'items' must be a list")

    existing_rows = list(db.scalars(select(InspirationItem)).all())
    by_id: dict[str, InspirationItem] = {row.id: row for row in existing_rows}
    by_canon: dict[str, InspirationItem] = {}
    for row in existing_rows:
        if row.is_hidden:
            continue
        canon = canonicalize_inspiration_url(row.credit_url)
        if canon and canon not in by_canon:
            by_canon[canon] = row

    created: list[dict[str, str]] = []
    updated: list[dict[str, str]] = []
    skipped: list[dict[str, str]] = []
    errors: list[dict[str, Any]] = []
    warnings: list[str] = []
    media_files_imported = 0

    for idx, entry in enumerate(raw_items):
        if not isinstance(entry, dict):
            errors.append({"index": idx, "error": "Item entry must be an object"})
            continue
        title = str(entry.get("title") or "").strip()
        if not title:
            errors.append({"index": idx, "error": "Item title is required"})
            continue

        item_id, canon = _item_match_key(entry)
        existing_row = by_id.get(item_id) if item_id else None
        if existing_row is None and canon:
            existing_row = by_canon.get(canon)

        try:
            incoming_media_raw = entry.get("media_items")
            if isinstance(incoming_media_raw, list) and incoming_media_raw:
                imported_media: list[dict[str, str]] = []
                for m in incoming_media_raw:
                    if not isinstance(m, dict):
                        continue
                    m_type = str(m.get("media_type") or "image").strip().lower()
                    if m_type not in ALLOWED_MEDIA_TYPES:
                        m_type = "image"
                    m_url, m_written = _import_media_uri(
                        str(m.get("media_url") or ""),
                        source_dir=source_dir,
                        item_title=title,
                        warnings=warnings,
                    )
                    if m_written:
                        media_files_imported += 1
                    p_url, p_written = _import_media_uri(
                        str(m.get("poster_url") or ""),
                        source_dir=source_dir,
                        item_title=title,
                        warnings=warnings,
                    )
                    if p_written:
                        media_files_imported += 1
                    if m_url:
                        imported_media.append(
                            {
                                "media_type": m_type,
                                "media_url": m_url,
                                "poster_url": p_url,
                            }
                        )
            else:
                imported_media = []

            fallback_type = str(entry.get("media_type") or "image").strip().lower()
            if fallback_type not in ALLOWED_MEDIA_TYPES:
                fallback_type = "image"

            payload: dict[str, Any] = {
                "title": title,
                "prompt": str(entry.get("prompt") or ""),
                "category": str(entry.get("category") or "general"),
                "tags": entry.get("tags") if isinstance(entry.get("tags"), list) else [],
                "credit_name": str(entry.get("credit_name") or ""),
                "model": str(entry.get("model") or ""),
                "credit_url": str(entry.get("credit_url") or ""),
                "notes": str(entry.get("notes") or ""),
                "sort_order": int(entry.get("sort_order") or 0),
                "media_type": imported_media[0]["media_type"] if imported_media else fallback_type,
                "media_items": imported_media,
            }

            incoming_updated = _parse_utc(entry.get("updated_at"))
            incoming_created = _parse_utc(entry.get("created_at"))

            if existing_row is None:
                row_kwargs: dict[str, Any] = {
                    "seed_key": None,
                    "is_hidden": False,
                    "is_customized": False,
                }
                if item_id and len(item_id) <= 36 and item_id not in by_id:
                    row_kwargs["id"] = item_id
                if incoming_created is not None:
                    row_kwargs["created_at"] = incoming_created
                if incoming_updated is not None:
                    row_kwargs["updated_at"] = incoming_updated
                row = InspirationItem(**row_kwargs)
                _apply_validated_fields(row, payload, partial=False)
                db.add(row)
                db.flush()
                by_id[row.id] = row
                if canon:
                    by_canon[canon] = row
                created.append({"id": row.id, "title": row.title})
            else:
                if conflict_strategy == "skip":
                    skipped.append({"id": existing_row.id, "title": existing_row.title, "reason": "exists_skip"})
                    continue
                if conflict_strategy == "update_newer":
                    local_updated = _parse_utc(existing_row.updated_at)
                    is_newer = (
                        incoming_updated is not None
                        and (local_updated is None or incoming_updated > local_updated)
                    )
                    fills_prompt = bool(payload["prompt"].strip()) and not (existing_row.prompt or "").strip()
                    fills_notes = bool(payload["notes"].strip()) and not (existing_row.notes or "").strip()
                    fills_model = bool(payload["model"].strip()) and not (existing_row.model or "").strip()
                    if not is_newer and not fills_prompt and not fills_notes and not fills_model:
                        skipped.append({"id": existing_row.id, "title": existing_row.title, "reason": "local_newer_or_equal"})
                        continue
                    if not is_newer:
                        # Only fill empty prompt/notes/model without clobbering newer local metadata.
                        fill_patch: dict[str, Any] = {}
                        if fills_prompt:
                            fill_patch["prompt"] = payload["prompt"]
                        if fills_notes:
                            fill_patch["notes"] = payload["notes"]
                        if fills_model:
                            fill_patch["model"] = payload["model"]
                        _apply_validated_fields(existing_row, fill_patch, partial=True)
                    else:
                        _apply_validated_fields(existing_row, payload, partial=False)
                        existing_row.is_hidden = False
                        if incoming_updated is not None:
                            existing_row.updated_at = incoming_updated
                    updated.append({"id": existing_row.id, "title": existing_row.title})
                else:
                    _apply_validated_fields(existing_row, payload, partial=False)
                    existing_row.is_hidden = False
                    if incoming_updated is not None:
                        existing_row.updated_at = incoming_updated
                    updated.append({"id": existing_row.id, "title": existing_row.title})
                if canon:
                    by_canon[canon] = existing_row
        except (InspirationValidationError, ValueError) as exc:
            errors.append({"index": idx, "title": title, "error": str(exc)})

    if created or updated:
        db.commit()

    return {
        "created": created,
        "updated": updated,
        "skipped": skipped,
        "errors": errors,
        "warnings": warnings,
        "summary": {
            "total_in_bundle": len(raw_items),
            "created_count": len(created),
            "updated_count": len(updated),
            "skipped_count": len(skipped),
            "error_count": len(errors),
            "media_files_imported": media_files_imported,
        },
    }


def sync_inspirations_folder(
    db: Session,
    folder: Path,
    *,
    conflict_strategy: ConflictStrategy = "update_newer",
    root: Path | None = None,
) -> dict[str, Any]:
    """Two-way sync: import from folder (if manifest exists), then merge-export back."""
    folder = Path(folder).expanduser().resolve()
    import_result: dict[str, Any] | None = None
    if (folder / "manifest.json").is_file():
        import_result = import_inspirations_bundle(
            db,
            folder,
            conflict_strategy=conflict_strategy,
            root=root,
        )
    export_result = export_inspirations_bundle(
        db,
        folder,
        merge_existing=True,
        root=root,
    )
    return {
        "folder": str(folder),
        "import": import_result,
        "export": export_result,
    }


def export_inspirations_zip(
    db: Session,
    *,
    output_path: Path | None = None,
    category: str | None = None,
    tags: list[str] | None = None,
    include_hidden: bool = False,
    root: Path | None = None,
) -> tuple[bytes | None, dict[str, Any]]:
    """Export inspirations as a portable .zip archive."""
    exported_items, media_sources, warnings = _prepare_export_data(
        db,
        category=category,
        tags=tags,
        include_hidden=include_hidden,
        root=root,
    )
    final_items = _sort_manifest_items(exported_items)
    manifest = {
        "schema_version": SCHEMA_VERSION,
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "items": final_items,
    }
    manifest_bytes = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")

    summary: dict[str, Any] = {
        "item_count": len(final_items),
        "media_files_total": len(media_sources),
        "warnings": warnings,
    }

    if output_path is not None:
        dest = Path(output_path).expanduser().resolve()
        dest.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(dest, mode="w") as zf:
            zf.writestr("manifest.json", manifest_bytes, compress_type=zipfile.ZIP_DEFLATED)
            for rel, src_path in sorted(media_sources.items()):
                zf.write(src_path, arcname=rel, compress_type=zipfile.ZIP_STORED)
        summary["output_path"] = str(dest)
        summary["size_bytes"] = dest.stat().st_size
        return None, summary

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, mode="w") as zf:
        zf.writestr("manifest.json", manifest_bytes, compress_type=zipfile.ZIP_DEFLATED)
        for rel, src_path in sorted(media_sources.items()):
            zf.write(src_path, arcname=rel, compress_type=zipfile.ZIP_STORED)
    zip_bytes = buf.getvalue()
    summary["size_bytes"] = len(zip_bytes)
    return zip_bytes, summary


def import_inspirations_zip(
    db: Session,
    zip_source: bytes | Path,
    *,
    conflict_strategy: ConflictStrategy = "update_newer",
    root: Path | None = None,
) -> dict[str, Any]:
    """Safely extract and import inspirations from a .zip bundle."""
    source_obj: io.BytesIO | Path
    if isinstance(zip_source, (bytes, bytearray)):
        if not zip_source:
            raise InspirationValidationError("Uploaded zip file is empty")
        source_obj = io.BytesIO(zip_source)
    else:
        resolved_zip = Path(zip_source).expanduser().resolve()
        if not resolved_zip.is_file():
            raise InspirationValidationError(f"Zip bundle not found: {zip_source}")
        source_obj = resolved_zip

    try:
        with zipfile.ZipFile(source_obj, mode="r") as zf:
            members = zf.infolist()
            total_uncompressed = 0
            allowed_members: list[tuple[zipfile.ZipInfo, str]] = []
            has_manifest = False

            for info in members:
                if info.is_dir():
                    continue
                norm_name = info.filename.replace("\\", "/")
                if norm_name.startswith("/") or (len(norm_name) >= 2 and norm_name[1] == ":"):
                    raise InspirationValidationError(f"Unsafe absolute path in zip archive: {info.filename}")
                if ".." in PurePosixPath(norm_name).parts:
                    raise InspirationValidationError(f"Unsafe traversal path in zip archive: {info.filename}")
                total_uncompressed += info.file_size
                if total_uncompressed > MAX_ZIP_TOTAL_BYTES:
                    raise InspirationValidationError("Zip archive exceeds maximum allowed uncompressed size (2 GB)")
                if norm_name == "manifest.json":
                    if info.file_size > MAX_UPLOAD_BYTES:
                        raise InspirationValidationError("manifest.json exceeds 50 MB limit")
                    allowed_members.append((info, "manifest.json"))
                    has_manifest = True
                elif norm_name.startswith("media/"):
                    validated_rel = _validate_bundle_relpath(norm_name)
                    if info.file_size > MAX_UPLOAD_BYTES:
                        raise InspirationValidationError(f"Media file in zip exceeds 50 MB limit: {validated_rel}")
                    allowed_members.append((info, validated_rel))

            if not has_manifest:
                raise InspirationValidationError("Zip archive is missing manifest.json")

            with tempfile.TemporaryDirectory(prefix="crispy-insp-import-") as tmp_dir_str:
                tmp_dir = Path(tmp_dir_str).resolve()
                for info, rel_dest in allowed_members:
                    target = (tmp_dir / rel_dest).resolve()
                    if not target.is_relative_to(tmp_dir):
                        raise InspirationValidationError(f"Unsafe extraction target in zip archive: {info.filename}")
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with zf.open(info, mode="r") as src_fh, target.open("wb") as dst_fh:
                        shutil.copyfileobj(src_fh, dst_fh)
                return import_inspirations_bundle(
                    db,
                    tmp_dir,
                    conflict_strategy=conflict_strategy,
                    root=root,
                )
    except zipfile.BadZipFile as exc:
        raise InspirationValidationError(f"Invalid zip archive: {exc}") from exc


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m app.services.inspiration_sync",
        description="Export, import, or two-way sync Crispy Inspiration Library bundles across Windows/macOS.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_exp = sub.add_parser("export", help="Export inspirations to a folder or .zip archive.")
    p_exp.add_argument("target", help="Destination folder or .zip file path.")
    p_exp.add_argument("--no-merge", action="store_true", help="Do not merge with an existing folder manifest.json.")
    p_exp.add_argument("--category", default="", help="Optional category filter.")
    p_exp.add_argument("--tag", action="append", default=[], help="Optional tag filter (repeatable).")
    p_exp.add_argument("--include-hidden", action="store_true", help="Include hidden default items.")

    p_imp = sub.add_parser("import", help="Import inspirations from a folder or .zip archive.")
    p_imp.add_argument("source", help="Source folder or .zip file path.")
    p_imp.add_argument(
        "--on-conflict",
        choices=("update_newer", "skip", "overwrite"),
        default="update_newer",
        help="Conflict strategy for existing items matched by ID or canonical credit_url.",
    )

    p_sync = sub.add_parser("sync", help="Two-way sync with a shared folder (import then merge-export).")
    p_sync.add_argument("folder", help="Shared folder path (e.g. Syncthing / iCloud / OneDrive / Dropbox).")
    p_sync.add_argument(
        "--on-conflict",
        choices=("update_newer", "skip", "overwrite"),
        default="update_newer",
        help="Conflict strategy during the import phase.",
    )

    args = parser.parse_args(argv)

    from app.data.session import SessionLocal, init_db

    init_db()
    with SessionLocal() as db:
        if args.command == "export":
            target_path = Path(args.target)
            if target_path.suffix.lower() == ".zip":
                _, result = export_inspirations_zip(
                    db,
                    output_path=target_path,
                    category=args.category or None,
                    tags=args.tag or None,
                    include_hidden=args.include_hidden,
                )
            else:
                result = export_inspirations_bundle(
                    db,
                    target_path,
                    category=args.category or None,
                    tags=args.tag or None,
                    include_hidden=args.include_hidden,
                    merge_existing=not args.no_merge,
                )
        elif args.command == "import":
            source_path = Path(args.source)
            if source_path.suffix.lower() == ".zip":
                result = import_inspirations_zip(db, source_path, conflict_strategy=args.on_conflict)
            else:
                result = import_inspirations_bundle(db, source_path, conflict_strategy=args.on_conflict)
        else:
            result = sync_inspirations_folder(
                db,
                Path(args.folder),
                conflict_strategy=args.on_conflict,
            )

    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
