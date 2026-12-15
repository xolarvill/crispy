# ADR-0001: Execution-Agnostic AIGC Control Plane

- **Status:** Implemented (Layers 1–5)
- **Date:** 2026-12-14
- **Related:** `xolarvill/crispy#15` ("How to handle the trend of more AIGC models coming up so rapidly?")

---

## 1. Context & Problem

AIGC models, vendor APIs, parameter surfaces (start/end frames, camera controls, LoRAs, lip-sync, voice cloning), and even *modalities* (image, video, audio, 3D/GLB, motion graphics, interactive HTML) churn every few weeks. Any system that embeds model registries, capability heuristics, or vendor HTTP dialects inside application code begins rotting immediately.

This rot is already visible across ~4,559 lines of model-execution plumbing in Crispy:

- `app/services/capability_registry.py` (155 lines) infers capabilities from hardcoded model substrings (`seedance`, `sora`, `veo`, `kling`, `flux-kontext`, `qwen-image-edit`).
- `app/providers/media_gen.py` (817 lines) and `app/providers/llm.py` (1,197 lines) encode vendor-specific dialects, parameter constraints, and polling protocols (`_APIMART_IMAGE_SIZES`, `_SEEDANCE_RESOLUTIONS`, `openai_images`, `openai_chat_image`, `gemini_native`, `async_openai_images`, multipart vs. JSON heuristics).
- `app/services/media_generation.py` (1,331 lines) and `frontend/src/MediaModelsPage.tsx` (1,059 lines) maintain an API-key vault, connection tester, and 3-tier execution router that is still constrained to image bytes (`PIL.Image.open` in ingestion) and cannot naturally integrate web-only tools (Midjourney, Jimeng, Sora Web, Suno) or local ComfyUI graphs without writing more adapters.

Maintaining an adapter hub inside Crispy conflicts with Crispy's actual purpose.

---

## 2. Core Principle

> **Crispy's Web UI is for AI↔human information exchange and trust building, not heavy execution.**

From first principles, the only way an AIGC workbench never grows old is to split the **Creative Control Plane** (permanent, model-agnostic) from **AIGC Execution** (ephemeral, external):

| Layer | Where It Lives | Lifespan |
| :--- | :--- | :--- |
| Creative truth (Briefs, Dimension Cards, Canvas, Output Specs) | Inside Crispy | 10+ years |
| Intent ↔ Artifact + Opaque Receipt protocol | Inside Crispy (thin) | 10+ years |
| Model routing & prompting craft | Editable Markdown playbooks (`skills/`), `GmMemory`, observed approval stats | Updated continuously, zero deploys |
| Actual AIGC execution (APIs, MCPs, CLIs, ComfyUI, web UIs) | **Outside Crispy** | Churns weekly/monthly |

---

## 3. Architectural Decisions

### D1. Zero Built-In AIGC Model Execution Inside Crispy
Crispy is strictly an **Intent & Artifact Ledger**. It stores creative constraints, emits portable work orders, ingests resulting artifacts, tracks provenance/lineage, and records human review decisions. Actual generation happens outside Crispy—via attached agent harnesses (Antigravity, Codex, Claude Code), external MCP servers/CLIs/scripts, local ComfyUI workflows, or a human operator dragging in outputs from web-only tools.

### D2. Freeze & Deprecate the Legacy Internal Worker Pipeline
The legacy backend worker orchestrator (`app/orchestrator/worker.py`, `app/orchestrator/state_machine.py`, `app/services/runs.py`, `app/services/stage_execution.py`, `app/providers/llm.py`) represents an older "backend-as-brain" architecture. It is frozen and slated for sunset in favor of the harness-first MCP workbench (`app/mcp/workbench.py`, `TSK-xxx`, `InstructionBoard`, `Dimension Cards`).

### D3. Decouple Model Choice from Model Execution (and Retire the 3-Tier API Fallback)
The current 3-tier API fallback (`MediaModelProfile` + `MediaRoutingPolicy` + `app/providers/media_gen.py`) is **a short-term compatibility bridge only**, not a permanent architecture. It couples *user model choice* to *Crispy storing API keys and maintaining HTTP protocol drivers*, is tied to image-only profiles, and breaks whenever a user wants a new modality or a web-only engine.

User model selection **must remain**, but strictly as **human preference and information exchange**—with zero API keys, zero endpoint URLs, and zero HTTP drivers inside Crispy:

- **Lightweight Engine / Model Picker** (shop default + per-task / per-redraw override) populated from four schema-free sources:
  1. `Auto` (delegate model choice to the agent + playbooks).
  2. **Observed engines/models** from past artifact receipts in the workspace.
  3. **Agent-advertised capabilities** optionally reported when a harness connects.
  4. **User-pinned favorites / web-only targets** (freeform label + modality + optional notes/link, e.g. `Midjourney Web`, `Jimeng / Seedance 2`, `Local ComfyUI Flux`).
- **3-Step Execution-Agnostic Fallback Ladder**:
  1. **Explicit Human Choice:** If the operator selected a `preferred_engine` or `preferred_model`, the attached agent executes it through its own external tools (or pauses with a handoff packet if the target is unavailable or web-only).
  2. **Auto:** The agent selects the best external tool using editable Markdown playbooks (`skills/` / `GmMemory`), informed by Crispy's passive **Observed Trust Scorecard** (approval vs. redraw rate per freeform `model_label` per shop).
  3. **Portable Handoff Fallback:** When no attached agent tool can execute the chosen model/modality, Crispy compiles a 1-click **Handoff Packet** (compiled prompt + Dimension Card refs + output specs) for the human to run anywhere and accepts a **Drag-and-Drop Result** back onto the request/board with full lineage.

---

## 4. The Four Timeless Primitives

Mapped directly onto existing models in `app/data/models.py`, only four primitives need to exist inside Crispy:

1. **Creative Truth (Model-Agnostic Constraints)**
   - Brand/shop context, Brief Cards, orthogonal Dimension Cards (`ReusableAsset` / `AssetDimensionCard`), output specs, and canvas annotations/regions.
   - Already model-agnostic; remains the source of truth regardless of generation engine.

2. **Portable Work Order (`MediaGenerationRequest` generalized)**
   - Decouples *requesting* an artifact from *producing* it.
   - Replaces rigid `target_profile_id` / image-only assumptions with:
     - Freeform `modality` / target MIME class (`image/*`, `video/*`, `audio/*`, `model/gltf-binary`, `text/html`, etc.).
     - Freeform preference hints (`preferred_engine`, `preferred_model`) instead of foreign keys to `MediaModelProfile`.
     - Input references (Dimension Card refs, source node/artifact URIs, output spec constraints, human feedback).
     - A compiled, copyable `handoff_packet` readable equally by an MCP agent or a human operator.

3. **Universal Artifact + Opaque Receipt (`ingest_artifact`)**
   - Every AIGC model—regardless of modality or era—ultimately yields **bytes + MIME type**.
   - Replaces PIL-only `ingest_generated_image` with a single modality-agnostic `ingest_artifact` contract:
     - **Payload:** file bytes / local path / URL + `mime_type` + intrinsic metadata (dimensions, duration, etc., extracted optionally by media type).
     - **Lineage:** `fulfills_request_id` + `derived_from` artifact/card references (the trust graph).
     - **Opaque Provenance Receipt:** freeform `actor`, `engine` (e.g. `antigravity-native`, `fal-mcp`, `comfyui`, `human:jimeng-web`), `model_label` (freeform string), and schemaless `recipe: dict` (prompt, seed, workflow JSON, parameters—whatever that model used).

4. **Fluid Model Craft & Trust Ledger (`skills/`, `GmMemory`, Observed Trust Scorecard)**
   - Model selection heuristics and prompting craft live in editable Markdown playbooks (`skills/`) and per-shop `GmMemory`, never in Python `if/elif` branches.
   - Crispy builds **trust** empirically by aggregating human review actions (approvals, rejections, redraw requests) against each freeform `model_label` per shop—showing what actually performs for that brand without knowing anything about the underlying API.

---

## 5. Hard Invariants (Never-Rot Rules)

1. **No hardcoded model-name lists or capability regexes** in Python or TypeScript.
2. **No vendor HTTP dialects, async polling loops, or API key vaults** added to core Crispy.
3. **No closed enums** for `modality`, `engine`, or `model_label` in database schemas or MCP tool inputs.
4. **Every generated output carries lineage + an opaque receipt**, and **every work order can be fulfilled by either an AI agent or human drag-and-drop**.

---

## 6. Five-Layer Implementation Roadmap

Each layer is independently testable and committable in necessity order:

- [x] **Layer 1 — Universal Artifact & Work Order Contract**
  - Add modality-agnostic `ingest_artifact` (image/video/audio/3D/HTML/doc) storing `mime_type`, `derived_from` lineage, and opaque `provenance` + `recipe` JSON.
  - Generalize `MediaGenerationRequest` to carry freeform `modality`, `preferred_engine`, `preferred_model`, and `handoff_packet` (keeping `ingest_generated_image` as a thin compatibility wrapper).
- [x] **Layer 2 — Decoupled Model Choice & Portable Handoff UI**
  - Add the freeform Engine/Model Picker (`Auto` + Observed + Agent-advertised + User-pinned labels, zero API keys/protocols) at shop default, task, and redraw levels.
  - Add 1-click **Copy Handoff Packet** and **Drop Result to Fulfill** in the board/task UI so web-only and external tools work first-class.
- [x] **Layer 3 — Observed Trust Scorecard & Markdown Routing Playbooks**
  - Compute and display passive per-shop approval/needs-redraw feedback grouped by freeform `model_label`.
  - Establish Markdown routing playbook conventions under `skills/` and update `docs/workbench-mcp.md` and `agents.md` to reflect execution-agnostic routing.
- [x] **Layer 4 — Prune Built-In Execution & Model Vault**
  - Remove `app/providers/media_gen.py`, `app/services/capability_registry.py`, `app/core/secrets.py`, `MediaModelProfile` / `MediaRoutingPolicy` vault routes, and built-in `generate_image` adapter paths.
- [x] **Layer 5 — Freeze & Sunset Legacy Internal Worker Pipeline**
  - Freeze unattended backend `PipelineWorker` by default (`CRISPY_ENABLE_WORKER=false`), decouple `ResearchWorker` (`CRISPY_ENABLE_RESEARCH_WORKER=true`), surface `legacy_pipeline_frozen` status in `/queue/health`, and mark legacy stage/provider adapters frozen.

---

## 7. Tradeoffs & Risks

- **No zero-agent, one-click cloud generation inside Crispy:** Once Layer 4 lands, clicking "Generate" in the web UI without an attached agent harness creates a Work Order + Handoff Packet rather than calling a cloud API directly from the Python backend.
- **Why this tradeoff is intentional:** Attempting to maintain every emerging model's API, auth, and parameter schema inside Crispy guarantees perpetual maintenance debt and lags behind new modalities. Keeping execution external lets any agent harness, MCP server, local ComfyUI workflow, or human-operated web tool plug into Crispy on day zero with zero code changes.
