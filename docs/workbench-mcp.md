# Crispy Workbench MCP (`app.mcp.workbench`)

Workspace-wide stdio MCP server for collaborating across all Crispy runs, instruction boards, and 3-tier image generation workflows.

> For single-run board-only access, the existing `app.mcp.boardwright` server remains supported (`--run-id` required). Use `app.mcp.workbench` when you want to configure MCP **once** for Antigravity, Codex, Claude Code, or other harnesses across all tasks.

## Quick Setup

```json
{
  "mcpServers": {
    "crispy-workbench": {
      "command": "uv",
      "args": [
        "run",
        "--directory", "/path/to/crispy",
        "python", "-m", "app.mcp.workbench",
        "--actor", "antigravity"
      ]
    }
  }
}
```

Set `--actor` to identify your harness (`antigravity`, `codex`, `claude-code`, etc.). This actor name is recorded on every ingested image's provenance and used for default redraw assignments.

## Harness-First Creative Task Workflow (`TSK-xxx`)

- **`get_task`**: When the human operator shares a short task code (e.g. `TSK-042`), call `get_task(task_ref="TSK-042")`. Returns the shop project context, structured Brief Cards from the canvas, attached/generated media, pending redraw requests, compiled board annotations, **and the rendered board snapshot image** (`ImageContent`) in one call.
- **`create_task`**: When the operator starts from a raw chat idea, call `create_task(title=..., template_key="blank" | "social_post" | "product_hero" | "carousel" | "short_video", brief_cards=[...])` to create the task in the active shop project and receive its `TSK-xxx` code and `#/tasks/TSK-xxx` link.
- **`list_tasks`**: Browse tasks across the workspace or filter by `workspace_project_id`, `status` (`draft`, `ready`, `in_progress`, `needs_review`, `done`), or `query`.
- **`update_task`**: Update a task's `title` or lifecycle `status` (`in_progress` → `needs_review` → `done`).
- **Canvas Brief Cards & Task Code Resolution**: Use `create_brief_card` and `update_brief_card` to structure agent proposals directly on the canvas (`goal`, `deliverables`, `asset_lock`, `camera_lighting`, `brand_vi`, etc.; human-authored brief cards remain read-only). Every board and media tool accepts `TSK-xxx` codes as well as UUIDs.

## Execution-Agnostic AIGC Flow (ADR-0001)

Crispy separates the **Creative Control Plane** from external AIGC execution across any modality (`image`, `video`, `audio`, `3d`, `html`, `document`):

1. **Read preferences & trust scorecard**:
   - Call `get_model_preferences` to read per-modality defaults (`Auto` vs `Preferred`), user-pinned tools/web apps, and observed workspace models.
   - Call `get_model_trust_scorecard` to check observed approval/redraw rates per `model_label` for the current shop.
   - Optionally call `register_agent_capabilities` to advertise native/external AIGC tools available in your harness.
2. **Follow the 3-step fallback ladder**:
   - **Explicit Choice**: Honor `preferred_engine` / `preferred_model` on the Work Order (`MediaGenerationRequest`) if available to your harness; if it targets a web-only tool (`web_manual`) or unavailable engine, leave it pending with its compiled `handoff_packet` for human copy/drop fulfillment.
   - **Auto**: Choose the best external tool using `skills/aigc-routing/SKILL.md` + the shop's Observed Trust Scorecard.
   - **Image alias**: `ingest_generated_image` remains as a thin image compatibility alias wrapping `ingest_artifact`.
3. **Deliver any modality via `ingest_artifact`**:
   - Submit generated files (`local_path`, `data_uri`, or `source_url`) with freeform `modality`, `engine`, `model_label`, opaque `recipe` JSON, `derived_from` lineage, and `fulfills_request_id`. Visual files pin onto the board; audio/3D/docs pin as structured board notes and appear in Task Outputs.

## Redraw & Claim Loop ("Whoever produced it redraws it")

- When an operator triggers a redraw on an artifact from the Crispy web UI, Crispy creates a pending `MediaGenerationRequest` assigned to the original `generator_actor` (when produced by an agent harness) along with a portable `handoff_packet`.
- External harnesses check `list_generation_requests` (`for_me_only: true`), claim a request via `claim_generation_request`, produce the updated asset externally, and pass `fulfills_request_id` to `ingest_artifact` (or `ingest_generated_image`).

## Inspiration Library (Social Post Saver)

Use these tools to turn social media posts or visual references directly into reusable Crispy Inspiration Library cards (`#/inspirations`):

- **`list_inspirations`**: Search and list existing inspiration cards, categories, and tag counts (`category`, `media_type`, `query`, `tags`, `limit`).
- **`save_inspiration`**: Archive an inspiration card with `title`, optional `prompt` (omit or leave empty for visual-only references such as movie posters or 3D shares, and summarize/add later via `update_inspiration`), `media_url` / `local_path` / `data_uri` (or `media_items` list for multi-image/video carousel posts), optional `poster_url` / `poster_local_path`, `category`, `tags`, `credit_name`, `model` (generation model, e.g. Midjourney v6 / Flux / Sora), `credit_url` (original post URL), and `notes`.
  - By default (`download_media: true`), remote HTTP(S) `media_url` assets are downloaded locally into `assets/inspirations/` so expiring social CDN links stay intact. If a CDN blocks direct download or returns HTML, Crispy keeps the validated URL and returns `download_warning`.
- **`update_inspiration`**: Update an existing inspiration item's prompt, media, tags, category, or credits.
- **`delete_inspiration`**: Delete a custom inspiration item (or soft-hide a seeded default item).
- **`resolve_social_urls`**: Batch-resolve up to 50 X/Twitter status URLs (using fxtwitter with vxtwitter fallback, paced retries on HTTP `429`/`5xx`, canonical URL normalization, and `already_saved` checks against Crispy's DB) without saving yet.
- **`batch_save_inspirations`**: Batch-save up to 50 inspirations in one call with optional `source_url` auto-resolution, canonical URL deduplication (`skip_duplicates: true`), pooled concurrent downloads with rate-limit pacing (`concurrency`, `request_delay_ms`), partial-error continuation (`continue_on_error`), and a single DB commit. Set `include_images: true` only when you need up to 4 inline `ImageContent` previews back (defaults to `false` for speed).
- **`export_inspirations` / `import_inspirations` / `sync_inspirations_folder`**: WAL-safe, portable cross-platform bundles (`manifest.json` + content-addressed `media/<sha256[:16]><ext>`, folder or `.zip`) for syncing the Inspiration Library between Windows and macOS without sharing `crispy.db`. Supports `conflict_strategy` (`update_newer`, `skip`, `overwrite`) and incremental media copying.

## Reusable Asset Dimension Cards (AIGC Certainty)

Store orthogonal Dimension Cards (`identity`, `geometry`, `pose`, `modifier`, `fused_structure`) across categories (`product_object`, `human_apparel`, `pet_character`, `vehicle_gear`, `custom`) with category-specific `special_modifications`:

- **`list_reusable_assets`**: Browse shop-scoped and shared reusable assets with Dimension Cards and category profiles.
- **`get_reusable_asset`**: Read an asset's Dimension Cards, merged `special_modifications`, `assembly` plan (`requires_structural_fusion`, `ordered_reference_uris`), and card images (`ImageContent`).
- **`save_reusable_asset`**: Create or update a reusable asset (`metric_spec`, `special_modifications`, `category`, `tags`).
- **`save_dimension_card`**: Attach or update a washed/locked Dimension Card on a reusable asset.
- **`render_scale_blueprint`**: Deterministically render a text-free `#FFFFFF` `1254×1254` Pillow geometric blueprint, optionally attaching it to a reusable asset's `geometry` card and/or pinning it to a task board.
- Pass `dimension_card_refs` on `ingest_artifact` / `ingest_generated_image` to record which Dimension Cards produced an output.

## Brand VI Guidance (`#/brand-vi`)

Manage durable visual identity (colors, typography, visual style, do/don't rules, logos, and reference moodboards) per shop project:

- **`list_brand_vis`**: List Brand VIs, the active primary ID, and any scope/draft conflicts (`workspace_project_id`, `status`, `scope`, `query`).
- **`get_brand_vi`**: Read a Brand VI by `vi_id` (or omit `vi_id` to fetch the active primary VI for the project) with raster logo and on-brand reference images (`ImageContent`).
- **`save_brand_vi`**: Create or update a Brand VI (`status`, `scope`, `scope_label`, `source_mode`, `source_task_code`, `summary`, `guide`, `archive_conflicting`). Supports `local_path` or `data_uri` inside `guide.logos` / `guide.references`.
- **`delete_brand_vi`**: Delete a Brand VI profile and its stored media.
