---
name: aigc-routing
description: Execution-agnostic AIGC routing & trust playbook: honor user model preferences, consult per-shop Observed Trust Scorecard on Auto, fulfill any modality via ingest_artifact with opaque recipes, or pause with a Handoff Packet for web-only tools.
---

# AIGC Routing — Execution-Agnostic Model Craft

Crispy is the **Creative Control Plane** (intent, Dimension Cards, work orders, artifact lineage, and human trust)—never a hardcoded model driver. All model execution happens externally in your harness, external MCPs/CLIs, local ComfyUI, or human-operated web tools.

## 3-Step Execution-Agnostic Fallback Ladder

1. **Read preferences & pending work orders first**:
   - Call `get_model_preferences` to see per-modality defaults (`Auto` vs `Preferred`), user-pinned tools/web apps, and observed workspace models.
   - Optionally call `register_agent_capabilities` once per session to advertise native/external AIGC tools available in your harness so the human sees them in the Crispy UI.
   - Call `list_generation_requests` to inspect pending Work Orders (each carries `modality`, `preferred_engine`, `preferred_model`, and a compiled `handoff_packet`).
2. **Follow the fallback ladder**:
   - **Step 1 — Explicit Human Choice**: If the request or modality default specifies `preferred_engine` or `preferred_model` and your harness has that tool/MCP available, execute it there. If it is a web-only tool (`web_manual`, e.g. Midjourney Web, Jimeng / Seedance 2, Kling, Suno) or unavailable to your harness, **do not silently swap to an unrelated model**—leave the request pending and tell the human the compiled Handoff Packet is ready in Crispy to copy & drop back.
   - **Step 2 — Auto (`Auto` mode)**: Call `get_model_trust_scorecard` for the active shop + `modality`, consult shop `GmMemory` and task constraints (aspect ratio, Dimension Cards, motion/audio requirements), and pick the best tool your harness can execute.
   - **Step 3 — Portable Handoff**: Whenever no automated tool fits, let the human run the compiled `handoff_packet` externally and drop the file directly onto the request in Crispy.
3. **Deliver any modality via `ingest_artifact`**:
   - Claim the work order (`claim_generation_request`) before generating if fulfilling a request.
   - Submit the result with `ingest_artifact` (supports `image`, `video`, `audio`, `3d`, `html`, `document`, etc.) and pass:
     - `engine` (e.g. `antigravity-native`, `fal-mcp`, `comfyui`)
     - `model_label` (exact freeform model name, e.g. `Nano Banana Pro`, `Seedance 2`, `Flux.2`)
     - `recipe` (opaque JSON dict of parameters/seed/workflow graph used)
     - `derived_from` (parent artifact URIs / Dimension Card refs)
     - `fulfills_request_id` (when completing a Work Order)
   - Keep `ingest_generated_image` only as a legacy alias for image-only scripts.
