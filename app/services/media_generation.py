"""Execution-agnostic AIGC control plane: preferences, portable work orders, universal ingestion, and trust ledger."""
from __future__ import annotations

import base64
import io
import re
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
from PIL import Image
from sqlalchemy import desc, or_, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.data.models import (
    AigcEnginePreference,
    AigcModalityPreference,
    Artifact,
    ArtifactTrustVote,
    MediaGenerationRequest,
    PipelineRun,
    VariantAsset,
)
from app.schemas.boards import BoardAssetNode
from app.services.board_tools import BoardToolSession
from app.services.boards import board_context_for_run

GENERATION_TIERS = ("harness_native", "external_gateway", "builtin", "unknown")

_DATA_URI_RE = re.compile(r"^data:(image/[a-zA-Z0-9.+-]+);base64,(.+)$", re.DOTALL)
_ANY_DATA_URI_RE = re.compile(r"^data:([a-zA-Z0-9.+/-]+)(?:;[^,]+)?;base64,(.+)$", re.DOTALL)
_IMAGE_FORMAT_TO_EXT = {
    "PNG": "png",
    "JPEG": "jpg",
    "JPG": "jpg",
    "WEBP": "webp",
    "GIF": "gif",
}
_EXT_TO_MIME = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "webp": "image/webp",
    "gif": "image/gif",
    "svg": "image/svg+xml",
    "mp4": "video/mp4",
    "mov": "video/quicktime",
    "m4v": "video/x-m4v",
    "webm": "video/webm",
    "mp3": "audio/mpeg",
    "wav": "audio/wav",
    "m4a": "audio/mp4",
    "ogg": "audio/ogg",
    "flac": "audio/flac",
    "aac": "audio/aac",
    "glb": "model/gltf-binary",
    "gltf": "model/gltf+json",
    "usdz": "model/vnd.usdz+zip",
    "html": "text/html",
    "pdf": "application/pdf",
    "json": "application/json",
    "txt": "text/plain",
}
_MIME_TO_EXT = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/svg+xml": "svg",
    "video/mp4": "mp4",
    "video/quicktime": "mov",
    "video/x-m4v": "m4v",
    "video/webm": "webm",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/mp4": "m4a",
    "audio/ogg": "ogg",
    "audio/flac": "flac",
    "audio/aac": "aac",
    "model/gltf-binary": "glb",
    "model/gltf+json": "gltf",
    "model/vnd.usdz+zip": "usdz",
    "text/html": "html",
    "application/pdf": "pdf",
    "application/json": "json",
    "text/plain": "txt",
}


def _utcnow() -> datetime:
    return datetime.now(UTC)


def normalize_provenance(
    *,
    generation_tier: str = "unknown",
    generator_actor: str = "unknown",
    model_profile_id: str | None = None,
    model_profile_name: str | None = None,
    provider_name: str | None = None,
    provider_protocol: str | None = None,
    model_name: str | None = None,
    modality: str | None = None,
    mime_type: str | None = None,
    engine: str | None = None,
    model_label: str | None = None,
    recipe: dict[str, Any] | None = None,
    derived_from: list[str] | None = None,
    prompt: str = "",
    reference_uris: list[str] | None = None,
    source_asset_uri: str | None = None,
    dimension_card_refs: list[dict[str, Any]] | None = None,
    created_at: str | None = None,
) -> dict[str, Any]:
    tier = (generation_tier or "unknown").strip().lower()
    if tier not in GENERATION_TIERS:
        tier = "unknown"
    actor = (generator_actor or "unknown").strip() or "unknown"
    if actor.startswith("agent:"):
        actor = actor.removeprefix("agent:")
    clean_model_label = (model_label or model_name or model_profile_name or "").strip() or None
    clean_engine = (engine or provider_name or (tier if tier != "unknown" else "") or actor).strip() or None
    clean_derived = list(derived_from or ([source_asset_uri] if source_asset_uri else []))
    return {
        "generation_tier": tier,
        "generator_actor": actor,
        "engine": clean_engine,
        "model_label": clean_model_label,
        "modality": (modality or "").strip().lower() or None,
        "mime_type": (mime_type or "").strip().lower() or None,
        "model_profile_id": model_profile_id,
        "model_profile_name": model_profile_name,
        "provider_name": provider_name,
        "provider_protocol": provider_protocol,
        "model_name": model_name or clean_model_label,
        "prompt": prompt,
        "recipe": dict(recipe or {}),
        "derived_from": clean_derived,
        "reference_uris": list(reference_uris or []),
        "source_asset_uri": source_asset_uri,
        "dimension_card_refs": list(dimension_card_refs or []),
        "created_at": created_at or _utcnow().isoformat(),
    }


def _provenance_from_artifact(row: Artifact) -> dict[str, Any] | None:
    payload = row.payload if isinstance(row.payload, dict) else {}
    prov = payload.get("provenance")
    if isinstance(prov, dict) and prov:
        return dict(prov)
    if row.artifact_type in {"generated_image", "generated_video", "generated_audio", "generated_artifact", "storyboard_frame"}:
        inferred_mod = payload.get("modality") or (
            "video" if row.artifact_type == "generated_video"
            else ("audio" if row.artifact_type == "generated_audio" else "image")
        )
        return normalize_provenance(
            generation_tier="builtin" if payload.get("image_provider") else "unknown",
            generator_actor=str(payload.get("generator_actor") or "pipeline"),
            provider_name=payload.get("image_provider"),
            model_name=payload.get("image_model"),
            modality=str(inferred_mod),
            mime_type=payload.get("mime_type"),
            prompt=str(payload.get("prompt") or ""),
            created_at=row.created_at.isoformat() if row.created_at else None,
        )
    return None


def _provenance_from_variant_asset(row: VariantAsset) -> dict[str, Any] | None:
    payload = row.payload if isinstance(row.payload, dict) else {}
    prov = payload.get("provenance")
    if isinstance(prov, dict) and prov:
        return dict(prov)
    if row.asset_type in {"image", "storyboard_frame"}:
        return normalize_provenance(
            generation_tier=str(payload.get("generation_tier") or ("builtin" if row.provider_name else "unknown")),
            generator_actor=str(payload.get("generator_actor") or row.provider_name or "pipeline"),
            model_profile_id=payload.get("model_profile_id"),
            model_profile_name=payload.get("model_profile_name"),
            provider_name=row.provider_name,
            provider_protocol=payload.get("provider_protocol"),
            model_name=row.model_name,
            prompt=str(row.prompt_summary or payload.get("prompt") or ""),
            created_at=row.created_at.isoformat() if row.created_at else None,
        )
    return None


def find_asset_provenance(db: Session, run_id: str, uri: str | None) -> dict[str, Any] | None:
    clean_uri = (uri or "").strip()
    if not clean_uri:
        return None
    artifact = db.scalar(
        select(Artifact)
        .where(Artifact.run_id == run_id, Artifact.uri == clean_uri)
        .order_by(desc(Artifact.created_at))
    )
    if artifact is not None:
        prov = _provenance_from_artifact(artifact)
        if prov:
            return prov
    asset = db.scalar(
        select(VariantAsset)
        .where(VariantAsset.run_id == run_id, VariantAsset.uri == clean_uri)
        .order_by(desc(VariantAsset.created_at))
    )
    if asset is not None:
        return _provenance_from_variant_asset(asset)
    return None


def provenance_map_for_uris(
    db: Session,
    run_id: str,
    uris: list[str],
) -> dict[str, tuple[str | None, dict[str, Any] | None]]:
    clean_uris = [u for u in uris if u]
    if not clean_uris:
        return {}
    mapping: dict[str, tuple[str | None, dict[str, Any] | None]] = {}
    artifacts = db.scalars(
        select(Artifact)
        .where(Artifact.run_id == run_id, Artifact.uri.in_(clean_uris))
        .order_by(desc(Artifact.created_at))
    ).all()
    for art in artifacts:
        if art.uri not in mapping:
            mapping[art.uri] = (art.id, _provenance_from_artifact(art))
    assets = db.scalars(
        select(VariantAsset)
        .where(VariantAsset.run_id == run_id, VariantAsset.uri.in_(clean_uris))
        .order_by(desc(VariantAsset.created_at))
    ).all()
    for asset in assets:
        if not asset.uri:
            continue
        existing = mapping.get(asset.uri)
        prov = _provenance_from_variant_asset(asset)
        if existing is None:
            mapping[asset.uri] = (asset.id, prov)
        elif existing[1] is None and prov is not None:
            mapping[asset.uri] = (existing[0] or asset.id, prov)
    return mapping


def _resolve_local_file(raw_path: str, *, root: Path | None = None) -> Path | None:
    candidate = Path((raw_path or "").strip()).expanduser()
    if not str(candidate):
        return None
    bases = [candidate] if candidate.is_absolute() else [Path(root or Path.cwd()) / candidate, Path.cwd() / candidate]
    for path in bases:
        try:
            resolved = path.resolve()
        except OSError:
            continue
        if resolved.is_file():
            return resolved
    return None


def _load_image_bytes(
    *,
    local_path: str | None = None,
    image_bytes: bytes | None = None,
    data_uri: str | None = None,
    image_url: str | None = None,
    root: Path | None = None,
) -> tuple[bytes, str]:
    raw: bytes | None = None
    if image_bytes:
        raw = image_bytes
    elif data_uri:
        match = _DATA_URI_RE.match(data_uri.strip())
        if not match:
            raise ValueError("Invalid data_uri image payload")
        raw = base64.b64decode(re.sub(r"\s+", "", match.group(2)))
    elif local_path:
        resolved = _resolve_local_file(local_path, root=root)
        if resolved is None:
            raise ValueError(f"Local image file not found: {local_path}")
        raw = resolved.read_bytes()
    elif image_url:
        clean_url = image_url.strip()
        if not clean_url.lower().startswith(("http://", "https://")):
            raise ValueError("image_url must start with http:// or https://")
        with httpx.Client(timeout=60.0, follow_redirects=True) as client:
            resp = client.get(clean_url)
            resp.raise_for_status()
            raw = resp.content
    else:
        raise ValueError("Provide one of: local_path, data_uri, image_url, or image_bytes")

    try:
        with Image.open(io.BytesIO(raw)) as img:
            img.verify()
        with Image.open(io.BytesIO(raw)) as img:
            fmt = (img.format or "PNG").upper()
    except Exception as exc:
        raise ValueError(f"Payload is not a valid image: {exc}") from exc

    ext = _IMAGE_FORMAT_TO_EXT.get(fmt, "png")
    return raw, ext


def _resolve_board_link_from(session: BoardToolSession, link_from: str | None) -> str | None:
    clean = (link_from or "").strip()
    if not clean:
        return None
    for item in session.scene.items:
        if item.id == clean:
            return item.id
        if isinstance(item, BoardAssetNode) and (item.uri == clean or item.assetId == clean):
            return item.id
    if clean.isdigit():
        return clean
    return None


def _normalize_modality_label(modality: str | None, mime_type: str | None = None) -> str:
    clean = (modality or "").strip().lower()
    if clean:
        return clean
    mime = (mime_type or "").strip().lower()
    if mime.startswith("image/"):
        return "image"
    if mime.startswith("video/"):
        return "video"
    if mime.startswith("audio/"):
        return "audio"
    if mime.startswith("model/") or mime in {"application/octet-stream"}:
        return "3d"
    if mime == "text/html":
        return "html"
    if mime:
        return "document"
    return "image"


def _load_artifact_bytes(
    *,
    local_path: str | None = None,
    raw_bytes: bytes | None = None,
    data_uri: str | None = None,
    source_url: str | None = None,
    mime_type: str | None = None,
    filename_hint: str | None = None,
    root: Path | None = None,
) -> tuple[bytes, str, str, str]:
    raw: bytes | None = None
    inferred_mime = (mime_type or "").strip().lower() or None
    inferred_name = (filename_hint or "").strip() or None

    if raw_bytes is not None:
        raw = raw_bytes
    elif data_uri:
        match = _ANY_DATA_URI_RE.match(data_uri.strip())
        if not match:
            raise ValueError("Invalid data_uri artifact payload")
        inferred_mime = inferred_mime or match.group(1).lower()
        raw = base64.b64decode(re.sub(r"\s+", "", match.group(2)))
    elif local_path:
        resolved = _resolve_local_file(local_path, root=root)
        if resolved is None:
            raise ValueError(f"Local artifact file not found: {local_path}")
        raw = resolved.read_bytes()
        inferred_name = inferred_name or resolved.name
        if not inferred_mime:
            ext = resolved.suffix.lower().lstrip(".")
            inferred_mime = _EXT_TO_MIME.get(ext) or mimetypes.guess_type(resolved.name)[0]
    elif source_url:
        clean_url = source_url.strip()
        if not clean_url.lower().startswith(("http://", "https://")):
            raise ValueError("source_url must start with http:// or https://")
        with httpx.Client(timeout=60.0, follow_redirects=True) as client:
            resp = client.get(clean_url)
            resp.raise_for_status()
            raw = resp.content
            header_mime = (resp.headers.get("content-type") or "").split(";")[0].strip().lower()
            if header_mime and header_mime != "application/octet-stream":
                inferred_mime = inferred_mime or header_mime
            inferred_name = inferred_name or Path(clean_url.split("?")[0]).name or None
    else:
        raise ValueError("Provide one of: local_path, data_uri, source_url, or raw_bytes")

    if not raw:
        raise ValueError("Artifact payload is empty")

    ext_from_name = Path(inferred_name).suffix.lower().lstrip(".") if inferred_name else ""
    if not inferred_mime and ext_from_name:
        inferred_mime = _EXT_TO_MIME.get(ext_from_name) or mimetypes.guess_type(inferred_name or "")[0]

    # Validate images with PIL when possible and refine mime/ext
    if not inferred_mime or inferred_mime.startswith("image/"):
        try:
            with Image.open(io.BytesIO(raw)) as img:
                fmt = (img.format or "PNG").upper()
                img_ext = _IMAGE_FORMAT_TO_EXT.get(fmt, "png")
                inferred_mime = _EXT_TO_MIME.get(img_ext, "image/png")
                ext = img_ext
        except Exception:
            if inferred_mime and inferred_mime.startswith("image/") and ext_from_name not in {"svg"}:
                raise ValueError("Payload is not a valid image")
            ext = ext_from_name or _MIME_TO_EXT.get(inferred_mime or "", "bin")
            inferred_mime = inferred_mime or _EXT_TO_MIME.get(ext, "application/octet-stream")
    else:
        ext = _MIME_TO_EXT.get(inferred_mime, ext_from_name or "bin")

    return raw, ext, inferred_mime or "application/octet-stream", inferred_name or f"artifact.{ext}"


def _extract_media_meta(raw: bytes, mime_type: str) -> dict[str, Any]:
    meta: dict[str, Any] = {"byte_size": len(raw), "mime_type": mime_type}
    if mime_type.startswith("image/") and mime_type != "image/svg+xml":
        try:
            with Image.open(io.BytesIO(raw)) as img:
                meta["width"] = int(img.width)
                meta["height"] = int(img.height)
        except Exception:
            pass
    return meta


def ingest_run_artifact(
    db: Session,
    run_id: str,
    *,
    local_path: str | None = None,
    raw_bytes: bytes | None = None,
    data_uri: str | None = None,
    source_url: str | None = None,
    mime_type: str | None = None,
    modality: str | None = None,
    filename_hint: str | None = None,
    prompt: str = "",
    engine: str | None = None,
    model_label: str | None = None,
    generation_tier: str = "harness_native",
    generator_actor: str = "external_agent",
    model_profile_id: str | None = None,
    model_profile_name: str | None = None,
    provider_name: str | None = None,
    provider_protocol: str | None = None,
    model_name: str | None = None,
    recipe: dict[str, Any] | None = None,
    derived_from: list[str] | None = None,
    reference_uris: list[str] | None = None,
    source_asset_uri: str | None = None,
    dimension_card_refs: list[dict[str, Any]] | None = None,
    caption: str | None = None,
    role: str = "output",
    pin_to_board: bool = True,
    board_id: str | None = None,
    link_from: str | None = None,
    fulfills_request_id: str | None = None,
    root: Path | None = None,
) -> dict[str, Any]:
    run = db.get(PipelineRun, run_id)
    if run is None:
        raise LookupError(f"Run '{run_id}' not found")

    raw, ext, detected_mime, resolved_name = _load_artifact_bytes(
        local_path=local_path,
        raw_bytes=raw_bytes,
        data_uri=data_uri,
        source_url=source_url,
        mime_type=mime_type,
        filename_hint=filename_hint,
        root=root,
    )
    resolved_modality = _normalize_modality_label(modality, detected_mime)
    media_meta = _extract_media_meta(raw, detected_mime)

    stamp = _utcnow().strftime("%Y%m%d_%H%M%S")
    short_id = uuid.uuid4().hex[:8]
    safe_stem = (
        re.sub(r"[^a-zA-Z0-9_-]+", "_", Path(filename_hint or resolved_name or "artifact").stem).strip("_")[:32]
        or "artifact"
    )
    rel_dir = get_settings().assets_dir / run_id / "generated"
    rel_dir.mkdir(parents=True, exist_ok=True)
    target_path = rel_dir / f"{stamp}_{safe_stem}_{short_id}.{ext}"
    target_path.write_bytes(raw)
    stored_uri = str(target_path)

    provenance = normalize_provenance(
        generation_tier=generation_tier,
        generator_actor=generator_actor,
        model_profile_id=model_profile_id,
        model_profile_name=model_profile_name,
        provider_name=provider_name,
        provider_protocol=provider_protocol,
        model_name=model_name,
        modality=resolved_modality,
        mime_type=detected_mime,
        engine=engine,
        model_label=model_label,
        recipe=recipe,
        derived_from=derived_from,
        prompt=prompt,
        reference_uris=reference_uris,
        source_asset_uri=source_asset_uri,
        dimension_card_refs=dimension_card_refs,
    )

    if detected_mime.startswith("image/"):
        artifact_type = "generated_image"
        stage_name = "copy_image_generation"
    elif detected_mime.startswith("video/"):
        artifact_type = "generated_video"
        stage_name = "video_generation"
    elif detected_mime.startswith("audio/"):
        artifact_type = "generated_audio"
        stage_name = "audio_generation"
    else:
        artifact_type = "generated_artifact"
        stage_name = f"{resolved_modality}_generation"[:32]

    artifact = Artifact(
        run_id=run_id,
        stage_name=stage_name,
        artifact_type=artifact_type,
        uri=stored_uri,
        payload={
            "provenance": provenance,
            "caption": (caption or "").strip(),
            "role": role,
            "prompt": prompt,
            "mime_type": detected_mime,
            "modality": resolved_modality,
            "media_meta": media_meta,
            "filename": resolved_name,
            "image_provider": provider_name or provenance.get("engine"),
            "image_model": provenance.get("model_label") or model_name,
            "generator_actor": provenance["generator_actor"],
        },
    )
    db.add(artifact)
    db.flush()

    board_node_id: str | None = None
    pinned_board_id: str | None = None
    board_revision: int | None = None

    if pin_to_board:
        actor_name = provenance["generator_actor"] or "external_agent"
        session = BoardToolSession(
            db,
            run,
            board_id=board_id,
            actor=actor_name,
            stage_task_id=f"media-{short_id}",
        )
        resolved_link = _resolve_board_link_from(session, link_from or source_asset_uri)
        board_role = role if role in {"source", "reference", "style", "output"} else "output"
        label_str = (
            (caption or "").strip()[:120]
            or f"{provenance['generator_actor']} · {provenance.get('model_label') or provenance.get('engine') or resolved_modality}"
        )
        if detected_mime.startswith("image/") or detected_mime.startswith("video/"):
            place_args: dict[str, Any] = {
                "items": [
                    {
                        "asset_id": artifact.id,
                        "caption": label_str,
                        "role": board_role,
                    }
                ],
                "layout": "row",
            }
            if resolved_link:
                place_args["link_from"] = resolved_link
            result = session.execute("place_assets", place_args)
            if not result.ok:
                raise ValueError(f"Failed to pin artifact to board: {result.error}")
            placed_nodes = result.data.get("nodes") or []
            if placed_nodes and isinstance(placed_nodes[0], dict):
                board_node_id = placed_nodes[0].get("node_id") or placed_nodes[0].get("id")
        else:
            note_lines = [
                f"[{resolved_modality.upper()}] {resolved_name}",
                f"Model: {provenance.get('model_label') or provenance.get('engine') or actor_name}",
            ]
            if caption:
                note_lines.append(caption.strip()[:160])
            note_lines.append(f"URI: {stored_uri}")
            note_args: dict[str, Any] = {
                "text": "\n".join(note_lines),
                "intent": "finding",
            }
            if resolved_link:
                note_args["near"] = resolved_link
            result = session.execute("create_note", note_args)
            if not result.ok:
                raise ValueError(f"Failed to pin artifact note to board: {result.error}")
            board_node_id = result.data.get("node_id")
        board = session.commit(summary=f"ingest {resolved_modality} ({provenance['generator_actor']})")
        pinned_board_id = board.id if board is not None else session.board_id
        board_revision = int(board.revision) if board is not None else None

    completed_request: dict[str, Any] | None = None
    if fulfills_request_id:
        req = db.get(MediaGenerationRequest, fulfills_request_id)
        if req is None:
            raise LookupError(f"Generation request '{fulfills_request_id}' not found")
        if req.run_id != run_id:
            raise ValueError("Generation request does not belong to this run")
        req.status = "completed"
        req.claimed_by = req.claimed_by or provenance["generator_actor"]
        req.claimed_at = req.claimed_at or _utcnow()
        req.result_asset_uri = stored_uri
        req.result_asset_id = artifact.id
        req.result_board_node_id = board_node_id
        req.result_provenance = provenance
        req.completed_at = _utcnow()
        db.flush()
        completed_request = serialize_generation_request(req)

    return {
        "asset_id": artifact.id,
        "uri": stored_uri,
        "modality": resolved_modality,
        "mime_type": detected_mime,
        "media_meta": media_meta,
        "provenance": provenance,
        "board_id": pinned_board_id,
        "board_revision": board_revision,
        "board_node_id": board_node_id,
        "fulfilled_request": completed_request,
    }


def ingest_run_image(
    db: Session,
    run_id: str,
    *,
    local_path: str | None = None,
    image_bytes: bytes | None = None,
    data_uri: str | None = None,
    image_url: str | None = None,
    filename_hint: str | None = None,
    prompt: str = "",
    generation_tier: str = "harness_native",
    generator_actor: str = "external_agent",
    model_profile_id: str | None = None,
    model_profile_name: str | None = None,
    provider_name: str | None = None,
    provider_protocol: str | None = None,
    model_name: str | None = None,
    reference_uris: list[str] | None = None,
    source_asset_uri: str | None = None,
    dimension_card_refs: list[dict[str, Any]] | None = None,
    caption: str | None = None,
    role: str = "output",
    pin_to_board: bool = True,
    board_id: str | None = None,
    link_from: str | None = None,
    fulfills_request_id: str | None = None,
    root: Path | None = None,
) -> dict[str, Any]:
    run = db.get(PipelineRun, run_id)
    if run is None:
        raise LookupError(f"Run '{run_id}' not found")

    raw, ext = _load_image_bytes(
        local_path=local_path,
        image_bytes=image_bytes,
        data_uri=data_uri,
        image_url=image_url,
        root=root,
    )
    return ingest_run_artifact(
        db,
        run_id,
        raw_bytes=raw,
        mime_type=_EXT_TO_MIME.get(ext, "image/png"),
        modality="image",
        filename_hint=filename_hint or f"image.{ext}",
        prompt=prompt,
        generation_tier=generation_tier,
        generator_actor=generator_actor,
        model_profile_id=model_profile_id,
        model_profile_name=model_profile_name,
        provider_name=provider_name,
        provider_protocol=provider_protocol,
        model_name=model_name,
        reference_uris=reference_uris,
        source_asset_uri=source_asset_uri,
        dimension_card_refs=dimension_card_refs,
        caption=caption,
        role=role,
        pin_to_board=pin_to_board,
        board_id=board_id,
        link_from=link_from,
        fulfills_request_id=fulfills_request_id,
        root=root,
    )


def compile_handoff_packet(
    db: Session,
    run: PipelineRun,
    row: MediaGenerationRequest,
) -> dict[str, Any]:
    board_ctx = board_context_for_run(db, run) or {}
    output_specs = list(board_ctx.get("output_specs") or [])
    dimension_locks = list(board_ctx.get("dimension_locks") or [])
    task_label = run.task_code or run.id
    task_title = (run.title or run.product_code or "").strip()
    target_model = row.preferred_model or row.preferred_engine or "Auto"

    lines = [
        f"# Crispy Work Order · {task_label}" + (f" ({task_title})" if task_title else ""),
        f"- Request ID: `{row.id}`",
        f"- Modality: `{row.modality}` | Kind: `{row.request_kind}`",
        f"- Preferred Engine / Model: `{target_model}`",
    ]
    if row.size:
        lines.append(f"- Target Size / Ratio: `{row.size}`")
    if row.source_asset_uri:
        lines.append(f"- Source Asset: `{row.source_asset_uri}`")
    if row.reference_uris:
        lines.append("- Reference Assets:")
        for ref in row.reference_uris:
            lines.append(f"  - `{ref}`")
    if output_specs:
        lines.append("- Board Output Specs:")
        for spec in output_specs:
            ratio = spec.get("aspect_ratio") or ""
            dims = f"{spec.get('width')}x{spec.get('height')}" if spec.get("width") and spec.get("height") else ""
            channel = spec.get("channel") or spec.get("label") or "spec"
            lines.append(f"  - {channel}: {ratio} {dims}".strip())
    if dimension_locks:
        lines.append("- Locked Dimension Cards:")
        for lock in dimension_locks:
            asset_name = lock.get("asset_name") or lock.get("asset_id") or "Asset"
            axis = lock.get("axis") or ""
            card_uri = lock.get("uri") or ""
            lines.append(f"  - {asset_name} ({axis}): {card_uri}".strip())
    lines.extend(["", "## Creative Prompt / Direction", row.prompt])

    return {
        "task_code": task_label,
        "task_title": task_title,
        "request_id": row.id,
        "modality": row.modality,
        "request_kind": row.request_kind,
        "preferred_engine": row.preferred_engine,
        "preferred_model": row.preferred_model,
        "size": row.size,
        "source_asset_uri": row.source_asset_uri,
        "reference_uris": list(row.reference_uris or []),
        "output_specs": output_specs,
        "dimension_locks": dimension_locks,
        "prompt": row.prompt,
        "markdown": "\n".join(lines),
    }


def serialize_generation_request(row: MediaGenerationRequest) -> dict[str, Any]:
    return {
        "id": row.id,
        "run_id": row.run_id,
        "board_id": row.board_id,
        "modality": row.modality,
        "request_kind": row.request_kind,
        "status": row.status,
        "source_asset_uri": row.source_asset_uri,
        "source_asset_id": row.source_asset_id,
        "prompt": row.prompt,
        "reference_uris": list(row.reference_uris or []),
        "size": row.size,
        "preferred_actor": row.preferred_actor,
        "preferred_engine": row.preferred_engine,
        "preferred_model": row.preferred_model,
        "handoff_packet": dict(row.handoff_packet or {}),
        "allow_any_actor": bool(row.allow_any_actor),
        "claimed_by": row.claimed_by,
        "claimed_at": row.claimed_at.isoformat() if row.claimed_at else None,
        "result_asset_uri": row.result_asset_uri,
        "result_asset_id": row.result_asset_id,
        "result_board_node_id": row.result_board_node_id,
        "result_provenance": dict(row.result_provenance or {}),
        "error_message": row.error_message,
        "metadata": dict(row.metadata_json or {}),
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
        "completed_at": row.completed_at.isoformat() if row.completed_at else None,
    }


def create_generation_request(
    db: Session,
    run_id: str,
    *,
    prompt: str,
    modality: str = "image",
    request_kind: str = "redraw",
    source_asset_uri: str | None = None,
    source_asset_id: str | None = None,
    board_id: str | None = None,
    size: str | None = None,
    reference_uris: list[str] | None = None,
    preferred_actor: str | None = None,
    preferred_engine: str | None = None,
    preferred_model: str | None = None,
    allow_any_actor: bool = False,
    pin_to_board: bool = True,
    link_from: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    run = db.get(PipelineRun, run_id)
    if run is None:
        raise LookupError(f"Run '{run_id}' not found")
    clean_prompt = (prompt or "").strip()
    if not clean_prompt:
        raise ValueError("prompt is required")
    clean_modality = (modality or "image").strip().lower() or "image"
    clean_kind = "generate" if request_kind == "generate" else "redraw"
    clean_source_uri = (source_asset_uri or "").strip() or None
    clean_preferred = (preferred_actor or "").strip().removeprefix("agent:") or None
    clean_pref_engine = (preferred_engine or "").strip() or None
    clean_pref_model = (preferred_model or "").strip() or None
    refs = list(reference_uris or [])
    if clean_source_uri and clean_source_uri not in refs:
        refs.insert(0, clean_source_uri)

    origin = find_asset_provenance(db, run_id, clean_source_uri) if clean_source_uri else None

    if not clean_pref_engine and origin:
        clean_pref_engine = (str(origin.get("engine") or "").strip()) or None
    if not clean_pref_model and origin:
        clean_pref_model = (str(origin.get("model_label") or origin.get("model_name") or "").strip()) or None

    resolved_preferred = clean_preferred
    resolved_allow_any = bool(allow_any_actor)

    if resolved_preferred or resolved_allow_any:
        pass
    else:
        origin_actor = (str((origin or {}).get("generator_actor") or "").strip().removeprefix("agent:"))
        if origin_actor and origin_actor not in {"human", "unknown", "builtin", "pipeline"}:
            resolved_preferred = origin_actor
            resolved_allow_any = False
        else:
            resolved_allow_any = True

    req = MediaGenerationRequest(
        run_id=run_id,
        board_id=board_id,
        modality=clean_modality,
        request_kind=clean_kind,
        status="pending",
        source_asset_uri=clean_source_uri,
        source_asset_id=source_asset_id,
        prompt=clean_prompt,
        reference_uris=refs,
        size=(size or "").strip() or None,
        preferred_actor=resolved_preferred,
        preferred_engine=clean_pref_engine,
        preferred_model=clean_pref_model,
        allow_any_actor=resolved_allow_any,
        metadata_json={
            **dict(metadata or {}),
            "origin_provenance": origin or {},
            "pin_to_board": bool(pin_to_board),
            "link_from": link_from,
        },
    )
    db.add(req)
    db.flush()
    req.handoff_packet = compile_handoff_packet(db, run, req)
    db.flush()

    db.refresh(req)
    return {
        "request": serialize_generation_request(req),
        "generated": None,
    }


def list_generation_requests(
    db: Session,
    *,
    run_id: str | None = None,
    status: str | None = None,
    actor: str | None = None,
    include_unassigned: bool = True,
    limit: int = 50,
) -> list[MediaGenerationRequest]:
    stmt = select(MediaGenerationRequest).order_by(desc(MediaGenerationRequest.created_at)).limit(max(1, min(limit, 200)))
    if run_id:
        stmt = stmt.where(MediaGenerationRequest.run_id == run_id)
    if status:
        stmt = stmt.where(MediaGenerationRequest.status == status.strip().lower())
    if actor:
        clean_actor = actor.strip().removeprefix("agent:")
        if include_unassigned:
            stmt = stmt.where(
                or_(
                    MediaGenerationRequest.preferred_actor == clean_actor,
                    MediaGenerationRequest.allow_any_actor.is_(True),
                    MediaGenerationRequest.preferred_actor.is_(None),
                )
            )
        else:
            stmt = stmt.where(MediaGenerationRequest.preferred_actor == clean_actor)
    return list(db.scalars(stmt).all())


def claim_generation_request(
    db: Session,
    request_id: str,
    *,
    actor: str,
    force: bool = False,
) -> MediaGenerationRequest:
    req = db.get(MediaGenerationRequest, request_id)
    if req is None:
        raise LookupError("Generation request not found")
    clean_actor = (actor or "").strip().removeprefix("agent:")
    if not clean_actor:
        raise ValueError("actor is required")
    if req.status not in {"pending", "claimed"}:
        raise ValueError(f"Cannot claim request in status '{req.status}'")
    if req.status == "claimed" and req.claimed_by and req.claimed_by != clean_actor and not force:
        raise ValueError(f"Request already claimed by '{req.claimed_by}'")
    if (
        not force
        and not req.allow_any_actor
        and req.preferred_actor
        and req.preferred_actor != clean_actor
    ):
        raise ValueError(
            f"Request is assigned to '{req.preferred_actor}'. Reassign or pass force=True to claim as '{clean_actor}'."
        )
    req.status = "claimed"
    req.claimed_by = clean_actor
    req.claimed_at = _utcnow()
    db.flush()
    return req


def reassign_generation_request(
    db: Session,
    request_id: str,
    *,
    preferred_actor: str | None = None,
    preferred_engine: str | None = None,
    preferred_model: str | None = None,
    allow_any_actor: bool = False,
) -> dict[str, Any]:
    req = db.get(MediaGenerationRequest, request_id)
    if req is None:
        raise LookupError("Generation request not found")
    if req.status in {"completed", "cancelled"}:
        raise ValueError(f"Cannot reassign request in status '{req.status}'")

    req.status = "pending"
    req.claimed_by = None
    req.claimed_at = None
    req.preferred_actor = (preferred_actor or "").strip().removeprefix("agent:") or None
    req.allow_any_actor = bool(allow_any_actor) or (req.preferred_actor is None)
    if preferred_engine is not None:
        req.preferred_engine = preferred_engine.strip() or None
    if preferred_model is not None:
        req.preferred_model = preferred_model.strip() or None
    run = db.get(PipelineRun, req.run_id)
    if run is not None:
        req.handoff_packet = compile_handoff_packet(db, run, req)
    db.flush()
    return {"request": serialize_generation_request(req), "generated": None}


def cancel_generation_request(db: Session, request_id: str) -> MediaGenerationRequest:
    req = db.get(MediaGenerationRequest, request_id)
    if req is None:
        raise LookupError("Generation request not found")
    if req.status == "completed":
        raise ValueError("Cannot cancel a completed request")
    req.status = "cancelled"
    db.flush()
    return req


def serialize_engine_preference(row: AigcEnginePreference) -> dict[str, Any]:
    return {
        "id": row.id,
        "workspace_project_id": row.workspace_project_id,
        "name": row.name,
        "modality": row.modality,
        "channel": row.channel,
        "engine_hint": row.engine_hint,
        "model_label": row.model_label,
        "web_url": row.web_url,
        "notes": row.notes,
        "source": row.source,
        "enabled": bool(row.enabled),
        "is_default": bool(row.is_default),
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def list_engine_preferences(
    db: Session,
    *,
    workspace_project_id: str | None = None,
    modality: str | None = None,
    enabled_only: bool = False,
) -> list[AigcEnginePreference]:
    stmt = select(AigcEnginePreference).order_by(
        desc(AigcEnginePreference.is_default),
        AigcEnginePreference.created_at.asc(),
    )
    if workspace_project_id:
        clean_proj = workspace_project_id.strip()
        stmt = stmt.where(
            or_(
                AigcEnginePreference.workspace_project_id == clean_proj,
                AigcEnginePreference.workspace_project_id.is_(None),
                AigcEnginePreference.workspace_project_id == "",
            )
        )
    if modality and modality.strip().lower() not in {"", "all"}:
        stmt = stmt.where(AigcEnginePreference.modality == modality.strip().lower())
    if enabled_only:
        stmt = stmt.where(AigcEnginePreference.enabled.is_(True))
    return list(db.scalars(stmt).all())


def _unset_other_engine_defaults(
    db: Session,
    *,
    modality: str,
    workspace_project_id: str | None,
    exclude_id: str | None = None,
) -> None:
    stmt = select(AigcEnginePreference).where(
        AigcEnginePreference.modality == modality,
        AigcEnginePreference.is_default.is_(True),
    )
    if workspace_project_id:
        stmt = stmt.where(AigcEnginePreference.workspace_project_id == workspace_project_id)
    for item in db.scalars(stmt).all():
        if exclude_id and item.id == exclude_id:
            continue
        item.is_default = False


def create_engine_preference(
    db: Session,
    *,
    name: str,
    modality: str = "image",
    channel: str = "web_manual",
    engine_hint: str = "",
    model_label: str = "",
    web_url: str = "",
    notes: str = "",
    source: str = "human",
    workspace_project_id: str | None = None,
    enabled: bool = True,
    is_default: bool = False,
) -> AigcEnginePreference:
    clean_name = (name or "").strip()
    if not clean_name:
        raise ValueError("Tool name is required")
    clean_modality = (modality or "image").strip().lower() or "image"
    clean_proj = (workspace_project_id or "").strip() or None
    if is_default:
        _unset_other_engine_defaults(db, modality=clean_modality, workspace_project_id=clean_proj)
    row = AigcEnginePreference(
        workspace_project_id=clean_proj,
        name=clean_name,
        modality=clean_modality,
        channel=(channel or "web_manual").strip() or "web_manual",
        engine_hint=(engine_hint or "").strip(),
        model_label=(model_label or clean_name).strip(),
        web_url=(web_url or "").strip(),
        notes=(notes or "").strip(),
        source=(source or "human").strip() or "human",
        enabled=bool(enabled),
        is_default=bool(is_default),
    )
    db.add(row)
    db.flush()
    return row


def update_engine_preference(
    db: Session,
    engine_id: str,
    *,
    name: str | None = None,
    modality: str | None = None,
    channel: str | None = None,
    engine_hint: str | None = None,
    model_label: str | None = None,
    web_url: str | None = None,
    notes: str | None = None,
    enabled: bool | None = None,
    is_default: bool | None = None,
) -> AigcEnginePreference:
    row = db.get(AigcEnginePreference, engine_id)
    if row is None:
        raise LookupError("Engine preference not found")
    if name is not None:
        clean_name = name.strip()
        if not clean_name:
            raise ValueError("Tool name cannot be empty")
        row.name = clean_name
    if modality is not None:
        row.modality = modality.strip().lower() or "image"
    if channel is not None:
        row.channel = channel.strip() or "web_manual"
    if engine_hint is not None:
        row.engine_hint = engine_hint.strip()
    if model_label is not None:
        row.model_label = model_label.strip()
    if web_url is not None:
        row.web_url = web_url.strip()
    if notes is not None:
        row.notes = notes.strip()
    if enabled is not None:
        row.enabled = bool(enabled)
    if is_default is not None:
        if is_default:
            _unset_other_engine_defaults(
                db,
                modality=row.modality,
                workspace_project_id=row.workspace_project_id,
                exclude_id=row.id,
            )
        row.is_default = bool(is_default)
    db.flush()
    return row


def delete_engine_preference(db: Session, engine_id: str) -> None:
    row = db.get(AigcEnginePreference, engine_id)
    if row is None:
        raise LookupError("Engine preference not found")
    db.delete(row)
    db.flush()


def serialize_modality_preference(row: AigcModalityPreference) -> dict[str, Any]:
    return {
        "id": row.id,
        "workspace_project_id": row.workspace_project_id or None,
        "modality": row.modality,
        "mode": row.mode,
        "preferred_engine": row.preferred_engine,
        "preferred_model": row.preferred_model,
        "notes": row.notes,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def get_modality_preferences(
    db: Session,
    *,
    workspace_project_id: str | None = None,
) -> list[dict[str, Any]]:
    clean_proj = (workspace_project_id or "").strip()
    rows = db.scalars(
        select(AigcModalityPreference).where(
            or_(
                AigcModalityPreference.workspace_project_id == clean_proj,
                AigcModalityPreference.workspace_project_id == "",
            )
        )
    ).all()
    by_mod: dict[str, AigcModalityPreference] = {}
    for row in rows:
        existing = by_mod.get(row.modality)
        if existing is None or (clean_proj and row.workspace_project_id == clean_proj):
            by_mod[row.modality] = row
    result: list[dict[str, Any]] = []
    for mod in ("image", "video", "audio", "3d"):
        if mod in by_mod:
            result.append(serialize_modality_preference(by_mod[mod]))
        else:
            result.append(
                {
                    "id": None,
                    "workspace_project_id": clean_proj or None,
                    "modality": mod,
                    "mode": "auto",
                    "preferred_engine": None,
                    "preferred_model": None,
                    "notes": "",
                    "updated_at": None,
                }
            )
    for mod, row in sorted(by_mod.items()):
        if mod not in {"image", "video", "audio", "3d"}:
            result.append(serialize_modality_preference(row))
    return result


def set_modality_preference(
    db: Session,
    modality: str,
    *,
    workspace_project_id: str | None = None,
    mode: str = "auto",
    preferred_engine: str | None = None,
    preferred_model: str | None = None,
    notes: str | None = None,
) -> AigcModalityPreference:
    clean_mod = (modality or "image").strip().lower() or "image"
    clean_proj = (workspace_project_id or "").strip()
    clean_mode = "preferred" if (mode or "").strip().lower() == "preferred" else "auto"
    clean_engine = (preferred_engine or "").strip() or None
    clean_model = (preferred_model or "").strip() or None
    if clean_mode == "preferred" and not (clean_engine or clean_model):
        raise ValueError("Choose a preferred engine or model when mode is 'preferred'")
    row = db.scalar(
        select(AigcModalityPreference).where(
            AigcModalityPreference.workspace_project_id == clean_proj,
            AigcModalityPreference.modality == clean_mod,
        )
    )
    if row is None:
        row = AigcModalityPreference(
            workspace_project_id=clean_proj,
            modality=clean_mod,
        )
        db.add(row)
    row.mode = clean_mode
    row.preferred_engine = None if clean_mode == "auto" else clean_engine
    row.preferred_model = None if clean_mode == "auto" else clean_model
    if notes is not None:
        row.notes = notes.strip()
    db.flush()
    return row


def list_observed_models(
    db: Session,
    *,
    workspace_project_id: str | None = None,
    modality: str | None = None,
) -> list[dict[str, Any]]:
    stmt = (
        select(Artifact, PipelineRun.workspace_project_id)
        .join(PipelineRun, PipelineRun.id == Artifact.run_id)
        .where(
            Artifact.artifact_type.in_(
                ["generated_image", "generated_video", "generated_audio", "generated_artifact", "storyboard_frame"]
            )
        )
        .order_by(desc(Artifact.created_at))
    )
    if workspace_project_id:
        stmt = stmt.where(PipelineRun.workspace_project_id == workspace_project_id.strip())
    clean_mod_filter = (modality or "").strip().lower()
    buckets: dict[tuple[str, str, str], dict[str, Any]] = {}
    for row, _proj_id in db.execute(stmt).all():
        prov = _provenance_from_artifact(row) or {}
        mod = (prov.get("modality") or "").strip().lower() or (
            "video" if row.artifact_type == "generated_video"
            else ("audio" if row.artifact_type == "generated_audio" else "image")
        )
        if clean_mod_filter and clean_mod_filter != "all" and mod != clean_mod_filter:
            continue
        model_label = str(
            prov.get("model_label") or prov.get("model_name") or prov.get("model_profile_name") or ""
        ).strip()
        engine_label = str(
            prov.get("engine") or prov.get("provider_name") or prov.get("generator_actor") or ""
        ).strip()
        if not model_label and not engine_label:
            continue
        key = (model_label or engine_label, engine_label, mod)
        entry = buckets.get(key)
        ts = row.created_at.isoformat() if row.created_at else None
        if entry is None:
            buckets[key] = {
                "model_label": model_label or engine_label,
                "engine_label": engine_label,
                "modality": mod,
                "output_count": 1,
                "last_used_at": ts,
            }
        else:
            entry["output_count"] += 1
            if ts and (not entry["last_used_at"] or ts > entry["last_used_at"]):
                entry["last_used_at"] = ts
    return sorted(buckets.values(), key=lambda x: (-x["output_count"], x["model_label"].lower()))


def register_agent_capabilities(
    db: Session,
    *,
    actor: str,
    capabilities: list[dict[str, Any]],
    workspace_project_id: str | None = None,
) -> list[dict[str, Any]]:
    clean_actor = (actor or "").strip().removeprefix("agent:") or "external_agent"
    clean_proj = (workspace_project_id or "").strip() or None
    saved: list[dict[str, Any]] = []
    for item in capabilities:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or item.get("model_label") or "").strip()
        if not name:
            continue
        modality = str(item.get("modality") or "image").strip().lower() or "image"
        channel = str(item.get("channel") or "agent_native").strip() or "agent_native"
        engine_hint = str(item.get("engine_hint") or item.get("engine") or clean_actor).strip()
        model_label = str(item.get("model_label") or name).strip()
        notes = str(item.get("notes") or "").strip()
        existing = db.scalar(
            select(AigcEnginePreference).where(
                AigcEnginePreference.source == "agent_advertised",
                AigcEnginePreference.engine_hint == engine_hint,
                AigcEnginePreference.model_label == model_label,
                AigcEnginePreference.modality == modality,
            )
        )
        if existing is None:
            existing = AigcEnginePreference(
                workspace_project_id=clean_proj,
                name=name,
                modality=modality,
                channel=channel,
                engine_hint=engine_hint,
                model_label=model_label,
                notes=notes,
                source="agent_advertised",
                enabled=True,
                is_default=False,
            )
            db.add(existing)
        else:
            existing.name = name
            existing.channel = channel
            if notes:
                existing.notes = notes
            existing.enabled = True
        db.flush()
        saved.append(serialize_engine_preference(existing))
    return saved


def get_aigc_preferences_overview(
    db: Session,
    *,
    workspace_project_id: str | None = None,
    modality: str | None = None,
) -> dict[str, Any]:
    engines = [
        serialize_engine_preference(row)
        for row in list_engine_preferences(db, workspace_project_id=workspace_project_id, modality=modality)
    ]
    modality_defaults = get_modality_preferences(db, workspace_project_id=workspace_project_id)
    observed = list_observed_models(db, workspace_project_id=workspace_project_id, modality=modality)
    return {
        "workspace_project_id": (workspace_project_id or "").strip() or None,
        "modality_defaults": modality_defaults,
        "engines": engines,
        "observed_models": observed,
        "fallback_ladder": [
            {
                "step": 1,
                "key": "explicit_choice",
                "title": "Your Explicit Choice",
                "description": "If you select a preferred tool or model on a task/request, the agent uses it externally or pauses with a handoff packet.",
            },
            {
                "step": 2,
                "key": "auto_playbook",
                "title": "Auto (Agent + Shop Playbook)",
                "description": "When set to Auto, the attached agent picks the best available tool using Markdown routing playbooks and this shop's observed trust scorecard.",
            },
            {
                "step": 3,
                "key": "portable_handoff",
                "title": "Copy Handoff Packet & Drop Result",
                "description": "For web-only tools (Midjourney, Jimeng, Kling, Suno) or offline workflows, copy the compiled work order and drop the output file back onto the request.",
            },
        ],
    }


def record_artifact_trust_vote(
    db: Session,
    run_id: str,
    *,
    artifact_uri: str,
    verdict: str,
    artifact_id: str | None = None,
    note: str = "",
) -> dict[str, Any]:
    run = db.get(PipelineRun, run_id)
    if run is None:
        raise LookupError(f"Run '{run_id}' not found")
    clean_uri = (artifact_uri or "").strip()
    if not clean_uri:
        raise ValueError("artifact_uri is required")
    clean_verdict = (verdict or "").strip().lower()
    if clean_verdict not in {"approved", "needs_redraw"}:
        raise ValueError("verdict must be 'approved' or 'needs_redraw'")

    prov = find_asset_provenance(db, run_id, clean_uri) or {}
    modality = str(prov.get("modality") or "image").strip().lower() or "image"
    engine_label = str(
        prov.get("engine") or prov.get("provider_name") or prov.get("generator_actor") or "unknown"
    ).strip()
    model_label = str(
        prov.get("model_label") or prov.get("model_name") or prov.get("model_profile_name") or engine_label
    ).strip()

    row = db.scalar(
        select(ArtifactTrustVote).where(
            ArtifactTrustVote.run_id == run_id,
            ArtifactTrustVote.artifact_uri == clean_uri,
        )
    )
    if row is None:
        row = ArtifactTrustVote(
            run_id=run_id,
            workspace_project_id=run.workspace_project_id,
            artifact_id=artifact_id,
            artifact_uri=clean_uri,
            modality=modality,
            engine_label=engine_label,
            model_label=model_label,
            verdict=clean_verdict,
            note=(note or "").strip(),
        )
        db.add(row)
    else:
        if artifact_id:
            row.artifact_id = artifact_id
        row.modality = modality
        row.engine_label = engine_label
        row.model_label = model_label
        row.verdict = clean_verdict
        if note:
            row.note = note.strip()
    db.flush()
    return {
        "id": row.id,
        "run_id": row.run_id,
        "workspace_project_id": row.workspace_project_id,
        "artifact_id": row.artifact_id,
        "artifact_uri": row.artifact_uri,
        "modality": row.modality,
        "engine_label": row.engine_label,
        "model_label": row.model_label,
        "verdict": row.verdict,
        "note": row.note,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def get_model_trust_scorecard(
    db: Session,
    *,
    workspace_project_id: str | None = None,
    modality: str | None = None,
) -> list[dict[str, Any]]:
    clean_proj = (workspace_project_id or "").strip() or None
    clean_mod = (modality or "").strip().lower()
    if clean_mod == "all":
        clean_mod = ""

    buckets: dict[tuple[str, str, str], dict[str, Any]] = {}

    def ensure_bucket(model_label: str, engine_label: str, mod: str) -> dict[str, Any]:
        key = (model_label or engine_label or "unknown", engine_label or "", mod or "image")
        entry = buckets.get(key)
        if entry is None:
            entry = {
                "model_label": key[0],
                "engine_label": key[1],
                "modality": key[2],
                "total_outputs": 0,
                "approved_count": 0,
                "needs_redraw_count": 0,
                "redraw_requests_count": 0,
                "approval_rate": None,
                "last_used_at": None,
            }
            buckets[key] = entry
        return entry

    # 1. Count generated artifacts
    art_stmt = (
        select(Artifact)
        .join(PipelineRun, PipelineRun.id == Artifact.run_id)
        .where(
            Artifact.artifact_type.in_(
                ["generated_image", "generated_video", "generated_audio", "generated_artifact", "storyboard_frame"]
            )
        )
    )
    if clean_proj:
        art_stmt = art_stmt.where(PipelineRun.workspace_project_id == clean_proj)
    for row in db.scalars(art_stmt).all():
        prov = _provenance_from_artifact(row) or {}
        mod = (prov.get("modality") or "").strip().lower() or (
            "video" if row.artifact_type == "generated_video"
            else ("audio" if row.artifact_type == "generated_audio" else "image")
        )
        if clean_mod and mod != clean_mod:
            continue
        engine_label = str(
            prov.get("engine") or prov.get("provider_name") or prov.get("generator_actor") or ""
        ).strip()
        model_label = str(
            prov.get("model_label") or prov.get("model_name") or prov.get("model_profile_name") or engine_label
        ).strip()
        if not model_label and not engine_label:
            continue
        entry = ensure_bucket(model_label, engine_label, mod)
        entry["total_outputs"] += 1
        ts = row.created_at.isoformat() if row.created_at else None
        if ts and (not entry["last_used_at"] or ts > entry["last_used_at"]):
            entry["last_used_at"] = ts

    # 2. Aggregate trust votes
    vote_stmt = select(ArtifactTrustVote)
    if clean_proj:
        vote_stmt = vote_stmt.where(ArtifactTrustVote.workspace_project_id == clean_proj)
    if clean_mod:
        vote_stmt = vote_stmt.where(ArtifactTrustVote.modality == clean_mod)
    for vote in db.scalars(vote_stmt).all():
        entry = ensure_bucket(vote.model_label, vote.engine_label, vote.modality)
        if vote.verdict == "approved":
            entry["approved_count"] += 1
        elif vote.verdict == "needs_redraw":
            entry["needs_redraw_count"] += 1
        ts = vote.updated_at.isoformat() if vote.updated_at else None
        if ts and (not entry["last_used_at"] or ts > entry["last_used_at"]):
            entry["last_used_at"] = ts

    # 3. Count redraw requests originating from a model's output
    req_stmt = (
        select(MediaGenerationRequest)
        .join(PipelineRun, PipelineRun.id == MediaGenerationRequest.run_id)
        .where(MediaGenerationRequest.request_kind == "redraw")
    )
    if clean_proj:
        req_stmt = req_stmt.where(PipelineRun.workspace_project_id == clean_proj)
    if clean_mod:
        req_stmt = req_stmt.where(MediaGenerationRequest.modality == clean_mod)
    for req in db.scalars(req_stmt).all():
        meta = req.metadata_json if isinstance(req.metadata_json, dict) else {}
        origin = meta.get("origin_provenance") if isinstance(meta.get("origin_provenance"), dict) else {}
        engine_label = str(
            origin.get("engine") or origin.get("provider_name") or origin.get("generator_actor") or ""
        ).strip()
        model_label = str(
            origin.get("model_label") or origin.get("model_name") or origin.get("model_profile_name") or engine_label
        ).strip()
        if not model_label and not engine_label:
            continue
        mod = (req.modality or "image").strip().lower() or "image"
        entry = ensure_bucket(model_label, engine_label, mod)
        entry["redraw_requests_count"] += 1

    rows = list(buckets.values())
    for entry in rows:
        voted = entry["approved_count"] + entry["needs_redraw_count"]
        if voted > 0:
            entry["approval_rate"] = round(100 * entry["approved_count"] / voted)
    rows.sort(
        key=lambda r: (
            -(r["approved_count"] * 10 + (r["approval_rate"] or 0)),
            -r["total_outputs"],
            r["model_label"].lower(),
        )
    )
    return rows
