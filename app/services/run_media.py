"""Lightweight, batched media metadata for run lists and their preview gallery."""
from sqlalchemy import case, exists, func, literal, or_, select, union_all
from sqlalchemy.orm import Session

from app.data.models import Artifact, ArtifactTrustVote, VariantAsset


def _infer_media_kind(artifact_type: str, uri: str, mime_type: str | None = None) -> str:
    lower_uri = (uri or "").lower()
    lower_mime = (mime_type or "").lower()
    if (
        artifact_type in ("generated_video", "reference_video")
        or lower_mime.startswith("video/")
        or lower_uri.endswith((".mp4", ".mov", ".m4v", ".webm"))
    ):
        return "video"
    if (
        artifact_type in ("generated_audio", "reference_audio")
        or lower_mime.startswith("audio/")
        or lower_uri.endswith((".mp3", ".wav", ".m4a", ".ogg", ".flac", ".aac"))
    ):
        return "audio"
    if (
        artifact_type in ("generated_image", "reference_image", "storyboard_frame")
        or lower_mime.startswith("image/")
        or lower_uri.endswith((".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".svg"))
    ):
        return "image"
    return "file"


def run_media_summaries(
    db: Session,
    run_ids: list[str],
    limit: int | None = 3,
    *,
    include_provenance: bool = False,
) -> dict[str, dict]:
    if not run_ids:
        return {}
    input_uri = func.lower(Artifact.uri)
    video_input = or_(*(input_uri.like(f"%.{ext}") for ext in ("mp4", "mov", "m4v", "webm")))
    audio_input = or_(*(input_uri.like(f"%.{ext}") for ext in ("mp3", "wav", "m4a", "ogg", "flac", "aac")))
    image_input = or_(*(input_uri.like(f"%.{ext}") for ext in ("png", "jpg", "jpeg", "webp", "gif", "avif", "svg")))
    generated = select(
        VariantAsset.run_id.label("run_id"), VariantAsset.uri.label("uri"),
        case((VariantAsset.asset_type == "video", "video"), else_="image").label("kind"),
        literal(0).label("source_rank"), VariantAsset.created_at.label("created_at"),
    ).where(
        VariantAsset.run_id.in_(run_ids), VariantAsset.asset_type.in_(["image", "storyboard_frame", "video"]),
        VariantAsset.uri.is_not(None), func.trim(VariantAsset.uri) != "",
        VariantAsset.failure_category.is_(None), ~VariantAsset.uri.contains("_generation_error."),
    )
    failed_variant_asset = exists(
        select(1).where(
            VariantAsset.run_id == Artifact.run_id,
            VariantAsset.uri == Artifact.uri,
            VariantAsset.failure_category.is_not(None),
        )
    )
    inputs = select(
        Artifact.run_id.label("run_id"), Artifact.uri.label("uri"),
        case(
            (or_(video_input, Artifact.artifact_type.in_(["generated_video", "reference_video"])), "video"),
            (or_(audio_input, Artifact.artifact_type.in_(["generated_audio", "reference_audio"])), "audio"),
            (or_(image_input, Artifact.artifact_type.in_(["generated_image", "reference_image", "storyboard_frame"])), "image"),
            else_="file",
        ).label("kind"),
        case((Artifact.artifact_type.in_(["input_file", "reference_image", "reference_video", "reference_audio"]), 1), else_=0).label("source_rank"),
        Artifact.created_at.label("created_at"),
    ).where(
        Artifact.run_id.in_(run_ids),
        Artifact.artifact_type.in_(
            [
                "input_file",
                "reference_image",
                "reference_video",
                "reference_audio",
                "generated_image",
                "generated_video",
                "generated_audio",
                "generated_artifact",
                "storyboard_frame",
            ]
        ),
        or_(Artifact.artifact_type != "input_file", image_input, video_input, audio_input),
        func.trim(Artifact.uri) != "", ~Artifact.uri.contains("_generation_error."),
        ~failed_variant_asset,
    )
    candidates = union_all(generated, inputs).subquery()
    # A repeated URI is one media item even if several variants reference it.
    unique_media = select(
        candidates.c.run_id, candidates.c.uri, candidates.c.kind,
        func.min(candidates.c.source_rank).label("source_rank"),
        func.max(candidates.c.created_at).label("created_at"),
    ).group_by(candidates.c.run_id, candidates.c.uri, candidates.c.kind).subquery()
    ranked = select(
        unique_media,
        func.count().over(partition_by=unique_media.c.run_id).label("total"),
        func.row_number().over(
            partition_by=unique_media.c.run_id,
            order_by=(unique_media.c.source_rank, unique_media.c.created_at.desc(), unique_media.c.uri),
        ).label("position"),
    ).subquery()
    query = select(ranked).order_by(ranked.c.run_id, ranked.c.position)
    if limit is not None:
        query = query.where(ranked.c.position <= limit)
    result: dict[str, dict] = {}
    for row in db.execute(query).mappings():
        summary = result.setdefault(row["run_id"], {"media_count": row["total"], "media_previews": []})
        summary["media_previews"].append({"uri": row["uri"], "kind": row["kind"], "source": "generated" if row["source_rank"] == 0 else "input"})
    if include_provenance and result:
        from app.services.media_generation import provenance_map_for_uris

        for r_id, summary in result.items():
            uris = [item["uri"] for item in summary["media_previews"] if item.get("uri")]
            if not uris:
                continue
            prov_map = provenance_map_for_uris(db, r_id, uris)
            votes = db.scalars(
                select(ArtifactTrustVote).where(
                    ArtifactTrustVote.run_id == r_id,
                    ArtifactTrustVote.artifact_uri.in_(uris),
                )
            ).all()
            vote_by_uri = {v.artifact_uri: v.verdict for v in votes}
            for item in summary["media_previews"]:
                matched = prov_map.get(item["uri"])
                if matched:
                    asset_id, provenance = matched
                    if asset_id:
                        item["asset_id"] = asset_id
                    if provenance:
                        item["provenance"] = provenance
                        if provenance.get("mime_type"):
                            item["mime_type"] = provenance["mime_type"]
                        if provenance.get("modality"):
                            item["modality"] = provenance["modality"]
                if item["uri"] in vote_by_uri and vote_by_uri[item["uri"]] in ("approved", "needs_redraw"):
                    item["trust_status"] = vote_by_uri[item["uri"]]
    return result
