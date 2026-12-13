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

## 3-Tier Image Generation Flow

1. **Check active routing policy**: call `get_media_generation_policy`.
2. **Respect locked models**: if `effective_mode` is `locked_profile`, call `generate_image` directly so Crispy uses the user-locked model/gateway.
3. **Auto 3-tier routing** (`effective_mode == "auto"`):
   - **Tier 1 (Harness native)**: if your harness has native image generation (e.g. Antigravity `image-generator` or Codex native), generate locally and call `ingest_generated_image` with `generation_tier: "harness_native"`. Crispy saves the image, records provenance, and pins it onto the instruction board.
   - **Tier 2 (External gateway / manager)**: if an external image MCP or gateway tool is attached to your harness, generate there and call `ingest_generated_image` with `generation_tier: "external_gateway"`.
   - **Tier 3 (Built-in / HTTP gateway adapter)**: otherwise call Crispy's `generate_image` tool, which routes through configured gateway or built-in OpenAI/Gemini profiles and pins the result onto the board.

## Redraw & Claim Loop ("Whoever produced it redraws it")

- When an operator triggers a redraw on a **harness-native** image from the Crispy web UI, Crispy creates a pending `MediaGenerationRequest` assigned to the original `generator_actor` (unless the operator explicitly reassigned it or chose a built-in model).
- External harnesses check `list_generation_requests` (`for_me_only: true`), claim a request via `claim_generation_request`, produce the updated image, and pass `fulfills_request_id` to `ingest_generated_image` (or `generate_image`).

## Inspiration Library (Social Post Saver)

Use these tools to turn social media posts or visual references directly into reusable Crispy Inspiration Library cards (`#/inspirations`):

- **`list_inspirations`**: Search and list existing inspiration cards, categories, and tag counts (`category`, `media_type`, `query`, `tags`, `limit`).
- **`save_inspiration`**: Archive an inspiration card with `title`, optional `prompt` (omit or leave empty for visual-only references such as movie posters or 3D shares, and summarize/add later via `update_inspiration`), `media_url` / `local_path` / `data_uri` (or `media_items` list for multi-image/video carousel posts), optional `poster_url` / `poster_local_path`, `category`, `tags`, `credit_name`, `credit_url` (original post URL), and `notes`.
  - By default (`download_media: true`), remote HTTP(S) `media_url` assets are downloaded locally into `assets/inspirations/` so expiring social CDN links stay intact. If a CDN blocks direct download or returns HTML, Crispy keeps the validated URL and returns `download_warning`.
- **`update_inspiration`**: Update an existing inspiration item's prompt, media, tags, category, or credits.
- **`delete_inspiration`**: Delete a custom inspiration item (or soft-hide a seeded default item).

## Reusable Asset Dimension Cards (AIGC Certainty)

Store orthogonal Dimension Cards (`identity`, `geometry`, `pose`, `modifier`, `fused_structure`) across categories (`product_object`, `human_apparel`, `pet_character`, `vehicle_gear`, `custom`) with category-specific `special_modifications`:

- **`list_reusable_assets`**: Browse shop-scoped and shared reusable assets with Dimension Cards and category profiles.
- **`get_reusable_asset`**: Read an asset's Dimension Cards, merged `special_modifications`, `assembly` plan (`requires_structural_fusion`, `ordered_reference_uris`), and card images (`ImageContent`).
- **`save_reusable_asset`**: Create or update a reusable asset (`metric_spec`, `special_modifications`, `category`, `tags`).
- **`save_dimension_card`**: Attach or update a washed/locked Dimension Card on a reusable asset.
- **`render_scale_blueprint`**: Deterministically render a text-free `#FFFFFF` `1254×1254` Pillow geometric blueprint, optionally attaching it to a reusable asset's `geometry` card and/or pinning it to a task board.
- Pass `dimension_card_refs` on `ingest_generated_image` / `generate_image` to record which Dimension Cards produced an output.

## Brand VI Guidance (`#/brand-vi`)

Manage durable visual identity (colors, typography, visual style, do/don't rules, logos, and reference moodboards) per shop project:

- **`list_brand_vis`**: List Brand VIs, the active primary ID, and any scope/draft conflicts (`workspace_project_id`, `status`, `scope`, `query`).
- **`get_brand_vi`**: Read a Brand VI by `vi_id` (or omit `vi_id` to fetch the active primary VI for the project) with raster logo and on-brand reference images (`ImageContent`).
- **`save_brand_vi`**: Create or update a Brand VI (`status`, `scope`, `scope_label`, `source_mode`, `source_task_code`, `summary`, `guide`, `archive_conflicting`). Supports `local_path` or `data_uri` inside `guide.logos` / `guide.references`.
- **`delete_brand_vi`**: Delete a Brand VI profile and its stored media.
