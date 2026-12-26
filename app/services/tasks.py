"""Harness-first creative task lifecycle, templates, brief cards, and agent handoff."""
from __future__ import annotations

import re
import uuid
from pathlib import Path
from typing import Any

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.data.models import (
    AgentTraceEvent,
    Artifact,
    Campaign,
    ExecutionMemoryEntry,
    GmMemory,
    GmReflection,
    HarnessTaskStatus,
    InspirationItem,
    InstructionBoard,
    InstructionBoardEvent,
    InstructionBoardRevision,
    MediaGenerationRequest,
    PerformanceSnapshot,
    PipelineRun,
    Product,
    Project,
    RunVariant,
    ScoreCard,
    StageTask,
    VariantAsset,
    VariantReview,
    VariantScore,
    VideoProject,
    VideoRender,
    VideoRevision,
    Workspace,
)
from app.schemas.boards import (
    BRIEF_CARD_WIDTH,
    BoardAssetNode,
    BoardBriefField,
    BoardBriefNode,
    BoardNoteNode,
    BoardRegionNode,
    BoardRole,
    BoardScene,
)
from app.services.board_compose import image_size
from app.services.boards import (
    _actor_kind,
    compile_scene,
    get_board,
    latest_board,
    run_boards,
    save_board,
)
from app.services.brand_vi import (
    detect_brand_vi_conflicts,
    get_active_brand_vi,
    list_brand_vis,
    serialize_brand_vi_compact,
)
from app.services.dimension_cards import list_reusable_assets, serialize_reusable_asset
from app.services.inspirations import _effective_media_items, ensure_default_inspirations
from app.services.intake_assets import IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, process_uploaded_payloads
from app.services.media_generation import list_generation_requests, serialize_generation_request
from app.services.projects import (
    get_active_project_id,
    load_project_manifest,
    project_dir_from_id,
)
from app.services.run_media import run_media_summaries

_TASK_CODE_RE = re.compile(r"^TSK-(\d+)$", re.IGNORECASE)
_ALLOWED_HARNESS_STATUSES = {item.value for item in HarnessTaskStatus}

TASK_TEMPLATES: tuple[dict[str, Any], ...] = (
    {
        "key": "blank",
        "name_en": "Blank Canvas",
        "name_zh": "空白画布",
        "description_en": "Start with Goal + Output Specs cards on a free visual canvas.",
        "description_zh": "从目标卡与输出尺寸卡和自由画布开始，随时补充卡片和素材。",
        "cards": [
            {
                "section": "goal",
                "title": "Idea & Goal",
                "body": "",
                "fields": [
                    {"label": "Objective", "value": ""},
                    {"label": "Deliverable", "value": ""},
                ],
                "w": 400,
                "h": 250,
            },
            {
                "section": "deliverables",
                "title": "Output Specs",
                "body": "",
                "fields": [
                    {"label": "Media", "value": "Image"},
                    {"label": "Preset", "value": "Shopify / Web Hero"},
                    {"label": "Aspect Ratio", "value": "16:9"},
                    {"label": "Dimensions", "value": "2048×1152 px"},
                    {"label": "Resolution", "value": "2K"},
                ],
                "w": 400,
                "h": 420,
            },
        ],
    },
    {
        "key": "social_post",
        "name_en": "Social Post",
        "name_zh": "社媒图文帖",
        "description_en": "Goal, deliverables, channel/audience, and copy constraints.",
        "description_zh": "包含目标、交付规格、渠道受众与文案约束卡片。",
        "cards": [
            {
                "section": "goal",
                "title": "Idea & Goal",
                "body": "",
                "fields": [
                    {"label": "Campaign / Hook", "value": ""},
                    {"label": "Offer / CTA", "value": ""},
                ],
                "w": 400,
                "h": 250,
            },
            {
                "section": "deliverables",
                "title": "Deliverables & Format",
                "body": "",
                "fields": [
                    {"label": "Media", "value": "Image"},
                    {"label": "Preset", "value": "IG / Meta Post"},
                    {"label": "Aspect Ratio", "value": "4:5"},
                    {"label": "Dimensions", "value": "1080×1350 px"},
                    {"label": "Resolution", "value": "1K"},
                    {"label": "Format", "value": "Static post image + caption"},
                    {"label": "Variations", "value": "3"},
                ],
                "w": 400,
                "h": 460,
            },
            {
                "section": "channel",
                "title": "Channel & Audience",
                "body": "",
                "fields": [
                    {"label": "Channel", "value": "Instagram / Meta"},
                    {"label": "Audience", "value": ""},
                ],
                "w": 400,
                "h": 250,
            },
            {
                "section": "constraints",
                "title": "Must-Haves & Avoid",
                "body": "",
                "fields": [
                    {"label": "Must include", "value": ""},
                    {"label": "Avoid", "value": ""},
                ],
                "w": 400,
                "h": 250,
            },
        ],
    },
    {
        "key": "product_hero",
        "name_en": "Product Hero",
        "name_zh": "产品主视觉",
        "description_en": "Hero shots for storefront, PDP, or marketplace listings.",
        "description_zh": "适用于官网首图、详情页或平台主图的视觉规格卡。",
        "cards": [
            {
                "section": "goal",
                "title": "Hero Shot Direction",
                "body": "",
                "fields": [
                    {"label": "Scene / Mood", "value": ""},
                    {"label": "Lighting", "value": ""},
                ],
                "w": 400,
                "h": 250,
            },
            {
                "section": "deliverables",
                "title": "Output Specs",
                "body": "",
                "fields": [
                    {"label": "Media", "value": "Image"},
                    {"label": "Preset", "value": "Product Square"},
                    {"label": "Aspect Ratio", "value": "1:1"},
                    {"label": "Dimensions", "value": "2048×2048 px"},
                    {"label": "Resolution", "value": "2K"},
                    {"label": "Placement", "value": "Storefront hero / PDP"},
                    {"label": "Count", "value": "4"},
                ],
                "w": 400,
                "h": 460,
            },
            {
                "section": "constraints",
                "title": "Product Fidelity",
                "body": "Keep logo, label typography, and packaging silhouette faithful to reference.",
                "fields": [
                    {"label": "Preserve", "value": "Brand mark & colorway"},
                    {"label": "Avoid", "value": ""},
                ],
                "w": 400,
                "h": 270,
            },
        ],
    },
    {
        "key": "carousel",
        "name_en": "Carousel / Multi-Slide",
        "name_zh": "多图轮播",
        "description_en": "Narrative arc across slides with consistent visual style.",
        "description_zh": "规划多页轮播叙事结构、每页重点与统一视觉风格。",
        "cards": [
            {
                "section": "goal",
                "title": "Carousel Storyline",
                "body": "",
                "fields": [
                    {"label": "Slide 1 Hook", "value": ""},
                    {"label": "Middle Proof", "value": ""},
                    {"label": "Final CTA", "value": ""},
                ],
                "w": 400,
                "h": 290,
            },
            {
                "section": "deliverables",
                "title": "Slide Specs",
                "body": "",
                "fields": [
                    {"label": "Media", "value": "Image"},
                    {"label": "Preset", "value": "IG / Meta Post"},
                    {"label": "Aspect Ratio", "value": "4:5"},
                    {"label": "Dimensions", "value": "1080×1350 px"},
                    {"label": "Resolution", "value": "1K"},
                    {"label": "Slides", "value": "5 slides"},
                    {"label": "Safe Margins", "value": "Keep text clear of edges"},
                ],
                "w": 400,
                "h": 460,
            },
            {
                "section": "copy",
                "title": "On-Image Copy Points",
                "body": "",
                "fields": [
                    {"label": "Tone", "value": ""},
                    {"label": "Language", "value": "en-US"},
                ],
                "w": 400,
                "h": 250,
            },
        ],
    },
    {
        "key": "short_video",
        "name_en": "Short Video / Reel",
        "name_zh": "短视频 / Reel",
        "description_en": "Hook, pacing, visual beats, and caption/audio notes.",
        "description_zh": "覆盖前三秒钩子、镜头节奏、画幅与字幕要求。",
        "cards": [
            {
                "section": "goal",
                "title": "Video Concept & Hook",
                "body": "",
                "fields": [
                    {"label": "First 3s Hook", "value": ""},
                    {"label": "Core Proof", "value": ""},
                    {"label": "CTA", "value": ""},
                ],
                "w": 400,
                "h": 290,
            },
            {
                "section": "deliverables",
                "title": "Format & Pacing",
                "body": "",
                "fields": [
                    {"label": "Media", "value": "Video"},
                    {"label": "Preset", "value": "TikTok / Reel / Story"},
                    {"label": "Aspect Ratio", "value": "9:16"},
                    {"label": "Dimensions", "value": "1080×1920 px"},
                    {"label": "Resolution", "value": "1080p"},
                    {"label": "Channel", "value": "TikTok / Reels / Shorts"},
                    {"label": "Duration", "value": "15s"},
                ],
                "w": 400,
                "h": 460,
            },
            {
                "section": "constraints",
                "title": "Visual & Audio Rules",
                "body": "",
                "fields": [
                    {"label": "Captions", "value": "Burned-in concise subtitles"},
                    {"label": "Avoid", "value": ""},
                ],
                "w": 400,
                "h": 250,
            },
        ],
    },
)

SPECIAL_TASK_TEMPLATES: tuple[dict[str, Any], ...] = (
    {
        "key": "brand_vi",
        "name_en": "Brand VI Co-Creation",
        "name_zh": "品牌 VI 共创",
        "description_en": "Explore 2–3 visual directions on canvas and publish durable Brand VI guidance.",
        "description_zh": "在画布上探索并对比 2–3 套视觉方向，沉淀为长期品牌 VI 规范。",
        "cards": [
            {
                "section": "goal",
                "title": "Brand Essence",
                "body": "",
                "fields": [
                    {"label": "Brand", "value": ""},
                    {"label": "Positioning", "value": ""},
                    {"label": "Audience", "value": ""},
                ],
                "w": 400,
                "h": 260,
            },
            {
                "section": "references",
                "title": "Visual References & Avoid",
                "body": "",
                "fields": [
                    {"label": "On-Brand Mood", "value": ""},
                    {"label": "Avoid", "value": ""},
                ],
                "w": 400,
                "h": 240,
            },
            {
                "section": "deliverables",
                "title": "VI Deliverables",
                "body": "Compare visual directions on canvas, then save the approved Brand VI via save_brand_vi.",
                "fields": [
                    {"label": "Channels", "value": "Social, Storefront, Ads"},
                    {"label": "Output", "value": "Colors + Typography + Visual Style + Do/Don't + References"},
                ],
                "w": 400,
                "h": 240,
            },
        ],
    },
)

_TEMPLATES_BY_KEY = {item["key"]: item for item in (*TASK_TEMPLATES, *SPECIAL_TASK_TEMPLATES)}


def list_task_templates() -> list[dict[str, Any]]:
    return [dict(item) for item in TASK_TEMPLATES]


def normalize_task_code(ref: str | None) -> str | None:
    cleaned = (ref or "").strip()
    if not cleaned:
        return None
    match = _TASK_CODE_RE.fullmatch(cleaned)
    if not match:
        return None
    num = int(match.group(1))
    return f"TSK-{num:03d}" if num < 1000 else f"TSK-{num}"


def next_task_code(db: Session) -> str:
    codes = db.scalars(
        select(PipelineRun.task_code).where(
            PipelineRun.task_code.is_not(None),
            PipelineRun.task_code != "",
        )
    ).all()
    max_num = 0
    used: set[str] = set()
    for raw in codes:
        text_val = str(raw).strip().upper()
        used.add(text_val)
        match = _TASK_CODE_RE.fullmatch(text_val)
        if match:
            max_num = max(max_num, int(match.group(1)))
    seq = max_num + 1
    while True:
        candidate = f"TSK-{seq:03d}" if seq < 1000 else f"TSK-{seq}"
        if candidate not in used:
            return candidate
        seq += 1


def resolve_run_or_task(db: Session, ref: str | None) -> PipelineRun | None:
    cleaned = (ref or "").strip()
    if not cleaned:
        return None
    direct = db.get(PipelineRun, cleaned)
    if direct is not None:
        return direct
    upper = cleaned.upper()
    row = db.scalar(select(PipelineRun).where(func.upper(PipelineRun.task_code) == upper))
    if row is not None:
        return row
    normalized = normalize_task_code(cleaned)
    if normalized and normalized != upper:
        return db.scalar(select(PipelineRun).where(func.upper(PipelineRun.task_code) == normalized))
    return None


def normalize_harness_status(raw_status: str | None) -> str:
    value = (raw_status or "").strip().lower()
    if value in _ALLOWED_HARNESS_STATUSES:
        return value
    mapping = {
        "queued": HarnessTaskStatus.IN_PROGRESS.value,
        "running": HarnessTaskStatus.IN_PROGRESS.value,
        "waiting_review": HarnessTaskStatus.NEEDS_REVIEW.value,
        "completed": HarnessTaskStatus.DONE.value,
        "failed": HarnessTaskStatus.NEEDS_REVIEW.value,
        "rejected": HarnessTaskStatus.NEEDS_REVIEW.value,
    }
    return mapping.get(value, HarnessTaskStatus.DRAFT.value)


def build_agent_handoff_prompt(run: PipelineRun) -> str:
    code = run.task_code or run.id
    label = (run.title or run.product_code or code).strip()
    if (run.template_key or "").strip() == "brand_vi":
        return (
            f'Co-create Brand VI on Crispy task {code} ("{label}"). '
            f'Read skills/brand-vi/SKILL.md and call get_task("{code}") via crispy-workbench MCP. '
            f"Pin 2-3 visual direction boards on the canvas for comparison, then save the approved VI via save_brand_vi."
        )
    return (
        f'Work on Crispy task {code} ("{label}"). '
        f'Call get_task("{code}") via crispy-workbench MCP to read the shop context, active Brand VI, '
        f"brief cards, and canvas controls (output specs, asset locks, camera & lighting), then start creating."
    )


def summarize_task_brief(board: InstructionBoard | None) -> tuple[str, int]:
    if board is None or not board.document:
        return "", 0
    try:
        scene = BoardScene.model_validate(board.document)
    except ValueError:
        return "", 0
    cards = [item for item in scene.items if isinstance(item, BoardBriefNode)]
    if not cards:
        return (scene.goal or "").strip()[:180], 0
    snippets: list[str] = []
    for card in cards:
        if card.body.strip():
            snippets.append(card.body.strip())
            break
        for field in card.fields:
            if field.value.strip():
                snippets.append(f"{field.label}: {field.value.strip()}")
                break
        if snippets:
            break
    summary = snippets[0] if snippets else (scene.goal or cards[0].title or "").strip()
    return summary[:180], len(cards)


def _shop_context_for_project(project_id: str | None, root: Path) -> dict[str, Any]:
    if not project_id:
        return {}
    try:
        project_dir = project_dir_from_id(project_id, projects_root=root / "projects")
        manifest = load_project_manifest(project_dir)
        project_meta = manifest.get("project") if isinstance(manifest, dict) else {}
        if not isinstance(project_meta, dict):
            project_meta = {}
        return {
            "id": project_id,
            "path": str(project_dir),
            "name": str(project_meta.get("name") or project_id),
            "shop_name": str(project_meta.get("shop_name") or ""),
            "url": str(project_meta.get("url") or ""),
            "industry_code": str(project_meta.get("industry_code") or "general"),
            "market": str(project_meta.get("market") or "US"),
            "locale": str(project_meta.get("locale") or "en-US"),
            "description": str(project_meta.get("description") or ""),
            "channels": list(project_meta.get("channels") or [])
            if isinstance(project_meta.get("channels"), list)
            else [],
        }
    except (OSError, ValueError):
        return {"id": project_id}


def _ensure_harness_parents(
    db: Session,
    *,
    workspace_project_id: str | None,
    shop_context: dict[str, Any],
) -> tuple[Workspace, Project, Product, Campaign]:
    ws_name = (
        str(shop_context.get("shop_name") or "").strip()
        or str(shop_context.get("name") or "").strip()
        or (workspace_project_id or "default_shop")
    )[:128]
    workspace = db.scalar(select(Workspace).where(Workspace.name == ws_name))
    if workspace is None:
        workspace = Workspace(
            name=ws_name,
            industry_code=str(shop_context.get("industry_code") or "general")[:128],
            store_url=str(shop_context.get("url") or "")[:512] or None,
            description=str(shop_context.get("description") or "") or None,
        )
        db.add(workspace)
        db.flush()

    proj_name = (workspace_project_id or "default")[:128]
    market = str(shop_context.get("market") or "US")[:16]
    locale = str(shop_context.get("locale") or "en-US")[:16]
    project = db.scalar(
        select(Project).where(Project.workspace_id == workspace.id, Project.name == proj_name)
    )
    if project is None:
        project = Project(
            workspace_id=workspace.id,
            name=proj_name,
            market=market,
            locale=locale,
        )
        db.add(project)
        db.flush()

    prod_code = f"harness-{proj_name}"[:128]
    product = db.scalar(select(Product).where(Product.product_code == prod_code))
    if product is None:
        product = db.scalar(select(Product).where(Product.project_id == project.id).limit(1))
    if product is None:
        product = Product(
            project_id=project.id,
            name=f"{ws_name} Creative Tasks"[:128],
            product_code=prod_code,
        )
        db.add(product)
        db.flush()

    campaign = db.scalar(
        select(Campaign).where(
            Campaign.project_id == project.id,
            Campaign.name == "Harness Tasks",
        )
    )
    if campaign is None:
        campaign = Campaign(
            project_id=project.id,
            product_id=product.id,
            name="Harness Tasks",
            channel="multi",
            objective="creative_production",
        )
        db.add(campaign)
        db.flush()

    return workspace, project, product, campaign


def _build_initial_brief_nodes(
    *,
    template_key: str,
    title: str,
    goal: str,
    brief_cards: list[dict[str, Any]] | None,
    actor: str,
) -> list[BoardBriefNode]:
    if brief_cards is not None:
        specs = brief_cards
    else:
        tpl = _TEMPLATES_BY_KEY.get(template_key) or _TEMPLATES_BY_KEY["blank"]
        specs = list(tpl["cards"])

    nodes: list[BoardBriefNode] = []
    x = 40.0
    y = 40.0
    for idx, raw in enumerate(specs):
        section = str(raw.get("section") or "custom").strip() or "custom"
        card_title = str(raw.get("title") or "Brief").strip()[:120]
        body = str(raw.get("body") or "").strip()
        if idx == 0 and goal.strip() and not body:
            body = goal.strip()
        raw_fields = raw.get("fields") or []
        fields = [
            BoardBriefField(
                label=str(f.get("label") or "").strip()[:80],
                value=str(f.get("value") or "").strip()[:500],
            )
            for f in raw_fields
            if isinstance(f, dict) and str(f.get("label") or "").strip()
        ]
        if idx == 0 and title.strip() and template_key == "blank" and not body and not any(f.value for f in fields):
            body = title.strip()
        w = BRIEF_CARD_WIDTH
        h = float(raw.get("h") or 250)
        nodes.append(
            BoardBriefNode(
                id=f"br_{uuid.uuid4().hex[:8]}",
                type="brief",
                section=section,  # type: ignore[arg-type]
                title=card_title,
                body=body,
                fields=fields,
                x=x,
                y=y,
                w=w,
                h=h,
                created_by=actor,
            )
        )
        y += h + 24.0
    return nodes


def create_harness_task(
    db: Session,
    *,
    title: str,
    template_key: str = "blank",
    workspace_project_id: str | None = None,
    goal: str = "",
    brief_cards: list[dict[str, Any]] | None = None,
    initial_status: str = HarnessTaskStatus.DRAFT.value,
    actor: str = "human",
    inspiration_ids: list[str] | None = None,
    root: Path | None = None,
) -> tuple[PipelineRun, InstructionBoard]:
    cleaned_title = (title or "").strip()
    if not cleaned_title:
        raise ValueError("title is required")
    tpl_key = (template_key or "blank").strip() or "blank"
    if tpl_key not in _TEMPLATES_BY_KEY:
        tpl_key = "blank"
    status_val = normalize_harness_status(initial_status)
    base_root = root if root is not None else Path.cwd()
    active_proj_id = (workspace_project_id or "").strip() or get_active_project_id(
        projects_root=base_root / "projects",
        runtime_dir=base_root / ".runtime",
    )
    shop_context = _shop_context_for_project(active_proj_id, base_root)
    workspace, project, product, campaign = _ensure_harness_parents(
        db,
        workspace_project_id=active_proj_id,
        shop_context=shop_context,
    )
    code = next_task_code(db)
    run = PipelineRun(
        workspace_id=workspace.id,
        project_id=project.id,
        product_id=product.id,
        campaign_id=campaign.id,
        status=status_val,
        current_stage=None,
        market=str(shop_context.get("market") or "US")[:16],
        locale=str(shop_context.get("locale") or "en-US")[:16],
        pipeline_mode="copy_image_only",
        approval_mode="manual",
        product_code=code,
        industry_code=str(shop_context.get("industry_code") or "general")[:128],
        creative_preset="custom",
        creative_specs={},
        variant_count=1,
        task_code=code,
        title=cleaned_title[:200],
        task_mode="harness",
        workspace_project_id=active_proj_id,
        template_key=tpl_key,
        context_json={"shop_project": shop_context} if shop_context else {},
    )
    db.add(run)
    db.flush()

    nodes = _build_initial_brief_nodes(
        template_key=tpl_key,
        title=cleaned_title,
        goal=goal,
        brief_cards=brief_cards,
        actor=actor,
    )
    scene = BoardScene(
        version=1,
        goal=(goal or cleaned_title).strip(),
        goal_created_by=actor,
        items=nodes,
        links=[],
    )
    board = save_board(
        db,
        run,
        scene,
        title="Brief & Canvas",
        actor=actor,
        op="create",
    )

    for insp_id in inspiration_ids or []:
        if (insp_id or "").strip():
            attach_inspiration_to_task(
                db,
                run,
                insp_id.strip(),
                pin_to_board=True,
                role="reference",
                actor=actor,
            )

    db.refresh(board)
    return run, board


def update_harness_task(
    db: Session,
    run: PipelineRun,
    *,
    title: str | None = None,
    status: str | None = None,
    workspace_project_id: str | None = None,
) -> PipelineRun:
    if title is not None:
        cleaned = title.strip()
        if not cleaned:
            raise ValueError("title cannot be empty")
        run.title = cleaned[:200]
    if status is not None:
        cleaned_status = status.strip().lower()
        if cleaned_status not in _ALLOWED_HARNESS_STATUSES:
            raise ValueError(
                f"invalid status '{status}'; expected one of {sorted(_ALLOWED_HARNESS_STATUSES)}"
            )
        run.status = cleaned_status
    if workspace_project_id is not None:
        run.workspace_project_id = workspace_project_id.strip() or None
    db.add(run)
    db.flush()
    return run


def delete_harness_task(db: Session, run: PipelineRun) -> None:
    board_ids = list(
        db.scalars(select(InstructionBoard.id).where(InstructionBoard.run_id == run.id)).all()
    )
    if board_ids:
        db.execute(delete(InstructionBoardEvent).where(InstructionBoardEvent.board_id.in_(board_ids)))
        db.execute(delete(InstructionBoardRevision).where(InstructionBoardRevision.board_id.in_(board_ids)))
        db.execute(delete(InstructionBoard).where(InstructionBoard.id.in_(board_ids)))

    video_ids = list(db.scalars(select(VideoProject.id).where(VideoProject.run_id == run.id)).all())
    if video_ids:
        db.execute(delete(VideoRender).where(VideoRender.project_id.in_(video_ids)))
        db.execute(delete(VideoRevision).where(VideoRevision.project_id.in_(video_ids)))
        db.execute(delete(VideoProject).where(VideoProject.id.in_(video_ids)))

    db.execute(delete(MediaGenerationRequest).where(MediaGenerationRequest.run_id == run.id))
    db.execute(delete(VariantReview).where(VariantReview.run_id == run.id))
    db.execute(delete(VariantScore).where(VariantScore.run_id == run.id))
    db.execute(delete(VariantAsset).where(VariantAsset.run_id == run.id))
    db.execute(delete(RunVariant).where(RunVariant.run_id == run.id))
    db.execute(delete(ScoreCard).where(ScoreCard.run_id == run.id))
    db.execute(delete(AgentTraceEvent).where(AgentTraceEvent.run_id == run.id))
    db.execute(delete(ExecutionMemoryEntry).where(ExecutionMemoryEntry.run_id == run.id))
    db.execute(delete(Artifact).where(Artifact.run_id == run.id))
    db.execute(delete(StageTask).where(StageTask.run_id == run.id))
    db.execute(update(PerformanceSnapshot).where(PerformanceSnapshot.run_id == run.id).values(run_id=None))
    db.execute(update(GmMemory).where(GmMemory.run_id == run.id).values(run_id=None))
    db.execute(update(GmReflection).where(GmReflection.run_id == run.id).values(run_id=None))
    db.delete(run)
    db.flush()


def _next_asset_mark(scene: BoardScene) -> int:
    used = {item.mark for item in scene.items if isinstance(item, BoardAssetNode)}
    for mark in range(1, 100):
        if mark not in used:
            return mark
    raise ValueError("all 99 board asset marks are in use")


def _pin_media_items_to_board(
    db: Session,
    run: PipelineRun,
    items: list[dict[str, Any]],
    *,
    actor: str,
    prompt_card: dict[str, Any] | None = None,
) -> tuple[list[dict[str, Any]], str | None]:
    if not items and not prompt_card:
        return [], None
    board = latest_board(db, run.id)
    if board is not None and board.document:
        scene = BoardScene.model_validate(board.document)
        expected_rev: int | None = board.revision
        board_id: str | None = board.id
        board_title = board.title or "Brief & Canvas"
    else:
        scene = BoardScene(version=1, goal=(run.title or "").strip(), goal_created_by=actor)
        expected_rev = None
        board_id = board.id if board is not None else None
        board_title = "Brief & Canvas"

    existing_uris = {
        item.uri: item for item in scene.items if isinstance(item, BoardAssetNode)
    }
    boxes = [
        (item.x, item.y, item.x + item.w, item.y + item.h)
        for item in scene.items
        if hasattr(item, "w") and hasattr(item, "h")
    ]
    start_x = (max(box[2] for box in boxes) + 64.0) if boxes else 460.0
    start_y = min((box[1] for box in boxes), default=40.0)
    cursor_x = round(max(start_x, 460.0), 1)
    cursor_y = round(start_y, 1)

    pinned: list[dict[str, Any]] = []
    changed = False
    for entry in items:
        uri = str(entry["uri"])
        existing = existing_uris.get(uri)
        if existing is not None:
            pinned.append(
                {
                    "node_id": existing.id,
                    "mark": existing.mark,
                    "uri": existing.uri,
                    "caption": existing.caption,
                }
            )
            continue
        kind = entry.get("kind", "image")
        dims = image_size(uri, run.id) if kind == "image" else None
        width = 300.0
        if dims and dims[0]:
            height = round(max(120.0, min(480.0, width * (dims[1] / dims[0]))), 1)
        elif kind == "video":
            height = 180.0
        else:
            height = 240.0
        node = BoardAssetNode(
            id=f"a_{uuid.uuid4().hex[:8]}",
            type="asset",
            mark=_next_asset_mark(scene),
            assetId=str(entry["asset_id"])[:64],
            uri=uri,
            role=entry.get("role", "reference"),
            caption=str(entry.get("caption") or "")[:300],
            x=cursor_x,
            y=cursor_y,
            w=width,
            h=height,
            created_by=actor,
        )
        scene.items.append(node)
        existing_uris[uri] = node
        pinned.append(
            {
                "node_id": node.id,
                "mark": node.mark,
                "uri": node.uri,
                "caption": node.caption,
            }
        )
        cursor_y = round(cursor_y + height + 24.0, 1)
        changed = True

    prompt_card_id: str | None = None
    if prompt_card and str(prompt_card.get("body") or "").strip():
        body_text = str(prompt_card["body"]).strip()[:2000]
        card_title = str(prompt_card.get("title") or "Reference Prompt").strip()[:120]
        raw_fields = prompt_card.get("fields") or []
        fields = [
            BoardBriefField(
                label=str(f.get("label") or "").strip()[:80],
                value=str(f.get("value") or "").strip()[:500],
            )
            for f in raw_fields
            if isinstance(f, dict) and str(f.get("label") or "").strip() and str(f.get("value") or "").strip()
        ]
        # Estimate initial card height from field count and prompt length so it opens readable.
        est_lines = max(4, (len(body_text) // 44) + body_text.count("\n") + 1)
        card_h = float(min(560, max(260, 110 + len(fields) * 34 + est_lines * 18)))
        brief_node = BoardBriefNode(
            id=f"br_{uuid.uuid4().hex[:8]}",
            type="brief",
            section="references",
            title=card_title,
            body=body_text,
            fields=fields,
            x=cursor_x,
            y=cursor_y,
            w=BRIEF_CARD_WIDTH,
            h=card_h,
            created_by=actor,
        )
        scene.items.append(brief_node)
        prompt_card_id = brief_node.id
        changed = True

    if changed:
        save_board(
            db,
            run,
            scene,
            board_id=board_id,
            title=board_title,
            actor=actor,
            expected_revision=expected_rev,
            op="attach_media",
        )
    return pinned, prompt_card_id


def attach_task_files(
    db: Session,
    run: PipelineRun,
    uploads: list[dict[str, Any]],
    *,
    pin_to_board: bool = True,
    role: BoardRole = "reference",
    actor: str = "human",
) -> dict[str, Any]:
    summary, artifacts = process_uploaded_payloads(run.id, uploads)
    pinned_inputs: list[dict[str, Any]] = []
    created_artifacts: list[dict[str, Any]] = []
    for item in artifacts:
        art = Artifact(
            run_id=run.id,
            stage_name="intake",
            artifact_type=item["type"],
            uri=item["uri"],
            payload=item.get("payload") or {},
        )
        db.add(art)
        db.flush()
        created_artifacts.append({"id": art.id, "type": art.artifact_type, "uri": art.uri})
        if item["type"] == "input_file":
            ext = Path(item["uri"]).suffix.lower()
            if ext in IMAGE_EXTENSIONS or ext in VIDEO_EXTENSIONS:
                pinned_inputs.append(
                    {
                        "asset_id": art.id,
                        "uri": art.uri,
                        "kind": "video" if ext in VIDEO_EXTENSIONS else "image",
                        "role": role,
                        "caption": Path(item["uri"]).name,
                    }
                )

    run.context_json = {
        **(run.context_json or {}),
        "input_assets": summary,
    }
    db.add(run)
    db.flush()

    pinned, _ = (
        _pin_media_items_to_board(db, run, pinned_inputs, actor=actor)
        if pin_to_board and pinned_inputs
        else ([], None)
    )
    return {"artifacts": created_artifacts, "pinned": pinned, "summary": summary}


def attach_inspiration_to_task(
    db: Session,
    run: PipelineRun,
    inspiration_id: str,
    *,
    pin_to_board: bool = True,
    role: BoardRole = "reference",
    actor: str = "human",
    media_indices: list[int] | None = None,
    include_prompt: bool = False,
) -> dict[str, Any]:
    ensure_default_inspirations(db)
    cleaned_id = (inspiration_id or "").strip()
    row = db.get(InspirationItem, cleaned_id)
    if row is None:
        row = db.scalar(select(InspirationItem).where(InspirationItem.seed_key == cleaned_id))
    if row is None:
        raise LookupError(f"inspiration not found: {inspiration_id}")

    media_items = _effective_media_items(row)
    prompt_text = (row.prompt or "").strip()

    if media_indices is None:
        selected_pairs = list(enumerate(media_items))
        if not selected_pairs and not (include_prompt and prompt_text):
            raise ValueError("inspiration item has no media to attach")
    else:
        valid_indices = [
            idx for idx in dict.fromkeys(media_indices) if isinstance(idx, int) and 0 <= idx < len(media_items)
        ]
        if media_indices and not valid_indices and not (include_prompt and prompt_text):
            raise ValueError("invalid media index selection")
        selected_pairs = [(idx, media_items[idx]) for idx in valid_indices]
        if not selected_pairs and not (include_prompt and prompt_text):
            raise ValueError("select at least one image or prompt to attach")

    to_pin: list[dict[str, Any]] = []
    attached: list[dict[str, Any]] = []
    for idx, entry in selected_pairs:
        uri = str(entry.get("media_url") or "").strip()
        if not uri:
            continue
        media_type = "video" if entry.get("media_type") == "video" else "image"
        artifact_type = "reference_video" if media_type == "video" else "reference_image"
        existing = db.scalar(
            select(Artifact).where(Artifact.run_id == run.id, Artifact.uri == uri).limit(1)
        )
        if existing is None:
            existing = Artifact(
                run_id=run.id,
                stage_name="intake",
                artifact_type=artifact_type,
                uri=uri,
                payload={
                    "source": "inspiration",
                    "inspiration_id": row.id,
                    "title": row.title,
                    "prompt": row.prompt,
                    "credit_url": row.credit_url,
                },
            )
            db.add(existing)
            db.flush()
        caption = row.title if len(media_items) == 1 else f"{row.title} ({idx + 1})"
        attached.append({"id": existing.id, "uri": uri, "media_type": media_type})
        to_pin.append(
            {
                "asset_id": existing.id,
                "uri": uri,
                "kind": media_type,
                "role": role,
                "caption": caption,
            }
        )

    prompt_card: dict[str, Any] | None = None
    if include_prompt and prompt_text:
        fields = []
        if row.category:
            fields.append({"label": "Category", "value": row.category})
        if row.credit_name or row.credit_url:
            fields.append({"label": "Credit", "value": row.credit_name or row.credit_url})
        if row.model:
            fields.append({"label": "Model", "value": row.model})
        prompt_card = {
            "title": f"Reference Prompt · {row.title}"[:120],
            "body": prompt_text[:2000],
            "fields": fields,
        }

    pinned, prompt_card_id = (
        _pin_media_items_to_board(db, run, to_pin, actor=actor, prompt_card=prompt_card)
        if pin_to_board and (to_pin or prompt_card is not None)
        else ([], None)
    )
    return {
        "inspiration_id": row.id,
        "title": row.title,
        "attached": attached,
        "pinned": pinned,
        "prompt_card_id": prompt_card_id,
    }


def remove_task_asset(
    db: Session,
    run: PipelineRun,
    uri: str,
    *,
    remove_from_boards: bool = True,
    actor: str = "human",
) -> dict[str, Any]:
    cleaned_uri = (uri or "").strip()
    if not cleaned_uri:
        raise ValueError("uri is required")

    removed_board_nodes = 0
    if remove_from_boards:
        for board in run_boards(db, run.id):
            if not board.document:
                continue
            scene = BoardScene.model_validate(board.document)
            removed_asset_ids = {
                item.id
                for item in scene.items
                if isinstance(item, BoardAssetNode) and item.uri == cleaned_uri
            }
            if not removed_asset_ids:
                continue
            removed_region_ids = {
                item.id
                for item in scene.items
                if isinstance(item, BoardRegionNode) and item.assetId in removed_asset_ids
            }
            pruned_ids = removed_asset_ids | removed_region_ids
            next_items = [item for item in scene.items if item.id not in pruned_ids]
            next_links = [
                link
                for link in scene.links
                if link.from_ not in pruned_ids and link.to not in pruned_ids
            ]
            removed_board_nodes += len(scene.items) - len(next_items)
            scene.items = next_items
            scene.links = next_links
            save_board(
                db,
                run,
                scene,
                board_id=board.id,
                title=board.title or "Brief & Canvas",
                actor=actor,
                expected_revision=board.revision,
                op="remove_media",
            )

    art_result = db.execute(
        delete(Artifact).where(Artifact.run_id == run.id, Artifact.uri == cleaned_uri)
    )
    va_result = db.execute(
        delete(VariantAsset).where(VariantAsset.run_id == run.id, VariantAsset.uri == cleaned_uri)
    )
    deleted_artifacts = int(art_result.rowcount or 0) + int(va_result.rowcount or 0)

    if not deleted_artifacts and not removed_board_nodes:
        raise LookupError(f"task asset not found: {cleaned_uri}")

    # Clean up task-local uploaded files under assets/<run_id>/ while leaving shared library files untouched.
    try:
        run_assets_root = (get_settings().assets_dir / run.id).resolve()
        candidate = Path(cleaned_uri).expanduser()
        if not candidate.is_absolute():
            candidate = (Path.cwd() / candidate).resolve()
        else:
            candidate = candidate.resolve()
        candidate.relative_to(run_assets_root)
        if candidate.is_file():
            candidate.unlink()
    except (ValueError, OSError):
        pass

    db.flush()
    return {
        "uri": cleaned_uri,
        "deleted_artifacts": deleted_artifacts,
        "removed_board_nodes": removed_board_nodes,
    }


def serialize_task_summary(
    db: Session,
    run: PipelineRun,
    *,
    media_summary: dict[str, Any] | None = None,
    board: InstructionBoard | None = None,
) -> dict[str, Any]:
    resolved_board = board if board is not None else latest_board(db, run.id)
    brief_summary, brief_card_count = summarize_task_brief(resolved_board)
    media = (
        media_summary
        if media_summary is not None
        else run_media_summaries(db, [run.id]).get(run.id, {})
    )
    code = run.task_code or run.id
    return {
        "id": run.id,
        "task_code": code,
        "title": (run.title or run.product_code or code).strip(),
        "name": (run.title or run.product_code or code).strip(),
        "status": normalize_harness_status(run.status),
        "raw_status": run.status,
        "task_mode": run.task_mode or "pipeline",
        "workspace_project_id": run.workspace_project_id,
        "template_key": run.template_key or "blank",
        "project_id": run.project_id,
        "product_code": run.product_code or "",
        "pipeline_mode": run.pipeline_mode,
        "brief_summary": brief_summary,
        "brief_card_count": brief_card_count,
        "board_id": resolved_board.id if resolved_board else None,
        "board_revision": resolved_board.revision if resolved_board else 0,
        "board_snapshot_uri": resolved_board.snapshot_uri if resolved_board else "",
        "media_count": media.get("media_count", 0),
        "media_previews": media.get("media_previews", []),
        "agent_prompt": build_agent_handoff_prompt(run),
        "created_at": run.created_at.isoformat() if run.created_at else None,
        "updated_at": run.updated_at.isoformat() if run.updated_at else None,
    }


def build_task_handoff_bundle(
    db: Session,
    run: PipelineRun,
    *,
    board_id: str | None = None,
    root: Path | None = None,
) -> dict[str, Any]:
    base_root = root if root is not None else Path.cwd()
    board = get_board(db, run.id, board_id) if board_id else latest_board(db, run.id)
    compiled: dict[str, Any] = {}
    board_goal = ""
    notes: list[dict[str, Any]] = []
    questions: list[dict[str, Any]] = []
    snapshot_uri = ""
    if board is not None and board.document:
        scene = BoardScene.model_validate(board.document)
        board_goal = scene.goal
        compiled = compile_scene(scene, board.revision, board.snapshot_uri)
        snapshot_uri = board.snapshot_uri or ""
        for item in scene.items:
            if isinstance(item, BoardNoteNode):
                entry = {
                    "node_id": item.id,
                    "text": item.text,
                    "intent": item.intent,
                    "created_by": item.created_by,
                }
                (questions if item.intent == "question" else notes).append(entry)

    media_info = run_media_summaries(db, [run.id], limit=None, include_provenance=True).get(run.id, {})
    pending_redraws = [
        serialize_generation_request(req)
        for req in list_generation_requests(db, run_id=run.id, status="pending", limit=50)
    ]
    shop_context = _shop_context_for_project(run.workspace_project_id, base_root)
    summary = serialize_task_summary(db, run, media_summary=media_info, board=board)
    kb_assets = [
        serialize_reusable_asset(row)
        for row in list_reusable_assets(
            db,
            workspace_project_id=run.workspace_project_id,
            include_shared=True,
        )[:25]
    ]
    active_vi = get_active_brand_vi(db, workspace_project_id=run.workspace_project_id)
    vi_conflicts = detect_brand_vi_conflicts(
        list_brand_vis(db, workspace_project_id=run.workspace_project_id, include_shared=True)
    )
    return {
        **summary,
        "url": f"#/tasks/{summary['task_code']}",
        "shop_project": shop_context,
        "brand_vi": serialize_brand_vi_compact(active_vi) if active_vi is not None else None,
        "brand_vi_conflicts_count": len(vi_conflicts),
        "reusable_assets": kb_assets,
        "board": {
            "id": board.id if board else None,
            "title": board.title if board else "",
            "revision": board.revision if board else 0,
            "snapshot_uri": snapshot_uri,
            "goal": board_goal,
            "digest": compiled.get("digest", ""),
            "frames": compiled.get("frames", []),
            "brief_cards": compiled.get("brief_cards", []),
            "output_specs": compiled.get("output_specs", []),
            "asset_locks": compiled.get("asset_locks", []),
            "camera_lighting": compiled.get("camera_lighting", []),
            "assets": compiled.get("assets", []),
            "regions": compiled.get("regions", []),
            "links": compiled.get("links", []),
            "notes": notes,
            "questions": questions,
            "agent_annotations": compiled.get("agent_annotations", []),
        },
        "media": media_info.get("media_previews", []),
        "pending_redraw_requests": pending_redraws,
    }
