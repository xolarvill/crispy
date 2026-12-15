from __future__ import annotations

from typing import Literal

from sqlalchemy.orm import Session

from app.services.creative_specs import (
    TIKTOK_SHOP_VIDEO_DEFAULT_STYLE,
    TIKTOK_SHOP_VIDEO_STYLES,
    get_social_review_contract,
    normalize_storyboard_candidate_count,
)
from app.services.marketplace_qa import is_marketplace_main_image

Severity = Literal["ok", "warn", "error"]


def _merge_severity(a: Severity, b: Severity) -> Severity:
    order = {"ok": 0, "warn": 1, "error": 2}
    return a if order[a] >= order[b] else b


def preflight_run_capabilities(
    db: Session,
    *,
    pipeline_mode: str,
    has_image_inputs: bool,
    has_video_inputs: bool,
    creative_specs: dict | None = None,
) -> dict:
    from app.orchestrator.state_machine import stage_plan_for

    stage_plan = stage_plan_for(pipeline_mode)
    creative_specs = creative_specs or {}
    marketplace_goal = pipeline_mode == "marketplace_main_image" or is_marketplace_main_image(creative_specs)
    checks: list[dict] = []
    capabilities: list[dict] = []
    overall: Severity = "ok"

    def add_check(
        *,
        key: str,
        severity: Severity,
        message: str,
        stage_name: str | None = None,
        agent_name: str | None = None,
    ) -> None:
        nonlocal overall
        overall = _merge_severity(overall, severity)
        checks.append(
            {
                "key": key,
                "severity": severity,
                "message": message,
                "stage_name": stage_name,
                "agent_name": agent_name,
            }
        )

    try:
        requested_duration_seconds = int(creative_specs.get("video_duration_seconds") or 12)
    except (TypeError, ValueError):
        requested_duration_seconds = 0

    if pipeline_mode == "tiktok_shop_video":
        style = str(creative_specs.get("tiktok_video_style") or TIKTOK_SHOP_VIDEO_DEFAULT_STYLE)
        if style not in TIKTOK_SHOP_VIDEO_STYLES:
            add_check(
                key="tiktok_shop_video.style",
                severity="error",
                message=(
                    "TikTok Video Style must be one of: "
                    + ", ".join(sorted(TIKTOK_SHOP_VIDEO_STYLES))
                ),
                stage_name="video_scripting",
                agent_name="video_script_agent",
            )
        if not (has_image_inputs or has_video_inputs):
            add_check(
                key="tiktok_shop_video.reference_media",
                severity="warn",
                message="TikTok Shop video works best with uploaded product image or video references.",
                stage_name="intake",
                agent_name="gm_orchestrator",
            )
        if str(creative_specs.get("video_size") or "9:16") != "9:16":
            add_check(
                key="tiktok_shop_video.video_size",
                severity="warn",
                message="TikTok Shop video is recommended in 9:16 vertical format.",
                stage_name="video_generation",
                agent_name="video_generation_agent",
            )
        if requested_duration_seconds < 6 or requested_duration_seconds > 20:
            add_check(
                key="tiktok_shop_video.duration",
                severity="warn",
                message="TikTok Shop conversion videos are recommended between 6 and 20 seconds.",
                stage_name="video_scripting",
                agent_name="video_script_agent",
            )

    if "video_generation" in stage_plan and requested_duration_seconds > 15:
        add_check(
            key="video_generation.segmented_long_video",
            severity="warn",
            message="Requested duration exceeds the video provider 15-second clip limit; Crispy will generate shorter segments and stitch them.",
            stage_name="video_generation",
            agent_name="video_generation_agent",
        )

    if "copy_image_generation" in stage_plan and marketplace_goal:
        if not (has_image_inputs or has_video_inputs):
            add_check(
                key="marketplace_main_image.reference_media",
                severity="error",
                message="Marketplace main-image generation requires at least one uploaded product image or video reference.",
                stage_name="intake",
                agent_name="gm_orchestrator",
            )
        from app.services.agent_api_configs import resolve_agent_config

        copy_cfg = resolve_agent_config(db, agent_name="copy_image_agent", run_provider="openai", run_model="gpt-4.1")
        image_extra = ((copy_cfg.get("extra") or {}).get("image_config") or {})
        if image_extra.get("supports_reference_edit") is False:
            add_check(
                key="copy_image_generation.reference_edit",
                severity="error",
                message="Marketplace main-image generation requires reference/edit image support, but image_config explicitly disables it.",
                stage_name="copy_image_generation",
                agent_name="copy_image_agent",
            )

    if "storyboard_image_generation" in stage_plan:
        try:
            candidate_count = normalize_storyboard_candidate_count(
                creative_specs.get("storyboard_candidate_count")
            )
        except ValueError:
            candidate_count = 1
        if candidate_count > 1:
            add_check(
                key="storyboard_image_generation.multi_candidate_cost",
                severity="warn",
                message=(
                    f"Storyboard multi-candidate generation is set to {candidate_count} candidates per beat. "
                    "Expect higher image cost and a slower review surface."
                ),
                stage_name="storyboard_image_generation",
                agent_name="storyboard_agent",
            )

    if "visual_quality_assessment" in stage_plan and "video_generation" in stage_plan:
        social_review_contract = get_social_review_contract(
            creative_specs.get("platform") or "",
            pipeline_mode,
            creative_specs,
        )
        required_checks = {
            str(check).strip().lower()
            for check in (social_review_contract.get("required_checks") or [])
            if str(check).strip()
        }
        if not required_checks or {"first_frame_clarity", "continuity"} & required_checks:
            add_check(
                key="visual_quality_assessment.frame_review",
                severity="warn",
                message=(
                    "Video outputs may still need frame review in visual QA for first-frame clarity, continuity, or remote provider gaps."
                ),
                stage_name="visual_quality_assessment",
                agent_name="review_director",
            )

    if not checks:
        checks.append(
            {
                "key": "preflight.ok",
                "severity": "ok",
                "message": "No obvious compatibility risks detected for current mode and inputs.",
                "stage_name": None,
                "agent_name": None,
            }
        )

    errors = sum(1 for item in checks if item["severity"] == "error")
    warns = sum(1 for item in checks if item["severity"] == "warn")
    summary = f"Preflight completed: {errors} error(s), {warns} warning(s)."
    return {
        "ok": overall != "error",
        "severity": overall,
        "summary": summary,
        "checks": checks,
        "capabilities": capabilities,
    }
