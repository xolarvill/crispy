"""workbench — a workspace-wide stdio MCP server for Crispy.

Configure once in an external harness (Antigravity, Codex, Claude Code, etc.)
to collaborate across all Crispy runs, tasks (`TSK-xxx`), and instruction boards:
- discover and select runs (`list_runs`, `select_run`),
- inspect model preferences, advertised tools, and passive feedback stats
  (`get_model_preferences`, `get_model_trust_scorecard`, `register_agent_capabilities`),
- ingest any modality artifact with opaque provenance recipe & lineage and pin
  onto the instruction board (`ingest_artifact`, plus `ingest_generated_image` alias),
- view and claim pending work orders / redraw requests (`list_generation_requests`,
  `claim_generation_request`),
- read and annotate any run's instruction board using all 20 typed canvas tools.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import sys
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

_PROJECT_ROOT = Path(__file__).resolve().parents[2]
if str(_PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(_PROJECT_ROOT))

from mcp.server import Server  # noqa: E402
from mcp.server.stdio import stdio_server  # noqa: E402
from mcp.types import CallToolResult, TextContent, Tool, ToolAnnotations  # noqa: E402
from pydantic import BaseModel, ConfigDict, Field  # noqa: E402
from sqlalchemy import desc, func, select  # noqa: E402
from sqlalchemy.exc import IntegrityError  # noqa: E402

from app.core.config import get_settings  # noqa: E402
from app.data.models import (  # noqa: E402
    InstructionBoard,
    MediaGenerationRequest,
    PipelineRun,
)
from app.data.session import (  # noqa: E402
    SessionLocal,
    get_active_database_url,
    init_db,
    switch_database_url,
)
from app.mcp.boardwright import _error_result, _image_contents  # noqa: E402
from app.schemas.boards import BriefSection  # noqa: E402
from app.services.board_tools import TOOL_SPECS, BoardToolError, BoardToolSession  # noqa: E402
from app.services.boards import (  # noqa: E402
    BoardConflict,
    BoardError,
    board_read_payload_from_bundle,
    get_board,
    latest_board,
    record_board_read,
    run_boards,
)
from app.services.brand_vi import (  # noqa: E402
    create_brand_vi,
    delete_brand_vi,
    detect_brand_vi_conflicts,
    get_active_brand_vi,
    get_brand_vi,
    list_brand_vis,
    serialize_brand_vi,
    update_brand_vi,
)
from app.services.dimension_cards import (  # noqa: E402
    create_reusable_asset,
    generate_blueprint_card,
    get_reusable_asset,
    list_category_profiles,
    list_reusable_assets,
    render_scale_blueprint,
    serialize_dimension_card,
    serialize_reusable_asset,
    update_reusable_asset,
    upsert_dimension_card,
)
from app.services.inspiration_import import (  # noqa: E402
    MAX_BATCH_ITEMS,
    resolve_social_urls,
)
from app.services.inspiration_sync import (  # noqa: E402
    export_inspirations_bundle,
    export_inspirations_zip,
    import_inspirations_bundle,
    import_inspirations_zip,
    sync_inspirations_folder,
)
from app.services.inspirations import (  # noqa: E402
    InspirationValidationError,
    batch_create_inspirations,
    create_inspiration,
    delete_inspiration,
    ingest_inspiration_media,
    list_inspirations,
    serialize_inspiration,
    update_inspiration,
)
from app.services.media_generation import (  # noqa: E402
    claim_generation_request,
    get_aigc_preferences_overview,
    get_model_trust_scorecard,
    ingest_run_artifact,
    ingest_run_image,
    list_generation_requests,
    register_agent_capabilities,
    serialize_generation_request,
)
from app.services.projects import (  # noqa: E402
    discover_projects as discover_workspace_projects,
    get_active_project_id as get_active_workspace_project_id,
    init_project as init_workspace_project,
    set_active_project as set_active_workspace_project,
)
from app.services.run_media import run_media_summaries  # noqa: E402
from app.services.tasks import (  # noqa: E402
    build_task_handoff_bundle,
    create_harness_task,
    normalize_harness_status,
    resolve_run_or_task,
    serialize_task_summary,
    update_harness_task,
)

logger = logging.getLogger("crispy.workbench_mcp")

SERVER_NAME = "crispy-workbench"
SERVER_VERSION = "0.1.0"
SERVER_INSTRUCTIONS = (
    "Workspace-wide MCP for Crispy marketing workbench.\n"
    "Harness-first creative task workflow:\n"
    "1. When the operator shares a task code (e.g. TSK-042), call get_task(task_ref='TSK-042') "
    "to read the shop project context, structured brief cards, media references, compiled board "
    "annotations, and the board snapshot image in one shot.\n"
    "2. When the operator starts from a raw chat idea, call create_task(title=..., template_key=..., "
    "brief_cards=[...]) in the active shop project and reply with the generated TSK-xxx code and URL.\n"
    "3. Call update_task(task_ref=..., status='in_progress' | 'needs_review' | 'done') as work progresses. "
    "All canvas tools (create_brief_card, update_brief_card, place_assets, create_note, compose, etc.) "
    "and media tools accept TSK-xxx or UUID.\n"
    "Execution-agnostic AIGC routing rule (ADR-0001):\n"
    "4. Call get_model_preferences and get_model_trust_scorecard (and consult skills/aigc-routing/SKILL.md) "
    "before generating media.\n"
    "5. Honor explicit preferred_engine / preferred_model when set by executing through your harness or "
    "external MCP/CLI tools; if unavailable or web-only, leave the Work Order pending with its handoff_packet "
    "so the human operator can run it and drop the result back.\n"
    "6. In Auto mode, pick the best external tool/model for the shop and submit outputs of any modality "
    "via ingest_artifact (or ingest_generated_image for images) with engine, model_label, recipe, derived_from, "
    "and fulfills_request_id.\n"
    "7. Check list_generation_requests for pending redraw/work orders assigned to your actor "
    "(or unassigned), claim with claim_generation_request, and pass fulfills_request_id when "
    "submitting the replacement artifact.\n"
    "Inspiration library (social post saver) rule:\n"
    "8. When asked to archive social media posts or creative references into Crispy's inspiration library, "
    "optionally call list_inspirations first to inspect existing categories/tags. For multiple URLs, use "
    "resolve_social_urls (paced, fxtwitter/vxtwitter fallback, dedup check) and batch_save_inspirations "
    "(pooled downloads, dedup, single commit, optional source_url auto-resolve). For single items, call "
    "save_inspiration with title, optional prompt, direct media_url (or local_path/data_uri) or media_items, "
    "credit_name, model (generation model), credit_url, category, tags, and notes.\n"
    "Shop project isolation rule:\n"
    "9. Local shop context, research, drafts, and deliverables live under git-ignored projects/<id>/ folders "
    "(modeled after projects/example/). Call list_projects / select_project / init_project to inspect or "
    "switch the active shop project, and never mix facts across different projects.\n"
    "Dimension Cards certainty rule:\n"
    "10. Reusable subjects (products, mugs, pets, bikes, human models) store orthogonal Dimension Cards "
    "(identity, geometry, pose, modifier, fused_structure) in KB via list_reusable_assets / save_reusable_asset / "
    "save_dimension_card / render_scale_blueprint. Never feed separate geometry + pose cards directly into final "
    "synthesis: run 2->1 structural fusion into fused_structure first, then synthesize in strict ordered_reference_uris "
    "order ([1: structure, 2: identity, 3..N: modifiers]) with category anti-clay-bleed instructions.\n"
    "Brand VI rule:\n"
    "11. Check skills/brand-vi/SKILL.md when importing an existing VI or co-creating one on a task board, and save via "
    "save_brand_vi. Respect the active brand_vi guidance returned in get_task when producing assets.\n"
    "Camera & Lighting rule:\n"
    "12. Respect board.camera_lighting (prompt_guidance, lens, angle, lighting_direction, avoid, linked_targets) "
    "returned by get_task, and use create_brief_card(section='camera_lighting', ...) when proposing optical/lighting setups.\n"
    "Firecrawl marketing skills rule:\n"
    "13. Consult skills/README.md and skills/marketing-teardown/SKILL.md for competitor teardowns and Alexandria "
    "workflows, reusing any Firecrawl connection already active in your harness before prompting for setup."
)


@dataclass(frozen=True)
class WorkbenchMcpConfig:
    actor: str
    run_id: str | None = None
    board_id: str | None = None
    database_url: str | None = None
    stage_task_id: str = "workbench"
    root: Path = Path(".")


def _env(*names: str) -> str | None:
    for name in names:
        value = os.environ.get(name)
        if value and value.strip():
            return value.strip()
    return None


def parse_args(argv: list[str] | None = None) -> WorkbenchMcpConfig:
    parser = argparse.ArgumentParser(
        prog="python -m app.mcp.workbench",
        description="Expose Crispy workspace-wide media & board tools over MCP stdio.",
    )
    parser.add_argument(
        "--actor",
        default=_env("CRISPY_WORKBENCH_ACTOR", "BOARDWRIGHT_ACTOR") or "external_agent",
        help="Agent actor name stamped on ingested images, claims, and board edits.",
    )
    parser.add_argument(
        "--run-id",
        default=_env("CRISPY_WORKBENCH_RUN_ID", "BOARDWRIGHT_RUN_ID"),
        help="Optional initial run ID (omit to operate workspace-wide and switch with select_run).",
    )
    parser.add_argument(
        "--board-id",
        default=_env("CRISPY_WORKBENCH_BOARD_ID", "BOARDWRIGHT_BOARD_ID"),
        help="Optional initial board tab ID.",
    )
    parser.add_argument(
        "--database-url",
        default=_env("CRISPY_WORKBENCH_DATABASE_URL", "BOARDWRIGHT_DATABASE_URL"),
        help="Optional SQLAlchemy database URL (defaults to active app database).",
    )
    parser.add_argument(
        "--stage-task-id",
        default=_env("CRISPY_WORKBENCH_STAGE_TASK_ID", "BOARDWRIGHT_STAGE_TASK_ID") or "workbench",
        help="Provenance prefix for deterministic board node IDs.",
    )
    parser.add_argument(
        "--root",
        default=_env("CRISPY_WORKBENCH_ROOT", "BOARDWRIGHT_ROOT") or str(Path.cwd()),
        help="Base directory for resolving relative local image paths.",
    )
    args = parser.parse_args(argv)
    actor = (args.actor or "").strip()
    if not actor:
        parser.error("--actor cannot be empty")
    if len(actor) > 128:
        parser.error("--actor must be at most 128 characters")
    return WorkbenchMcpConfig(
        actor=actor,
        run_id=(args.run_id or "").strip() or None,
        board_id=(args.board_id or "").strip() or None,
        database_url=(args.database_url or "").strip() or None,
        stage_task_id=(args.stage_task_id or "").strip() or "workbench",
        root=Path(args.root).expanduser().resolve(),
    )


def prepare(config: WorkbenchMcpConfig) -> None:
    if config.database_url:
        switch_database_url(config.database_url)
    init_db()
    if config.run_id:
        with SessionLocal() as db:
            run = resolve_run_or_task(db, config.run_id)
            if run is None:
                raise SystemExit(
                    f"workbench: run '{config.run_id}' not found in {get_active_database_url()}"
                )
            if config.board_id and get_board(db, run.id, config.board_id) is None:
                raise SystemExit(
                    f"workbench: board '{config.board_id}' does not belong to run '{config.run_id}'"
                )


class _McpArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ListProjectsArgs(_McpArgs):
    pass


class SelectProjectArgs(_McpArgs):
    project_id: str = Field(min_length=1, description="Shop project folder ID under projects/ to activate.")


class InitProjectArgs(_McpArgs):
    project_id: str = Field(min_length=1, description="Lowercase slug ID (e.g. acme-skincare).")
    name: str = Field(default="", description="Human-readable project/shop display name.")
    shop_name: str = Field(default="", description="Matching Crispy Workspace shop name.")
    url: str = Field(default="", description="Storefront URL.")
    industry_code: str = Field(default="general", description="Industry code.")
    market: str = Field(default="US", description="Target market.")
    locale: str = Field(default="en-US", description="Default locale.")
    description: str = Field(default="", description="Short shop description.")
    channels: list[str] = Field(default_factory=list, description="Social/commerce channels.")
    activate: bool = Field(default=True, description="Switch active project to the new folder.")
    force: bool = Field(default=False, description="Overwrite an existing project.json manifest.")


class ListTasksArgs(_McpArgs):
    workspace_project_id: str = Field(default="", description="Optional shop project ID filter.")
    status: Literal["", "draft", "ready", "in_progress", "needs_review", "done"] = Field(
        default="", description="Optional harness status filter."
    )
    query: str = Field(default="", description="Optional substring filter on task code, title, or brief.")
    limit: int = Field(default=30, ge=1, le=100)


class McpBriefFieldInput(_McpArgs):
    label: str = Field(min_length=1, max_length=80)
    value: str = Field(default="", max_length=500)


class McpBriefCardInput(_McpArgs):
    section: BriefSection = "custom"
    title: str = Field(min_length=1, max_length=120)
    body: str = Field(default="", max_length=2000)
    fields: list[McpBriefFieldInput] = Field(default_factory=list, max_length=20)


class CreateTaskArgs(_McpArgs):
    title: str = Field(min_length=1, max_length=200, description="Short task title or creative idea.")
    template_key: Literal["blank", "social_post", "product_hero", "carousel", "short_video", "brand_vi"] = Field(
        default="blank", description="Starter brief template to seed on the canvas."
    )
    goal: str = Field(default="", max_length=2000, description="Optional top-level goal / creative direction.")
    brief_cards: list[McpBriefCardInput] | None = Field(
        default=None, description="Optional explicit brief cards (overrides template cards when provided)."
    )
    workspace_project_id: str | None = Field(
        default=None, description="Optional shop project ID (defaults to active shop project)."
    )
    status: Literal["draft", "ready", "in_progress", "needs_review", "done"] = Field(
        default="draft", description="Initial task lifecycle status."
    )
    inspiration_ids: list[str] = Field(
        default_factory=list, max_length=20, description="Optional Inspiration Library IDs to pin onto the canvas."
    )


class GetTaskArgs(_McpArgs):
    task_ref: str | None = Field(
        default=None, description="Short task code (e.g. TSK-042) or UUID (defaults to selected task)."
    )
    board_id: str | None = Field(default=None, description="Optional board tab ID.")
    include_snapshot: bool = Field(
        default=True, description="Attach the rendered board snapshot PNG so you can inspect visual markups."
    )


class UpdateTaskArgs(_McpArgs):
    task_ref: str | None = Field(
        default=None, description="Short task code (e.g. TSK-042) or UUID (defaults to selected task)."
    )
    title: str | None = Field(default=None, min_length=1, max_length=200)
    status: Literal["draft", "ready", "in_progress", "needs_review", "done"] | None = None


class ListRunsArgs(_McpArgs):
    status: str = Field(default="", description="Optional run status filter.")
    query: str = Field(default="", description="Optional substring filter on product_code or run id.")
    limit: int = Field(default=20, ge=1, le=100)


class SelectRunArgs(_McpArgs):
    run_id: str = Field(min_length=1, description="Run ID to select for subsequent board/media calls.")
    board_id: str | None = Field(default=None, description="Optional board tab ID on that run.")


class GetModelPreferencesArgs(_McpArgs):
    workspace_project_id: str | None = Field(default=None, description="Optional shop project ID filter.")
    modality: str | None = Field(default=None, description="Optional modality filter (e.g. image, video, audio, 3d).")


class GetModelTrustScorecardArgs(_McpArgs):
    workspace_project_id: str | None = Field(default=None, description="Optional shop project ID filter.")
    modality: str | None = Field(default=None, description="Optional modality filter (e.g. image, video, audio, 3d).")


class AgentCapabilityInput(_McpArgs):
    name: str = Field(min_length=1, max_length=128)
    modality: str = Field(default="image", max_length=64)
    channel: str = Field(default="agent_native", max_length=64)
    engine_hint: str = Field(default="", max_length=128)
    model_label: str = Field(default="", max_length=128)
    notes: str = Field(default="", max_length=2000)


class RegisterAgentCapabilitiesArgs(_McpArgs):
    workspace_project_id: str | None = Field(default=None, description="Optional shop project ID scope.")
    capabilities: list[AgentCapabilityInput] = Field(min_length=1, max_length=50)


class ListGenerationRequestsArgs(_McpArgs):
    run_id: str | None = Field(default=None, description="Optional run ID filter.")
    status: Literal["", "pending", "claimed", "completed", "cancelled", "failed"] = Field(
        default="pending",
        description="Filter by status (pass '' for all statuses).",
    )
    for_me_only: bool = Field(
        default=False,
        description="When true, show requests assigned to this actor or open to any actor.",
    )
    limit: int = Field(default=30, ge=1, le=100)


class ClaimGenerationRequestArgs(_McpArgs):
    request_id: str = Field(min_length=1, description="Generation/redraw request ID to claim.")
    force: bool = Field(
        default=False,
        description="Set true only to take over a request assigned to another specific actor.",
    )


class IngestArtifactArgs(_McpArgs):
    run_id: str | None = Field(default=None, description="Run ID or TSK-xxx code (defaults to selected run or request's run).")
    local_path: str | None = Field(default=None, description="Local file path to the generated artifact (image, video, audio, 3D GLB, HTML, etc.).")
    data_uri: str | None = Field(default=None, description="Base64 data URI (data:<mime>;base64,...).")
    source_url: str | None = Field(default=None, description="HTTP(S) URL of the generated artifact.")
    mime_type: str | None = Field(default=None, description="Explicit MIME type (optional; inferred from path/data URI if omitted).")
    modality: str | None = Field(default=None, description="Freeform modality label (e.g. image, video, audio, 3d, html, document).")
    filename_hint: str | None = Field(default=None, description="Optional filename hint for storage.")
    prompt: str = Field(default="", description="Prompt or creative direction used to produce this artifact.")
    engine: str | None = Field(default=None, description="Freeform engine/channel label (e.g. antigravity-native, fal-mcp, comfyui, human:jimeng-web).")
    model_label: str | None = Field(default=None, description="Freeform model label (e.g. Nano Banana Pro, Seedance 2, Flux.2, Suno v4.5).")
    recipe: dict[str, Any] = Field(default_factory=dict, description="Opaque model/workflow recipe JSON (seed, steps, workflow graph, parameters, etc.).")
    derived_from: list[str] = Field(default_factory=list, description="Parent artifact/reference URIs this output was derived from.")
    generation_tier: Literal["harness_native", "external_gateway", "builtin", "unknown"] = Field(
        default="harness_native",
        description="Origin tier (defaults to harness_native).",
    )
    caption: str | None = Field(default=None, description="Short caption shown on the instruction board.")
    role: Literal["source", "reference", "style", "output"] = Field(default="output")
    pin_to_board: bool = Field(default=True, description="Automatically pin onto the task's instruction board.")
    board_id: str | None = Field(default=None, description="Target board tab ID.")
    link_from: str | None = Field(default=None, description="Optional source node ID, mark, or asset URI to link from.")
    reference_uris: list[str] = Field(default_factory=list)
    source_asset_uri: str | None = Field(default=None, description="Source asset URI when iterating/redrawing.")
    dimension_card_refs: list[dict[str, Any]] = Field(
        default_factory=list,
        description="Optional Dimension Card provenance records [{asset_id, card_id, axis, uri, status}].",
    )
    fulfills_request_id: str | None = Field(
        default=None,
        description="Pending generation/redraw request ID completed by this artifact.",
    )


class IngestGeneratedImageArgs(_McpArgs):
    run_id: str | None = Field(default=None, description="Run ID (defaults to selected run or request's run).")
    local_path: str | None = Field(default=None, description="Local file path to the generated image.")
    data_uri: str | None = Field(default=None, description="Base64 data URI (data:image/png;base64,...).")
    image_url: str | None = Field(default=None, description="HTTP(S) URL of the generated image.")
    prompt: str = Field(default="", description="Prompt or creative direction used to produce this image.")
    generation_tier: Literal["harness_native", "external_gateway", "builtin", "unknown"] = Field(
        default="harness_native",
        description="Which tier produced this image.",
    )
    model_name: str | None = Field(default=None, description="Exact model name if known (e.g. gpt-image-1).")
    provider_name: str | None = Field(default=None, description="Provider or manager name (e.g. antigravity, magpie).")
    caption: str | None = Field(default=None, description="Short caption shown on the instruction board.")
    role: Literal["source", "reference", "style", "output"] = Field(default="output")
    pin_to_board: bool = Field(default=True, description="Automatically pin onto the run's instruction board.")
    board_id: str | None = Field(default=None, description="Target board tab ID.")
    link_from: str | None = Field(default=None, description="Optional source node ID, mark, or asset URI to link from.")
    reference_uris: list[str] = Field(default_factory=list)
    source_asset_uri: str | None = Field(default=None, description="Source image URI when this is a redraw.")
    dimension_card_refs: list[dict[str, Any]] = Field(
        default_factory=list,
        description="Optional Dimension Card provenance records [{asset_id, card_id, axis, uri, status}].",
    )
    fulfills_request_id: str | None = Field(
        default=None,
        description="Pending generation/redraw request ID completed by this image.",
    )


class ListInspirationsArgs(_McpArgs):
    category: str = Field(default="", description="Optional exact category filter.")
    media_type: Literal["", "image", "video"] = Field(default="", description="Optional media type filter.")
    query: str = Field(default="", description="Substring filter across title, prompt, tags, credit, and notes.")
    tags: list[str] = Field(default_factory=list, description="Optional tag filters (all listed tags must match).")
    limit: int = Field(default=30, ge=1, le=100, description="Maximum number of items to return.")


class McpMediaInput(_McpArgs):
    media_url: str | None = Field(default=None, description="Direct HTTP(S) image/video URL or root-relative path.")
    local_path: str | None = Field(default=None, description="Local file path to an image or video to archive.")
    data_uri: str | None = Field(default=None, description="Base64 data URI (data:image/... or data:video/...).")
    media_type: Literal["image", "video"] | None = Field(
        default=None,
        description="Explicit media type ('image' or 'video'); auto-detected when omitted.",
    )
    poster_url: str | None = Field(default=None, description="Optional video poster/thumbnail URL.")
    poster_local_path: str | None = Field(default=None, description="Optional local video poster image path.")


class SaveInspirationArgs(_McpArgs):
    title: str = Field(min_length=1, max_length=160, description="Short descriptive card title.")
    prompt: str = Field(
        default="",
        max_length=32000,
        description=(
            "Optional reusable image/video prompt text (omit or leave empty for visual-only "
            "references like posters or 3D renders, and fill in later via update_inspiration)."
        ),
    )
    media_url: str | None = Field(default=None, description="Direct HTTP(S) image/video URL or root-relative path.")
    local_path: str | None = Field(default=None, description="Local file path to an image or video to archive.")
    data_uri: str | None = Field(default=None, description="Base64 data URI (data:image/... or data:video/...).")
    media_type: Literal["image", "video"] | None = Field(
        default=None,
        description="Explicit media type ('image' or 'video'); auto-detected when omitted.",
    )
    poster_url: str | None = Field(default=None, description="Optional video poster/thumbnail URL.")
    poster_local_path: str | None = Field(default=None, description="Optional local video poster image path.")
    media_items: list[McpMediaInput] | None = Field(
        default=None,
        max_length=20,
        description="Multiple images/videos belonging to the same prompt (use instead of top-level media_url/local_path).",
    )
    category: str = Field(default="general", min_length=1, max_length=64, description="Category name.")
    tags: list[str] = Field(default_factory=list, max_length=20, description="Tag strings.")
    credit_name: str = Field(default="", max_length=160, description="Original author / account / creator attribution.")
    model: str = Field(default="", max_length=160, description="Generation model used, e.g. Midjourney v6 / Flux / Sora.")
    credit_url: str = Field(default="", max_length=1024, description="Original social post or source page URL.")
    notes: str = Field(default="", max_length=2000, description="Usage notes or style annotations.")
    download_media: bool = Field(
        default=True,
        description="When true, download HTTP(S) media_url locally into Crispy assets with graceful fallback.",
    )


class UpdateInspirationArgs(_McpArgs):
    item_id: str = Field(min_length=1, description="Inspiration item ID to update.")
    title: str | None = Field(default=None, min_length=1, max_length=160)
    prompt: str | None = Field(default=None, max_length=32000)
    media_url: str | None = Field(default=None)
    local_path: str | None = Field(default=None)
    data_uri: str | None = Field(default=None)
    media_type: Literal["image", "video"] | None = Field(default=None)
    poster_url: str | None = Field(default=None)
    poster_local_path: str | None = Field(default=None)
    media_items: list[McpMediaInput] | None = Field(default=None, max_length=20)
    category: str | None = Field(default=None, min_length=1, max_length=64)
    tags: list[str] | None = Field(default=None, max_length=20)
    credit_name: str | None = Field(default=None, max_length=160)
    model: str | None = Field(default=None, max_length=160)
    credit_url: str | None = Field(default=None, max_length=1024)
    notes: str | None = Field(default=None, max_length=2000)
    download_media: bool = Field(default=True)


class DeleteInspirationArgs(_McpArgs):
    item_id: str = Field(min_length=1, description="Inspiration item ID to delete (or hide if seeded default).")


class ResolveSocialUrlsArgs(_McpArgs):
    urls: list[str] = Field(
        min_length=1,
        max_length=MAX_BATCH_ITEMS,
        description="Social post URLs to resolve (currently X/Twitter status URLs).",
    )
    concurrency: int = Field(default=2, ge=1, le=4, description="Max concurrent resolver workers.")
    request_delay_ms: int = Field(
        default=600,
        ge=0,
        le=5000,
        description="Minimum spacing between outbound requests in milliseconds to avoid 429 limits.",
    )


class BatchInspirationItemInput(_McpArgs):
    source_url: str | None = Field(
        default=None,
        max_length=1024,
        description="Optional X/Twitter post URL to auto-resolve media, author, and fallback title/notes.",
    )
    title: str | None = Field(default=None, max_length=160, description="Short descriptive card title.")
    prompt: str = Field(default="", max_length=32000, description="Optional reusable prompt text.")
    media_url: str | None = Field(default=None, description="Direct HTTP(S) image/video URL or root-relative path.")
    local_path: str | None = Field(default=None, description="Local file path to an image or video to archive.")
    data_uri: str | None = Field(default=None, description="Base64 data URI (data:image/... or data:video/...).")
    media_type: Literal["image", "video"] | None = Field(default=None)
    poster_url: str | None = Field(default=None)
    poster_local_path: str | None = Field(default=None)
    media_items: list[McpMediaInput] | None = Field(default=None, max_length=20)
    category: str = Field(default="general", min_length=1, max_length=64)
    tags: list[str] = Field(default_factory=list, max_length=20)
    credit_name: str = Field(default="", max_length=160)
    model: str = Field(default="", max_length=160)
    credit_url: str = Field(default="", max_length=1024)
    notes: str = Field(default="", max_length=2000)
    download_media: bool | None = Field(default=None)


class BatchSaveInspirationsArgs(_McpArgs):
    items: list[BatchInspirationItemInput] = Field(min_length=1, max_length=MAX_BATCH_ITEMS)
    download_media: bool = Field(
        default=True,
        description="Download remote HTTP(S) media locally into Crispy assets with graceful fallback.",
    )
    skip_duplicates: bool = Field(
        default=True,
        description="Skip items whose canonical credit_url/source_url already exists in DB or earlier in the batch.",
    )
    continue_on_error: bool = Field(
        default=True,
        description="Record per-item errors and keep saving valid items instead of aborting the batch.",
    )
    concurrency: int = Field(default=3, ge=1, le=8, description="Max concurrent download/resolve workers.")
    request_delay_ms: int = Field(
        default=200,
        ge=0,
        le=5000,
        description="Minimum spacing between outbound requests in milliseconds to avoid 429 limits.",
    )
    include_images: bool = Field(
        default=False,
        description="When true, attach up to 4 saved local images as ImageContent (false keeps batch responses fast).",
    )


class ExportInspirationsArgs(_McpArgs):
    target_path: str = Field(min_length=1, max_length=1024, description="Destination folder or .zip archive path.")
    merge_existing: bool = Field(
        default=True,
        description="For folder exports, merge with an existing manifest.json instead of overwriting other machines' items.",
    )
    category: str = Field(default="", description="Optional exact category filter.")
    tags: list[str] = Field(default_factory=list, description="Optional tag filters.")
    include_hidden: bool = Field(default=False, description="Include hidden default items.")


class ImportInspirationsArgs(_McpArgs):
    source_path: str = Field(min_length=1, max_length=1024, description="Source bundle folder or .zip archive path.")
    conflict_strategy: Literal["update_newer", "skip", "overwrite"] = Field(
        default="update_newer",
        description="How to handle items matched by ID or canonical credit_url.",
    )


class SyncInspirationsFolderArgs(_McpArgs):
    folder_path: str = Field(
        min_length=1,
        max_length=1024,
        description="Shared folder path (e.g. Syncthing / iCloud / OneDrive / Dropbox).",
    )
    conflict_strategy: Literal["update_newer", "skip", "overwrite"] = Field(
        default="update_newer",
        description="Conflict strategy during the import phase.",
    )


class ListReusableAssetsArgs(_McpArgs):
    workspace_project_id: str = Field(default="", description="Optional shop project ID filter.")
    include_shared: bool = Field(default=True, description="Include shared workspace-wide assets.")
    category: str = Field(default="", description="Optional category filter (product_object, human_apparel, pet_character, vehicle_gear, custom).")
    query: str = Field(default="", description="Optional search query.")


class GetReusableAssetArgs(_McpArgs):
    asset_id: str = Field(min_length=1, description="Reusable asset ID.")
    include_images: bool = Field(default=True, description="Attach existing Dimension Card images as ImageContent.")


class SaveReusableAssetArgs(_McpArgs):
    asset_id: str | None = Field(default=None, description="Existing asset ID to update; omit to create a new asset.")
    workspace_project_id: str | None = Field(default=None, description="Shop project ID (omit or null for shared library).")
    name: str = Field(min_length=1, max_length=160, description="Asset display name.")
    category: str = Field(default="product_object", description="product_object, human_apparel, pet_character, vehicle_gear, or custom.")
    description: str = Field(default="", max_length=4000)
    metric_spec: dict[str, Any] = Field(default_factory=dict, description="Physical dimension parameters (height_cm, preset, etc.).")
    special_modifications: dict[str, Any] = Field(
        default_factory=dict,
        description="Category override rules (wash_notes, fusion_rule, anti_bleed_clause, preserve_details, avoid).",
    )
    tags: list[str] = Field(default_factory=list, max_length=20)


class SaveDimensionCardArgs(_McpArgs):
    asset_id: str = Field(min_length=1, description="Target reusable asset ID.")
    card_id: str | None = Field(default=None, description="Optional existing card ID to update.")
    axis: str = Field(min_length=1, max_length=64, description="Dimension axis: identity, geometry, pose, modifier, fused_structure, or custom.")
    label: str = Field(default="", max_length=128)
    status: Literal["raw", "blueprint", "washed", "locked"] = Field(default="washed")
    uri: str | None = Field(default=None, description="Existing Crispy URI.")
    local_path: str | None = Field(default=None, description="Local image file path to copy into KB.")
    data_uri: str | None = Field(default=None, description="Base64 data URI image.")
    source_uri: str = Field(default="", description="Original raw photo URI if washed.")
    prompt_used: str = Field(default="", description="Prompt used to wash/generate this card.")
    metric_spec: dict[str, Any] = Field(default_factory=dict)
    allow_duplicate: bool = Field(default=False, description="Allow multiple cards on the same canonical axis.")


class RenderScaleBlueprintArgs(_McpArgs):
    category: str = Field(default="product_object", description="Asset category determining blueprint renderer.")
    metric_spec: dict[str, Any] = Field(default_factory=dict, description="Physical dimension spec or human preset.")
    asset_id: str | None = Field(default=None, description="Optional reusable asset ID to store this blueprint on as its geometry card.")
    label: str = Field(default="", max_length=128)
    filename_hint: str = Field(default="blueprint", max_length=64)
    run_id: str | None = Field(default=None, description="Optional task/run ID to pin the rendered blueprint onto.")
    board_id: str | None = Field(default=None, description="Optional board tab ID when pinning.")
    pin_to_board: bool = Field(default=False, description="Pin rendered blueprint onto the run's board.")


class ListBrandVisArgs(_McpArgs):
    workspace_project_id: str = Field(default="", description="Optional shop project ID filter.")
    include_shared: bool = Field(default=True, description="Include shared Brand VIs.")
    status: str = Field(default="", description="Optional status filter: draft, active, archived.")
    scope: str = Field(default="", description="Optional scope filter: primary, sub_brand, campaign, channel.")
    query: str = Field(default="", description="Optional search query.")


class GetBrandViArgs(_McpArgs):
    vi_id: str | None = Field(default=None, description="Brand VI ID (omit to fetch active primary VI for workspace_project_id).")
    workspace_project_id: str = Field(default="", description="Shop project ID when resolving active primary VI.")
    include_images: bool = Field(default=True, description="Attach raster logo and on-brand reference images as ImageContent.")


class SaveBrandViArgs(_McpArgs):
    vi_id: str | None = Field(default=None, description="Existing Brand VI ID to update; omit to create a new VI.")
    workspace_project_id: str | None = Field(default=None, description="Shop project ID (omit or null for shared VI).")
    name: str | None = Field(default=None, min_length=1, max_length=160, description="Brand VI display name (required when creating).")
    status: Literal["draft", "active", "archived"] | None = Field(default=None, description="draft, active, or archived.")
    scope: Literal["primary", "sub_brand", "campaign", "channel"] | None = Field(default=None, description="VI scope.")
    scope_label: str | None = Field(default=None, max_length=128, description="Label for non-primary scopes (e.g. TikTok, Holiday 2026).")
    source_mode: Literal["imported", "co_created", "manual"] | None = Field(default=None)
    source_task_code: str | None = Field(default=None, max_length=32, description="Originating TSK-xxx code when co-created.")
    summary: str | None = Field(default=None, max_length=1000, description="1-2 sentence visual essence.")
    guide: dict[str, Any] | None = Field(
        default=None,
        description="Structured VI guide: colors, typography, visual_style, dos, donts, logos, references, notes.",
    )
    archive_conflicting: bool = Field(default=False, description="Archive existing active VIs in the same scope when saving as active.")


class DeleteBrandViArgs(_McpArgs):
    vi_id: str = Field(min_length=1, description="Brand VI ID to delete.")


_WORKBENCH_SPECS: list[tuple[str, type[BaseModel], bool, str]] = [
    (
        "list_projects",
        ListProjectsArgs,
        True,
        "List local shop project folders under projects/ and the active project ID.",
    ),
    (
        "select_project",
        SelectProjectArgs,
        False,
        "Switch the active local shop project (persisted to .runtime/active-project.json).",
    ),
    (
        "init_project",
        InitProjectArgs,
        False,
        "Initialize a new git-ignored shop project folder under projects/<project_id>/.",
    ),
    (
        "list_tasks",
        ListTasksArgs,
        True,
        "List creative tasks with short TSK-xxx codes, status, brief summaries, and media counts.",
    ),
    (
        "create_task",
        CreateTaskArgs,
        False,
        "Create a new canvas-first creative task in the active shop project and return its TSK-xxx code.",
    ),
    (
        "get_task",
        GetTaskArgs,
        True,
        "Read a task by TSK-xxx code or UUID: shop context, brief cards, media, board annotations, and snapshot image.",
    ),
    (
        "update_task",
        UpdateTaskArgs,
        False,
        "Update a task's title or harness lifecycle status (draft, ready, in_progress, needs_review, done).",
    ),
    (
        "list_runs",
        ListRunsArgs,
        True,
        "List Crispy runs with status, board tabs, media counts, and pending redraw counts.",
    ),
    (
        "select_run",
        SelectRunArgs,
        True,
        "Select the active run (and optional board tab) for subsequent board/media tool calls.",
    ),
    (
        "get_model_preferences",
        GetModelPreferencesArgs,
        True,
        "Read user-pinned preferred AIGC tools, per-modality Auto/Preferred defaults, observed workspace models, and the 3-step fallback ladder.",
    ),
    (
        "get_model_trust_scorecard",
        GetModelTrustScorecardArgs,
        True,
        "Read observed per-shop model trust scorecard (outputs, human approvals, needs-redraw votes, and approval rate).",
    ),
    (
        "register_agent_capabilities",
        RegisterAgentCapabilitiesArgs,
        False,
        "Advertise external AIGC tools/models available in this agent harness so the user can choose them in the Crispy UI.",
    ),
    (
        "list_generation_requests",
        ListGenerationRequestsArgs,
        True,
        "List pending or active image generation / redraw requests across runs or for a specific run.",
    ),
    (
        "claim_generation_request",
        ClaimGenerationRequestArgs,
        False,
        "Claim a pending redraw/generation request before fulfilling it.",
    ),
    (
        "ingest_artifact",
        IngestArtifactArgs,
        False,
        "Save any modality artifact (image, video, audio, 3D, HTML, doc) with opaque provenance recipe & lineage, pin it to the board, and optionally fulfill a Work Order.",
    ),
    (
        "ingest_generated_image",
        IngestGeneratedImageArgs,
        False,
        "Compatibility alias for ingest_artifact specialized for images.",
    ),
    (
        "list_inspirations",
        ListInspirationsArgs,
        True,
        "List and search Crispy's Inspiration Library cards, categories, and tags.",
    ),
    (
        "save_inspiration",
        SaveInspirationArgs,
        False,
        "Save an image/video, reusable prompt, tags, notes, and source credit URL into Crispy's Inspiration Library.",
    ),
    (
        "update_inspiration",
        UpdateInspirationArgs,
        False,
        "Update an existing Inspiration Library item's prompt, media, tags, category, or credits.",
    ),
    (
        "delete_inspiration",
        DeleteInspirationArgs,
        False,
        "Delete a custom Inspiration Library item (or soft-hide a seeded default item).",
    ),
    (
        "resolve_social_urls",
        ResolveSocialUrlsArgs,
        True,
        "Batch-resolve X/Twitter post URLs (fxtwitter with vxtwitter fallback, paced retries, canonical dedup check) without saving.",
    ),
    (
        "batch_save_inspirations",
        BatchSaveInspirationsArgs,
        False,
        "Batch-save up to 50 inspirations in one call with optional source_url auto-resolution, dedup, pooled downloads, and single DB commit.",
    ),
    (
        "export_inspirations",
        ExportInspirationsArgs,
        False,
        "Export the Inspiration Library to a portable folder or .zip bundle (manifest.json + content-addressed media/).",
    ),
    (
        "import_inspirations",
        ImportInspirationsArgs,
        False,
        "Import inspirations from a portable folder or .zip bundle idempotently (dedup by ID / canonical credit_url).",
    ),
    (
        "sync_inspirations_folder",
        SyncInspirationsFolderArgs,
        False,
        "Two-way sync inspirations with a shared folder (import then merge-export) for WAL-safe Windows/macOS sharing.",
    ),
    (
        "list_reusable_assets",
        ListReusableAssetsArgs,
        True,
        "List reusable visual assets and their Dimension Cards + category profiles.",
    ),
    (
        "get_reusable_asset",
        GetReusableAssetArgs,
        True,
        "Get a reusable asset with all Dimension Cards, special modifications, assembly plan, and card images.",
    ),
    (
        "save_reusable_asset",
        SaveReusableAssetArgs,
        False,
        "Create or update a reusable visual asset with category-specific special modifications and metric specs.",
    ),
    (
        "save_dimension_card",
        SaveDimensionCardArgs,
        False,
        "Save or update an orthogonal Dimension Card (identity, geometry, pose, modifier, fused_structure) on a reusable asset.",
    ),
    (
        "render_scale_blueprint",
        RenderScaleBlueprintArgs,
        False,
        "Deterministically render a text-free #FFFFFF 1254x1254 geometric scale blueprint via Pillow, optionally saving to KB and/or pinning to a board.",
    ),
    (
        "list_brand_vis",
        ListBrandVisArgs,
        True,
        "List Brand VI profiles, active primary ID, and any scope/draft conflicts for a shop project.",
    ),
    (
        "get_brand_vi",
        GetBrandViArgs,
        True,
        "Read a Brand VI (or the active primary VI for a project) with palette, typography, rules, and raster images.",
    ),
    (
        "save_brand_vi",
        SaveBrandViArgs,
        False,
        "Create or update a Brand VI profile (supports local_path/data_uri media ingestion in guide.logos/references).",
    ),
    (
        "delete_brand_vi",
        DeleteBrandViArgs,
        False,
        "Delete a Brand VI profile and its stored media.",
    ),
]


def _canvas_schema_with_run(spec_schema: dict[str, Any]) -> dict[str, Any]:
    schema = json.loads(json.dumps(spec_schema))
    props = schema.setdefault("properties", {})
    props.setdefault(
        "run_id",
        {"type": ["string", "null"], "default": None, "description": "Optional run ID override (defaults to selected run)."},
    )
    props.setdefault(
        "board_id",
        {"type": ["string", "null"], "default": None, "description": "Optional board tab ID override."},
    )
    return schema


def tool_definitions() -> list[Tool]:
    tools: list[Tool] = []
    for name, model_cls, read_only, desc_text in _WORKBENCH_SPECS:
        tools.append(
            Tool(
                name=name,
                title=name.replace("_", " ").title(),
                description=desc_text,
                inputSchema=model_cls.model_json_schema(),
                annotations=ToolAnnotations(readOnlyHint=read_only),
            )
        )
    for spec in TOOL_SPECS.values():
        read_only = not spec.write and spec.name != "batch"
        tools.append(
            Tool(
                name=spec.name,
                title=spec.name.replace("_", " ").title(),
                description=spec.description,
                inputSchema=_canvas_schema_with_run(spec.args.model_json_schema()),
                annotations=ToolAnnotations(readOnlyHint=read_only),
            )
        )
    return tools


def _ok_result(payload: dict[str, Any], images: list[str] | None = None, root: Path = Path(".")) -> CallToolResult:
    contents: list[Any] = [
        TextContent(type="text", text=json.dumps(payload, ensure_ascii=False, default=str))
    ]
    if images:
        contents.extend(_image_contents(images, root))
    return CallToolResult(content=contents, structuredContent=payload)


def _resolve_target_run_id(
    db,
    state: dict[str, Any],
    explicit_run_id: str | None,
    *,
    fulfills_request_id: str | None = None,
) -> str | None:
    if explicit_run_id and explicit_run_id.strip():
        resolved = resolve_run_or_task(db, explicit_run_id.strip())
        return resolved.id if resolved is not None else explicit_run_id.strip()
    if fulfills_request_id:
        req = db.get(MediaGenerationRequest, fulfills_request_id)
        if req is not None:
            return req.run_id
    return state.get("run_id")


def _ingest_mcp_media_batch(
    *,
    media_items: list[McpMediaInput],
    has_single_fields: bool,
    download_media: bool,
    root: Path,
) -> tuple[list[dict[str, str]], bool, list[str]]:
    if has_single_fields:
        raise InspirationValidationError(
            "Provide either media_items or top-level media_url/local_path/data_uri, not both"
        )
    ingested_list: list[dict[str, str]] = []
    any_downloaded = False
    warnings: list[str] = []
    for entry in media_items:
        if not (entry.local_path or entry.data_uri or entry.media_url):
            raise InspirationValidationError(
                "Each media_items entry must provide local_path, data_uri, or media_url"
            )
        ingested = ingest_inspiration_media(
            local_path=entry.local_path,
            data_uri=entry.data_uri,
            media_url=entry.media_url,
            media_type=entry.media_type,
            download_media=download_media,
            root=root,
        )
        poster_ingested = (
            ingest_inspiration_media(
                local_path=entry.poster_local_path,
                media_url=entry.poster_url,
                media_type="image",
                download_media=download_media,
                root=root,
            )
            if (entry.poster_local_path or entry.poster_url)
            else {"media_url": "", "download_warning": None}
        )
        if ingested["media_downloaded"]:
            any_downloaded = True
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
    return ingested_list, any_downloaded, warnings


def _local_image_paths_for_mcp(item: dict[str, Any]) -> list[str] | None:
    paths: list[str] = []
    for entry in item.get("media_items") or []:
        if not isinstance(entry, dict) or entry.get("media_type") != "image":
            continue
        media_path = str(entry.get("media_url") or "")
        if (
            media_path
            and not media_path.startswith(("http://", "https://"))
            and (not media_path.startswith("/") or Path(media_path).is_file())
        ):
            paths.append(media_path)
        if len(paths) >= 4:
            break
    return paths or None


def call_tool(
    config: WorkbenchMcpConfig,
    state: dict[str, Any],
    name: str,
    arguments: dict[str, Any],
) -> CallToolResult:
    raw_args = dict(arguments or {})

    if name == "list_projects":
        ListProjectsArgs.model_validate(raw_args)
        projects_root = config.root / "projects"
        runtime_dir = config.root / ".runtime"
        projects = discover_workspace_projects(projects_root=projects_root, runtime_dir=runtime_dir)
        active_id = get_active_workspace_project_id(projects_root=projects_root, runtime_dir=runtime_dir)
        return _ok_result(
            {"ok": True, "active_project_id": active_id, "count": len(projects), "projects": projects},
            root=config.root,
        )

    if name == "select_project":
        parsed = SelectProjectArgs.model_validate(raw_args)
        projects_root = config.root / "projects"
        runtime_dir = config.root / ".runtime"
        try:
            project = set_active_workspace_project(
                parsed.project_id.strip(),
                projects_root=projects_root,
                runtime_dir=runtime_dir,
            )
        except (ValueError, FileNotFoundError) as exc:
            return _error_result(str(exc))
        return _ok_result(
            {
                "ok": True,
                "active_project_id": project["id"],
                "project": project,
                "projects": discover_workspace_projects(projects_root=projects_root, runtime_dir=runtime_dir),
            },
            root=config.root,
        )

    if name == "init_project":
        parsed = InitProjectArgs.model_validate(raw_args)
        projects_root = config.root / "projects"
        runtime_dir = config.root / ".runtime"
        try:
            project = init_workspace_project(
                parsed.project_id.strip(),
                name=parsed.name,
                shop_name=parsed.shop_name,
                url=parsed.url,
                industry_code=parsed.industry_code,
                market=parsed.market,
                locale=parsed.locale,
                description=parsed.description,
                channels=parsed.channels,
                activate=parsed.activate,
                force=parsed.force,
                projects_root=projects_root,
                runtime_dir=runtime_dir,
            )
        except (ValueError, FileExistsError) as exc:
            return _error_result(str(exc))
        active_id = get_active_workspace_project_id(projects_root=projects_root, runtime_dir=runtime_dir)
        return _ok_result(
            {
                "ok": True,
                "active_project_id": active_id,
                "project": project,
                "projects": discover_workspace_projects(projects_root=projects_root, runtime_dir=runtime_dir),
            },
            root=config.root,
        )

    if name == "list_tasks":
        parsed = ListTasksArgs.model_validate(raw_args)
        with SessionLocal() as db:
            stmt = select(PipelineRun).order_by(desc(PipelineRun.updated_at), desc(PipelineRun.created_at))
            if parsed.workspace_project_id.strip():
                stmt = stmt.where(PipelineRun.workspace_project_id == parsed.workspace_project_id.strip())
            rows = list(db.scalars(stmt.limit(parsed.limit * 2 if (parsed.status or parsed.query) else parsed.limit)).all())
            media_map = run_media_summaries(db, [r.id for r in rows], limit=1) if rows else {}
            status_filter = parsed.status.strip().lower()
            needle = parsed.query.strip().lower()
            items: list[dict[str, Any]] = []
            for r in rows:
                summary = serialize_task_summary(db, r, media_summary=media_map.get(r.id, {}))
                if status_filter and normalize_harness_status(summary["raw_status"]) != status_filter:
                    continue
                if needle:
                    haystack = " ".join(
                        [
                            str(summary.get("task_code") or ""),
                            str(summary.get("title") or ""),
                            str(summary.get("product_code") or ""),
                            str(summary.get("brief_summary") or ""),
                            str(summary.get("id") or ""),
                        ]
                    ).lower()
                    if needle not in haystack:
                        continue
                items.append(summary)
                if len(items) >= parsed.limit:
                    break
            return _ok_result(
                {"ok": True, "selected_run_id": state.get("run_id"), "tasks": items},
                root=config.root,
            )

    if name == "create_task":
        parsed = CreateTaskArgs.model_validate(raw_args)
        with SessionLocal() as db:
            try:
                brief_cards = (
                    [c.model_dump() for c in parsed.brief_cards]
                    if parsed.brief_cards is not None
                    else None
                )
                run, board = create_harness_task(
                    db,
                    title=parsed.title,
                    template_key=parsed.template_key,
                    workspace_project_id=parsed.workspace_project_id,
                    goal=parsed.goal,
                    brief_cards=brief_cards,
                    initial_status=parsed.status,
                    actor=f"agent:{config.actor}",
                    inspiration_ids=parsed.inspiration_ids,
                    root=config.root,
                )
                db.commit()
                db.refresh(run)
                bundle = build_task_handoff_bundle(db, run, board_id=board.id, root=config.root)
            except (LookupError, ValueError) as exc:
                db.rollback()
                return _error_result(str(exc))
            state["run_id"] = run.id
            state["board_id"] = board.id
            return _ok_result({"ok": True, **bundle}, root=config.root)

    if name == "get_task":
        parsed = GetTaskArgs.model_validate(raw_args)
        with SessionLocal() as db:
            target_ref = (parsed.task_ref or "").strip() or state.get("run_id")
            if not target_ref:
                return _error_result("task_ref is required (pass a TSK-xxx code or call select_run/create_task first)")
            run = resolve_run_or_task(db, str(target_ref))
            if run is None:
                return _error_result(f"task '{target_ref}' not found")
            board_id = (parsed.board_id or "").strip() or None
            if board_id and get_board(db, run.id, board_id) is None:
                return _error_result(f"board '{board_id}' does not belong to task '{run.task_code or run.id}'")
            bundle = build_task_handoff_bundle(db, run, board_id=board_id, root=config.root)
            resolved_board_id = bundle["board"].get("id")
            if resolved_board_id:
                record_board_read(
                    db,
                    run,
                    board_id=resolved_board_id,
                    actor=config.actor,
                    revision=int(bundle["board"].get("revision") or 0),
                    payload=board_read_payload_from_bundle(
                        bundle["board"],
                        source="workbench.get_task",
                        summary=f"Read {run.task_code or run.id} brief & board",
                    ),
                )
                db.commit()
            state["run_id"] = run.id
            if resolved_board_id:
                state["board_id"] = resolved_board_id
            snapshot_uri = str(bundle["board"].get("snapshot_uri") or "").strip()
            images = [snapshot_uri] if (parsed.include_snapshot and snapshot_uri) else None
            return _ok_result({"ok": True, **bundle}, images=images, root=config.root)

    if name == "update_task":
        parsed = UpdateTaskArgs.model_validate(raw_args)
        with SessionLocal() as db:
            target_ref = (parsed.task_ref or "").strip() or state.get("run_id")
            if not target_ref:
                return _error_result("task_ref is required (pass a TSK-xxx code or call select_run/create_task first)")
            run = resolve_run_or_task(db, str(target_ref))
            if run is None:
                return _error_result(f"task '{target_ref}' not found")
            try:
                update_harness_task(db, run, title=parsed.title, status=parsed.status)
                db.commit()
                db.refresh(run)
                bundle = build_task_handoff_bundle(db, run, root=config.root)
            except ValueError as exc:
                db.rollback()
                return _error_result(str(exc))
            state["run_id"] = run.id
            return _ok_result({"ok": True, **bundle}, root=config.root)

    if name == "list_runs":
        parsed = ListRunsArgs.model_validate(raw_args)
        with SessionLocal() as db:
            stmt = select(PipelineRun).order_by(desc(PipelineRun.updated_at)).limit(parsed.limit)
            if parsed.status.strip():
                stmt = stmt.where(PipelineRun.status == parsed.status.strip())
            runs = list(db.scalars(stmt).all())
            needle = parsed.query.strip().lower()
            if needle:
                runs = [
                    r
                    for r in runs
                    if needle in (r.task_code or "").lower()
                    or needle in (r.title or "").lower()
                    or needle in (r.product_code or "").lower()
                    or needle in r.id.lower()
                ]
            run_ids = [r.id for r in runs]
            media_map = run_media_summaries(db, run_ids, limit=1) if run_ids else {}
            pending_counts: dict[str, int] = {}
            if run_ids:
                rows = db.execute(
                    select(MediaGenerationRequest.run_id, func.count(MediaGenerationRequest.id))
                    .where(
                        MediaGenerationRequest.run_id.in_(run_ids),
                        MediaGenerationRequest.status.in_(["pending", "claimed"]),
                    )
                    .group_by(MediaGenerationRequest.run_id)
                ).all()
                pending_counts = {str(r_id): int(cnt) for r_id, cnt in rows}
            items = []
            for r in runs:
                board = latest_board(db, r.id)
                items.append(
                    {
                        "id": r.id,
                        "task_code": r.task_code,
                        "title": r.title or r.product_code,
                        "task_mode": r.task_mode or "pipeline",
                        "workspace_project_id": r.workspace_project_id,
                        "product_code": r.product_code,
                        "status": r.status,
                        "pipeline_mode": r.pipeline_mode,
                        "latest_board_id": board.id if board else None,
                        "latest_board_title": board.title if board else None,
                        "media_count": (media_map.get(r.id) or {}).get("media_count", 0),
                        "pending_redraw_count": pending_counts.get(r.id, 0),
                        "updated_at": r.updated_at.isoformat() if r.updated_at else None,
                    }
                )
            return _ok_result(
                {"ok": True, "selected_run_id": state.get("run_id"), "runs": items},
                root=config.root,
            )

    if name == "select_run":
        parsed = SelectRunArgs.model_validate(raw_args)
        with SessionLocal() as db:
            run = resolve_run_or_task(db, parsed.run_id.strip())
            if run is None:
                return _error_result(f"run '{parsed.run_id}' not found")
            board_id = (parsed.board_id or "").strip() or None
            if board_id:
                board = get_board(db, run.id, board_id)
                if board is None:
                    return _error_result(f"board '{board_id}' does not belong to run '{run.id}'")
            else:
                board = latest_board(db, run.id)
            state["run_id"] = run.id
            state["board_id"] = board_id
            boards = run_boards(db, run.id)
            pending = list_generation_requests(db, run_id=run.id, status="pending", limit=50)
            return _ok_result(
                {
                    "ok": True,
                    "run": {
                        "id": run.id,
                        "task_code": run.task_code,
                        "title": run.title or run.product_code,
                        "task_mode": run.task_mode or "pipeline",
                        "workspace_project_id": run.workspace_project_id,
                        "product_code": run.product_code,
                        "status": run.status,
                        "pipeline_mode": run.pipeline_mode,
                    },
                    "active_board_id": board.id if board else None,
                    "boards": [{"id": b.id, "title": b.title, "revision": b.revision} for b in boards],
                    "pending_requests": [serialize_generation_request(item) for item in pending],
                },
                root=config.root,
            )

    if name == "get_model_preferences":
        parsed = GetModelPreferencesArgs.model_validate(raw_args)
        with SessionLocal() as db:
            overview = get_aigc_preferences_overview(
                db,
                workspace_project_id=parsed.workspace_project_id,
                modality=parsed.modality,
            )
            return _ok_result({"ok": True, **overview}, root=config.root)

    if name == "get_model_trust_scorecard":
        parsed = GetModelTrustScorecardArgs.model_validate(raw_args)
        with SessionLocal() as db:
            rows = get_model_trust_scorecard(
                db,
                workspace_project_id=parsed.workspace_project_id,
                modality=parsed.modality,
            )
            return _ok_result({"ok": True, "rows": rows}, root=config.root)

    if name == "register_agent_capabilities":
        parsed = RegisterAgentCapabilitiesArgs.model_validate(raw_args)
        with SessionLocal() as db:
            saved = register_agent_capabilities(
                db,
                actor=config.actor,
                capabilities=[c.model_dump() for c in parsed.capabilities],
                workspace_project_id=parsed.workspace_project_id,
            )
            db.commit()
            return _ok_result({"ok": True, "registered": saved}, root=config.root)

    if name == "list_generation_requests":
        parsed = ListGenerationRequestsArgs.model_validate(raw_args)
        with SessionLocal() as db:
            filter_run_id: str | None = None
            if parsed.run_id and parsed.run_id.strip():
                resolved_run = resolve_run_or_task(db, parsed.run_id.strip())
                filter_run_id = resolved_run.id if resolved_run is not None else parsed.run_id.strip()
            rows = list_generation_requests(
                db,
                run_id=filter_run_id,
                status=parsed.status or None,
                actor=config.actor if parsed.for_me_only else None,
                include_unassigned=True,
                limit=parsed.limit,
            )
            return _ok_result(
                {
                    "ok": True,
                    "actor": config.actor,
                    "requests": [serialize_generation_request(row) for row in rows],
                },
                root=config.root,
            )

    if name == "claim_generation_request":
        parsed = ClaimGenerationRequestArgs.model_validate(raw_args)
        with SessionLocal() as db:
            try:
                row = claim_generation_request(db, parsed.request_id, actor=config.actor, force=parsed.force)
                db.commit()
                db.refresh(row)
                return _ok_result({"ok": True, "request": serialize_generation_request(row)}, root=config.root)
            except (LookupError, ValueError) as exc:
                db.rollback()
                return _error_result(str(exc))

    if name == "ingest_artifact":
        parsed = IngestArtifactArgs.model_validate(raw_args)
        with SessionLocal() as db:
            target_run_id = _resolve_target_run_id(
                db,
                state,
                parsed.run_id,
                fulfills_request_id=parsed.fulfills_request_id,
            )
            if not target_run_id:
                return _error_result("run_id is required (pass run_id or call select_run first)")
            target_board_id = parsed.board_id or (
                state.get("board_id") if target_run_id == state.get("run_id") else None
            )
            try:
                result = ingest_run_artifact(
                    db,
                    target_run_id,
                    local_path=parsed.local_path,
                    data_uri=parsed.data_uri,
                    source_url=parsed.source_url,
                    mime_type=parsed.mime_type,
                    modality=parsed.modality,
                    filename_hint=parsed.filename_hint,
                    prompt=parsed.prompt,
                    engine=parsed.engine,
                    model_label=parsed.model_label,
                    recipe=parsed.recipe,
                    derived_from=parsed.derived_from,
                    generation_tier=parsed.generation_tier,
                    generator_actor=config.actor,
                    model_name=parsed.model_label,
                    provider_name=parsed.engine,
                    reference_uris=parsed.reference_uris,
                    source_asset_uri=parsed.source_asset_uri,
                    dimension_card_refs=parsed.dimension_card_refs,
                    caption=parsed.caption,
                    role=parsed.role,
                    pin_to_board=parsed.pin_to_board,
                    board_id=target_board_id,
                    link_from=parsed.link_from,
                    fulfills_request_id=parsed.fulfills_request_id,
                    root=config.root,
                )
                db.commit()
                state["run_id"] = target_run_id
                if result.get("board_id"):
                    state["board_id"] = result["board_id"]
                imgs = [result["uri"]] if str(result.get("mime_type") or "").startswith("image/") else None
                return _ok_result({"ok": True, **result}, images=imgs, root=config.root)
            except (LookupError, ValueError, BoardError, BoardToolError, BoardConflict) as exc:
                db.rollback()
                return _error_result(str(exc))

    if name == "ingest_generated_image":
        parsed = IngestGeneratedImageArgs.model_validate(raw_args)
        with SessionLocal() as db:
            target_run_id = _resolve_target_run_id(
                db,
                state,
                parsed.run_id,
                fulfills_request_id=parsed.fulfills_request_id,
            )
            if not target_run_id:
                return _error_result("run_id is required (pass run_id or call select_run first)")
            target_board_id = parsed.board_id or (
                state.get("board_id") if target_run_id == state.get("run_id") else None
            )
            try:
                result = ingest_run_image(
                    db,
                    target_run_id,
                    local_path=parsed.local_path,
                    data_uri=parsed.data_uri,
                    image_url=parsed.image_url,
                    prompt=parsed.prompt,
                    generation_tier=parsed.generation_tier,
                    generator_actor=config.actor,
                    provider_name=parsed.provider_name,
                    model_name=parsed.model_name,
                    reference_uris=parsed.reference_uris,
                    source_asset_uri=parsed.source_asset_uri,
                    dimension_card_refs=parsed.dimension_card_refs,
                    caption=parsed.caption,
                    role=parsed.role,
                    pin_to_board=parsed.pin_to_board,
                    board_id=target_board_id,
                    link_from=parsed.link_from,
                    fulfills_request_id=parsed.fulfills_request_id,
                    root=config.root,
                )
                db.commit()
                state["run_id"] = target_run_id
                if result.get("board_id"):
                    state["board_id"] = result["board_id"]
                return _ok_result({"ok": True, **result}, images=[result["uri"]], root=config.root)
            except (LookupError, ValueError, BoardError, BoardToolError, BoardConflict) as exc:
                db.rollback()
                return _error_result(str(exc))

    if name == "list_inspirations":
        parsed = ListInspirationsArgs.model_validate(raw_args)
        with SessionLocal() as db:
            result = list_inspirations(
                db,
                category=parsed.category or None,
                media_type=parsed.media_type or None,
                q=parsed.query or None,
                tags=parsed.tags or None,
                limit=parsed.limit,
            )
            return _ok_result({"ok": True, **result}, root=config.root)

    if name == "save_inspiration":
        parsed = SaveInspirationArgs.model_validate(raw_args)
        has_single = any(
            v is not None
            for v in (
                parsed.local_path,
                parsed.data_uri,
                parsed.media_url,
                parsed.poster_local_path,
                parsed.poster_url,
            )
        )
        try:
            if parsed.media_items is not None:
                media_items_payload, media_downloaded, warnings = _ingest_mcp_media_batch(
                    media_items=parsed.media_items,
                    has_single_fields=has_single,
                    download_media=parsed.download_media,
                    root=config.root,
                )
                primary_type = (
                    media_items_payload[0]["media_type"]
                    if media_items_payload
                    else (parsed.media_type or "image")
                )
                primary_url = media_items_payload[0]["media_url"] if media_items_payload else ""
                primary_poster = media_items_payload[0]["poster_url"] if media_items_payload else ""
            else:
                ingested = ingest_inspiration_media(
                    local_path=parsed.local_path,
                    data_uri=parsed.data_uri,
                    media_url=parsed.media_url,
                    media_type=parsed.media_type,
                    download_media=parsed.download_media,
                    root=config.root,
                )
                poster_ingested = (
                    ingest_inspiration_media(
                        local_path=parsed.poster_local_path,
                        media_url=parsed.poster_url,
                        media_type="image",
                        download_media=parsed.download_media,
                        root=config.root,
                    )
                    if (parsed.poster_local_path or parsed.poster_url)
                    else {"media_url": "", "download_warning": None}
                )
                primary_type = ingested["media_type"]
                primary_url = ingested["media_url"]
                primary_poster = poster_ingested["media_url"]
                media_items_payload = (
                    [
                        {
                            "media_type": primary_type,
                            "media_url": primary_url,
                            "poster_url": primary_poster,
                        }
                    ]
                    if primary_url
                    else []
                )
                media_downloaded = bool(ingested["media_downloaded"])
                warnings = [
                    str(w)
                    for w in (ingested.get("download_warning"), poster_ingested.get("download_warning"))
                    if w
                ]
        except InspirationValidationError as exc:
            return _error_result(str(exc))

        with SessionLocal() as db:
            try:
                row = create_inspiration(
                    db,
                    {
                        "title": parsed.title,
                        "prompt": parsed.prompt,
                        "media_type": primary_type,
                        "media_url": primary_url,
                        "poster_url": primary_poster,
                        "media_items": media_items_payload,
                        "category": parsed.category,
                        "tags": parsed.tags,
                        "credit_name": parsed.credit_name,
                        "model": parsed.model,
                        "credit_url": parsed.credit_url,
                        "notes": parsed.notes,
                    },
                )
            except (InspirationValidationError, ValueError) as exc:
                db.rollback()
                return _error_result(str(exc))
            item = serialize_inspiration(row)
            return _ok_result(
                {
                    "ok": True,
                    "item": item,
                    "media_downloaded": media_downloaded,
                    "download_warning": "; ".join(warnings) if warnings else None,
                },
                images=_local_image_paths_for_mcp(item),
                root=config.root,
            )

    if name == "update_inspiration":
        parsed = UpdateInspirationArgs.model_validate(raw_args)
        updates: dict[str, Any] = {}
        for field in ("title", "prompt", "category", "tags", "credit_name", "model", "credit_url", "notes"):
            val = getattr(parsed, field)
            if val is not None:
                updates[field] = val

        has_single = any(
            v is not None
            for v in (
                parsed.local_path,
                parsed.data_uri,
                parsed.media_url,
                parsed.poster_local_path,
                parsed.poster_url,
            )
        )
        media_downloaded = False
        warnings: list[str] = []
        try:
            if parsed.media_items is not None:
                media_items_payload, media_downloaded, warnings = _ingest_mcp_media_batch(
                    media_items=parsed.media_items,
                    has_single_fields=has_single,
                    download_media=parsed.download_media,
                    root=config.root,
                )
                updates["media_items"] = media_items_payload
                if parsed.media_type is not None and not media_items_payload:
                    updates["media_type"] = parsed.media_type
            else:
                if parsed.local_path is not None or parsed.data_uri is not None or parsed.media_url is not None:
                    ingested = ingest_inspiration_media(
                        local_path=parsed.local_path,
                        data_uri=parsed.data_uri,
                        media_url=parsed.media_url,
                        media_type=parsed.media_type,
                        download_media=parsed.download_media,
                        root=config.root,
                    )
                    updates["media_url"] = ingested["media_url"]
                    updates["media_type"] = ingested["media_type"]
                    media_downloaded = bool(ingested["media_downloaded"])
                    if ingested.get("download_warning"):
                        warnings.append(str(ingested["download_warning"]))
                elif parsed.media_type is not None:
                    updates["media_type"] = parsed.media_type

                if parsed.poster_local_path is not None or parsed.poster_url is not None:
                    poster_ingested = ingest_inspiration_media(
                        local_path=parsed.poster_local_path,
                        media_url=parsed.poster_url,
                        media_type="image",
                        download_media=parsed.download_media,
                        root=config.root,
                    )
                    updates["poster_url"] = poster_ingested["media_url"]
                    if poster_ingested.get("download_warning"):
                        warnings.append(str(poster_ingested["download_warning"]))
        except InspirationValidationError as exc:
            return _error_result(str(exc))

        with SessionLocal() as db:
            try:
                row = update_inspiration(db, parsed.item_id.strip(), updates)
            except (InspirationValidationError, ValueError) as exc:
                db.rollback()
                return _error_result(str(exc))
            if row is None:
                return _error_result(f"inspiration item '{parsed.item_id}' not found")
            return _ok_result(
                {
                    "ok": True,
                    "item": serialize_inspiration(row),
                    "media_downloaded": media_downloaded,
                    "download_warning": "; ".join(warnings) if warnings else None,
                },
                root=config.root,
            )

    if name == "delete_inspiration":
        parsed = DeleteInspirationArgs.model_validate(raw_args)
        with SessionLocal() as db:
            result = delete_inspiration(db, parsed.item_id.strip())
            if result is None:
                return _error_result(f"inspiration item '{parsed.item_id}' not found")
            return _ok_result({"ok": True, **result}, root=config.root)

    if name == "resolve_social_urls":
        parsed = ResolveSocialUrlsArgs.model_validate(raw_args)
        with SessionLocal() as db:
            try:
                result = resolve_social_urls(
                    db,
                    parsed.urls,
                    concurrency=parsed.concurrency,
                    request_delay_ms=parsed.request_delay_ms,
                )
            except (InspirationValidationError, ValueError) as exc:
                return _error_result(str(exc))
            return _ok_result({"ok": True, **result}, root=config.root)

    if name == "batch_save_inspirations":
        parsed = BatchSaveInspirationsArgs.model_validate(raw_args)
        with SessionLocal() as db:
            try:
                result = batch_create_inspirations(
                    db,
                    [item.model_dump() for item in parsed.items],
                    download_media=parsed.download_media,
                    skip_duplicates=parsed.skip_duplicates,
                    continue_on_error=parsed.continue_on_error,
                    concurrency=parsed.concurrency,
                    request_delay_ms=parsed.request_delay_ms,
                    root=config.root,
                )
            except (InspirationValidationError, ValueError) as exc:
                db.rollback()
                return _error_result(str(exc))
            images: list[str] | None = None
            if parsed.include_images:
                collected: list[str] = []
                for created_item in result.get("created") or []:
                    for path in _local_image_paths_for_mcp(created_item) or []:
                        collected.append(path)
                        if len(collected) >= 4:
                            break
                    if len(collected) >= 4:
                        break
                images = collected or None
            return _ok_result({"ok": True, **result}, images=images, root=config.root)

    if name == "export_inspirations":
        parsed = ExportInspirationsArgs.model_validate(raw_args)
        target_path = Path(parsed.target_path)
        with SessionLocal() as db:
            try:
                if target_path.suffix.lower() == ".zip":
                    _, result = export_inspirations_zip(
                        db,
                        output_path=target_path,
                        category=parsed.category or None,
                        tags=parsed.tags or None,
                        include_hidden=parsed.include_hidden,
                        root=config.root,
                    )
                else:
                    result = export_inspirations_bundle(
                        db,
                        target_path,
                        category=parsed.category or None,
                        tags=parsed.tags or None,
                        include_hidden=parsed.include_hidden,
                        merge_existing=parsed.merge_existing,
                        root=config.root,
                    )
            except (InspirationValidationError, OSError, ValueError) as exc:
                return _error_result(str(exc))
            return _ok_result({"ok": True, **result}, root=config.root)

    if name == "import_inspirations":
        parsed = ImportInspirationsArgs.model_validate(raw_args)
        source_path = Path(parsed.source_path)
        with SessionLocal() as db:
            try:
                if source_path.suffix.lower() == ".zip":
                    result = import_inspirations_zip(
                        db,
                        source_path,
                        conflict_strategy=parsed.conflict_strategy,
                        root=config.root,
                    )
                else:
                    result = import_inspirations_bundle(
                        db,
                        source_path,
                        conflict_strategy=parsed.conflict_strategy,
                        root=config.root,
                    )
            except (InspirationValidationError, OSError, ValueError) as exc:
                db.rollback()
                return _error_result(str(exc))
            return _ok_result({"ok": True, **result}, root=config.root)

    if name == "sync_inspirations_folder":
        parsed = SyncInspirationsFolderArgs.model_validate(raw_args)
        with SessionLocal() as db:
            try:
                result = sync_inspirations_folder(
                    db,
                    Path(parsed.folder_path),
                    conflict_strategy=parsed.conflict_strategy,
                    root=config.root,
                )
            except (InspirationValidationError, OSError, ValueError) as exc:
                db.rollback()
                return _error_result(str(exc))
            return _ok_result({"ok": True, **result}, root=config.root)

    if name == "list_reusable_assets":
        parsed = ListReusableAssetsArgs.model_validate(raw_args)
        with SessionLocal() as db:
            proj = parsed.workspace_project_id.strip() or None
            rows = list_reusable_assets(
                db,
                workspace_project_id=proj,
                include_shared=parsed.include_shared,
                category=parsed.category.strip() or None,
                query=parsed.query.strip() or None,
            )
            return _ok_result(
                {
                    "ok": True,
                    "assets": [serialize_reusable_asset(r) for r in rows],
                    "categories": list_category_profiles(),
                },
                root=config.root,
            )

    if name == "get_reusable_asset":
        parsed = GetReusableAssetArgs.model_validate(raw_args)
        with SessionLocal() as db:
            row = get_reusable_asset(db, parsed.asset_id.strip())
            if row is None:
                return _error_result(f"reusable asset '{parsed.asset_id}' not found")
            serialized = serialize_reusable_asset(row)
            imgs = (
                [c["uri"] for c in serialized["cards"] if c.get("uri")]
                if parsed.include_images
                else []
            )
            return _ok_result({"ok": True, "asset": serialized}, images=imgs, root=config.root)

    if name == "save_reusable_asset":
        parsed = SaveReusableAssetArgs.model_validate(raw_args)
        with SessionLocal() as db:
            try:
                if parsed.asset_id and parsed.asset_id.strip():
                    row = update_reusable_asset(
                        db,
                        parsed.asset_id.strip(),
                        {
                            "workspace_project_id": parsed.workspace_project_id,
                            "name": parsed.name,
                            "category": parsed.category,
                            "description": parsed.description,
                            "metric_spec": parsed.metric_spec,
                            "special_modifications": parsed.special_modifications,
                            "tags": parsed.tags,
                        },
                    )
                    if row is None:
                        return _error_result(f"reusable asset '{parsed.asset_id}' not found")
                else:
                    row = create_reusable_asset(
                        db,
                        {
                            "workspace_project_id": parsed.workspace_project_id,
                            "name": parsed.name,
                            "category": parsed.category,
                            "description": parsed.description,
                            "metric_spec": parsed.metric_spec,
                            "special_modifications": parsed.special_modifications,
                            "tags": parsed.tags,
                        },
                    )
                db.commit()
                db.refresh(row)
                return _ok_result({"ok": True, "asset": serialize_reusable_asset(row)}, root=config.root)
            except ValueError as exc:
                db.rollback()
                return _error_result(str(exc))

    if name == "save_dimension_card":
        parsed = SaveDimensionCardArgs.model_validate(raw_args)
        with SessionLocal() as db:
            try:
                card = upsert_dimension_card(
                    db,
                    parsed.asset_id.strip(),
                    {
                        "card_id": parsed.card_id,
                        "axis": parsed.axis,
                        "label": parsed.label,
                        "status": parsed.status,
                        "uri": parsed.uri,
                        "local_path": parsed.local_path,
                        "data_uri": parsed.data_uri,
                        "source_uri": parsed.source_uri,
                        "prompt_used": parsed.prompt_used,
                        "metric_spec": parsed.metric_spec,
                        "allow_duplicate": parsed.allow_duplicate,
                    },
                    root=config.root,
                )
                db.commit()
                asset = get_reusable_asset(db, parsed.asset_id.strip())
                return _ok_result(
                    {
                        "ok": True,
                        "card": serialize_dimension_card(card),
                        "asset": serialize_reusable_asset(asset) if asset else None,
                    },
                    images=[card.uri] if card.uri else None,
                    root=config.root,
                )
            except (LookupError, ValueError) as exc:
                db.rollback()
                return _error_result(str(exc))

    if name == "render_scale_blueprint":
        parsed = RenderScaleBlueprintArgs.model_validate(raw_args)
        with SessionLocal() as db:
            try:
                card_payload = None
                if parsed.asset_id and parsed.asset_id.strip():
                    card, rendered = generate_blueprint_card(
                        db,
                        parsed.asset_id.strip(),
                        metric_spec=parsed.metric_spec or None,
                        label=parsed.label,
                    )
                    card_payload = serialize_dimension_card(card)
                else:
                    out_dir = get_settings().assets_dir / "dimension_cards" / "scratch"
                    rendered = render_scale_blueprint(
                        parsed.category,
                        parsed.metric_spec or None,
                        output_dir=out_dir,
                        filename_hint=parsed.filename_hint,
                    )

                pinned_info = None
                if parsed.pin_to_board:
                    target_run_id = _resolve_target_run_id(db, state, parsed.run_id)
                    if target_run_id:
                        run = resolve_run_or_task(db, target_run_id)
                        if run is not None:
                            session = BoardToolSession(
                                db,
                                run,
                                board_id=parsed.board_id,
                                actor=config.actor,
                                stage_task_id=f"bp-{uuid.uuid4().hex[:8]}",
                            )
                            res = session.execute(
                                "place_assets",
                                {
                                    "items": [
                                        {
                                            "uri": rendered["uri"],
                                            "role": "reference",
                                            "caption": parsed.label or f"{rendered['category']} blueprint",
                                        }
                                    ],
                                    "layout": "row",
                                },
                            )
                            if res.ok:
                                board = session.commit(summary="Pin scale blueprint")
                                pinned_info = {
                                    "run_id": run.id,
                                    "board_id": board.id if board else session.board_id,
                                    "revision": int(board.revision) if board else 0,
                                    "placed": res.data.get("nodes", []),
                                }
                db.commit()
                return _ok_result(
                    {
                        "ok": True,
                        "rendered": rendered,
                        "card": card_payload,
                        "pinned": pinned_info,
                    },
                    images=[rendered["uri"]],
                    root=config.root,
                )
            except (LookupError, ValueError, BoardError, BoardToolError, BoardConflict) as exc:
                db.rollback()
                return _error_result(str(exc))

    if name == "list_brand_vis":
        parsed = ListBrandVisArgs.model_validate(raw_args)
        with SessionLocal() as db:
            try:
                proj = parsed.workspace_project_id.strip() or None
                all_rows = list_brand_vis(db, workspace_project_id=proj, include_shared=parsed.include_shared)
                rows = list_brand_vis(
                    db,
                    workspace_project_id=proj,
                    include_shared=parsed.include_shared,
                    status=parsed.status.strip() or None,
                    scope=parsed.scope.strip() or None,
                    query=parsed.query.strip() or None,
                )
            except ValueError as exc:
                return _error_result(str(exc))
            conflicts = detect_brand_vi_conflicts(all_rows)
            active_primary = next(
                (r.id for r in all_rows if r.status == "active" and r.scope == "primary" and (not proj or r.workspace_project_id == proj)),
                None,
            ) or next((r.id for r in all_rows if r.status == "active" and r.scope == "primary"), None)
            return _ok_result(
                {
                    "ok": True,
                    "items": [serialize_brand_vi(r) for r in rows],
                    "active_primary_id": active_primary,
                    "conflicts": conflicts,
                },
                root=config.root,
            )

    if name == "get_brand_vi":
        parsed = GetBrandViArgs.model_validate(raw_args)
        with SessionLocal() as db:
            if parsed.vi_id and parsed.vi_id.strip():
                row = get_brand_vi(db, parsed.vi_id.strip())
                if row is None:
                    return _error_result(f"brand vi '{parsed.vi_id}' not found")
            else:
                proj = parsed.workspace_project_id.strip() or get_active_workspace_project_id(
                    projects_root=config.root / "projects",
                    runtime_dir=config.root / ".runtime",
                )
                row = get_active_brand_vi(db, workspace_project_id=proj)
                if row is None:
                    return _error_result("no active Brand VI found for this project")
            serialized = serialize_brand_vi(row)
            peers = list_brand_vis(db, workspace_project_id=row.workspace_project_id, include_shared=False)
            conflicts = [c for c in detect_brand_vi_conflicts(peers) if row.id in c["vi_ids"]]
            imgs: list[str] = []
            if parsed.include_images:
                raster_exts = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
                for entry in serialized["guide"]["logos"]:
                    uri = str(entry.get("uri") or "")
                    if uri and Path(uri.split("?", 1)[0]).suffix.lower() in raster_exts:
                        imgs.append(uri)
                for entry in serialized["guide"]["references"]:
                    uri = str(entry.get("uri") or "")
                    if entry.get("kind") == "on_brand" and uri and Path(uri.split("?", 1)[0]).suffix.lower() in raster_exts:
                        imgs.append(uri)
                imgs = imgs[:4]
            return _ok_result({"ok": True, "item": serialized, "conflicts": conflicts}, images=imgs, root=config.root)

    if name == "save_brand_vi":
        parsed = SaveBrandViArgs.model_validate(raw_args)
        with SessionLocal() as db:
            try:
                if parsed.vi_id and parsed.vi_id.strip():
                    updates: dict[str, Any] = {}
                    for field in (
                        "workspace_project_id",
                        "name",
                        "status",
                        "scope",
                        "scope_label",
                        "source_mode",
                        "source_task_code",
                        "summary",
                        "guide",
                    ):
                        val = getattr(parsed, field)
                        if val is not None:
                            updates[field] = val
                    row = update_brand_vi(
                        db,
                        parsed.vi_id.strip(),
                        updates,
                        root=config.root,
                        archive_conflicting=parsed.archive_conflicting,
                    )
                    if row is None:
                        return _error_result(f"brand vi '{parsed.vi_id}' not found")
                else:
                    if not (parsed.name or "").strip():
                        return _error_result("name is required when creating a new Brand VI")
                    proj_id = parsed.workspace_project_id
                    if proj_id is None:
                        proj_id = get_active_workspace_project_id(
                            projects_root=config.root / "projects",
                            runtime_dir=config.root / ".runtime",
                        )
                    row = create_brand_vi(
                        db,
                        {
                            "workspace_project_id": proj_id,
                            "name": parsed.name,
                            "status": parsed.status or "draft",
                            "scope": parsed.scope or "primary",
                            "scope_label": parsed.scope_label or "",
                            "source_mode": parsed.source_mode or "manual",
                            "source_task_code": parsed.source_task_code,
                            "summary": parsed.summary or "",
                            "guide": parsed.guide or {},
                        },
                        root=config.root,
                        archive_conflicting=parsed.archive_conflicting,
                    )
                db.commit()
                db.refresh(row)
                peers = list_brand_vis(db, workspace_project_id=row.workspace_project_id, include_shared=False)
                conflicts = [c for c in detect_brand_vi_conflicts(peers) if row.id in c["vi_ids"]]
                return _ok_result(
                    {"ok": True, "item": serialize_brand_vi(row), "conflicts": conflicts},
                    root=config.root,
                )
            except ValueError as exc:
                db.rollback()
                return _error_result(str(exc))

    if name == "delete_brand_vi":
        parsed = DeleteBrandViArgs.model_validate(raw_args)
        with SessionLocal() as db:
            deleted = delete_brand_vi(db, parsed.vi_id.strip())
            if not deleted:
                return _error_result(f"brand vi '{parsed.vi_id}' not found")
            db.commit()
            return _ok_result({"ok": True, "deleted": parsed.vi_id.strip()}, root=config.root)

    if name in TOOL_SPECS:
        explicit_run_id = raw_args.pop("run_id", None)
        explicit_board_id = raw_args.pop("board_id", None)
        with SessionLocal() as db:
            target_run_id = _resolve_target_run_id(db, state, explicit_run_id)
            if not target_run_id:
                return _error_result("run_id is required (pass run_id, task code, or call get_task/select_run first)")
            run = resolve_run_or_task(db, target_run_id)
            if run is None:
                return _error_result(f"run '{target_run_id}' not found")
            target_board_id = explicit_board_id or (
                state.get("board_id") if target_run_id == state.get("run_id") else None
            )
            stage_task_id = f"{config.stage_task_id[:24]}-{uuid.uuid4().hex[:8]}"
            try:
                session = BoardToolSession(
                    db,
                    run,
                    board_id=target_board_id,
                    actor=config.actor,
                    stage_task_id=stage_task_id,
                )
                result = session.execute(name, raw_args)
                if not result.ok:
                    db.rollback()
                    return _error_result(result.error)
                board = session.commit(summary=f"workbench {name}")
                db.commit()
            except BoardConflict as exc:
                db.rollback()
                return _error_result(f"board revision conflict: {exc}")
            except IntegrityError:
                db.rollback()
                return _error_result("another writer saved this board at the same time; retry")
            except (BoardToolError, BoardError) as exc:
                db.rollback()
                return _error_result(str(exc))
            except Exception as exc:  # pragma: no cover
                db.rollback()
                logger.exception("workbench canvas tool %s failed", name)
                return _error_result(f"{name} failed: {exc}")

            state["run_id"] = run.id
            created_tab = name == "create_board"
            if name == "batch":
                created_tab = any(
                    entry.get("tool") == "create_board"
                    and isinstance(entry.get("result"), dict)
                    and entry["result"].get("ok")
                    for entry in result.data.get("results", [])
                )
            if created_tab and session.board_id:
                state["board_id"] = session.board_id

            board_id = board.id if board is not None else session.board_id
            revision = int(board.revision) if board is not None else 0
            title = (board.title if board is not None else session.title) or ""
            payload = {
                "ok": True,
                "run_id": run.id,
                "result": result.as_dict(),
                "images": list(result.images),
                "revision": revision,
                "board_id": board_id,
                "board_title": title,
                "actor": session.actor,
            }
            return _ok_result(payload, images=list(result.images), root=config.root)

    return _error_result(f"unknown tool '{name}'")


def build_server(config: WorkbenchMcpConfig) -> Server:
    server: Server = Server(
        SERVER_NAME,
        version=SERVER_VERSION,
        instructions=SERVER_INSTRUCTIONS,
    )
    state: dict[str, Any] = {
        "run_id": config.run_id,
        "board_id": config.board_id,
    }

    @server.list_tools()
    async def _list_tools() -> list[Tool]:
        return tool_definitions()

    @server.call_tool()
    async def _call_tool(name: str, arguments: dict[str, Any]) -> CallToolResult:
        return call_tool(config, state, name, arguments)

    return server


async def serve(config: WorkbenchMcpConfig) -> None:
    server = build_server(config)
    async with stdio_server() as (read, write):
        await server.run(read, write, server.create_initialization_options())


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(
        level=os.environ.get("CRISPY_WORKBENCH_LOG_LEVEL", "WARNING").upper(),
        stream=sys.stderr,
    )
    config = parse_args(argv)
    prepare(config)
    try:
        asyncio.run(serve(config))
    except KeyboardInterrupt:  # pragma: no cover
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
