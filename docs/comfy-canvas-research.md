# ComfyUI Canvas Architecture & Widget Research (Issues #11 & #7)

Date: 2026-12-13  
Scope: Evaluate ComfyUI's recent canvas evolution (**Nodes 2.0**, **Subgraphs**, and interactive camera/lighting widgets) and extract concrete design patterns for Crispy's `InstructionBoard` (`tldraw` + `BoardBriefNode` + `compile_scene`), starting with the Camera Lens & Lighting widget (#7).

---

## 1. Executive Summary

Crispy's `InstructionBoard` is **not** a low-level diffusion wiring graph (`KSampler` / `VAE` / `CLIP` plumbing); it is a shared creative workspace where human operators and agents align on brand direction, specs, visual references, and revisions.

ComfyUI's recent UX evolution—shifting from imperative `Canvas2D` (`LiteGraph.js`) to **Nodes 2.0** (reactive Vue DOM components + V3 schemas), **Subgraphs**, and spatial **Camera & Lighting Widgets** (*StudioLight*, *IC-Light*, *CameraPoseQwenPanel*, *Photoreal Prompt Builder*)—validates three exact principles Crispy should adopt for rich creative controls like Issue #7:

1. **Interactive DOM/SVG control widgets inside structured canvas cards** instead of forcing users to guess raw optical/lighting prompt tokens in plain text.
2. **Spatial gizmos over blind numeric sliders**: an interactive 2D lighting compass / camera-angle selector outperforms isolated `azimuth=45` sliders.
3. **Structured state compilation on save**: store compact, legible key-value fields on the canvas card while compiling an agent-ready `prompt_guidance` + structured bundle (`compile_scene`) for downstream image/video generation.

---

## 2. ComfyUI Patterns Analyzed

### 2.1 Nodes 2.0 (Reactive DOM Components + Structured Schemas)
- **What changed**: ComfyUI moved node interiors from pixel-drawn Canvas2D callbacks into reactive Vue components backed by typed schemas (`V3`). Simple controls (dropdowns, toggles, compact pills) keep fixed row heights, while free-form text/previews grow independently without breaking node chrome.
- **Mapping to Crispy**: Crispy already renders HTML inside `tldraw` via `BaseBoxShapeUtil` + `HTMLContainer` (`BoardBriefShapeUtil` in `frontend/src/board-shapes.tsx`), using fixed card width (`400px`) and isolated pointer/keyboard handlers (`stopPointer`, `stopKey`) inside `.board-brief-body`. Keep fixed-height preset/chip rows + an auto-fitting compiled preview box so pan/zoom stays smooth.

### 2.2 Interactive Camera & Lighting Controls (*StudioLight*, *IC-Light*, *CameraPose*)
- **What works in ComfyUI**:
  - *StudioLight* / *IC-Light* utilities position key/fill/rim light vectors via azimuth & elevation controls rather than vague adjectives.
  - *Camera Angle Control* / *CameraPoseQwenPanel* pair an interactive direction dial with lens/framing selectors, synchronizing spatial clicks directly with structured cinematography prompts.
  - *Photoreal Prompt Builder* / *Kiko Prompt Builder* compile curated optical presets (focal length, depth of field, lighting setup, film texture, and negative guardrails) into deterministic prompt guidance.
- **Crispy adaptation (Anti-Buzzword Translation)**:
  - Operators often write vague buzzwords (`高级感`, `氛围感`, `超写实 8K`) that cause diffusion models to generate plastic skin, HDR halos, and flat lighting.
  - Translating each mood preset directly into physical camera + lighting + white-balance + micro-texture + explicit negative rules gives immediate creative leverage without exposing node-graph noise.

### 2.3 Subgraphs & Containment
- **What works in ComfyUI**: Grouping complex steps into collapsible subgraphs keeps the root canvas readable while preserving typed inputs/outputs (`Set/Get` or boundary ports).
- **Mapping to Crispy**: Keep all camera/lighting complexity encapsulated inside a single `BoardBriefNode` (`section: "camera_lighting"`), using `Frame` containment and existing canvas arrows (`linked_targets` / `linked_sources`) to connect lighting/lens guidance directly to target assets, deliverables, or product dimension locks.

---

## 3. Adopt vs. Deliberately Skip for Crispy

| Pattern | Decision | Rationale in Crispy |
| :--- | :--- | :--- |
| Reactive DOM option chips & selects inside `BoardBriefNode` | **Adopt** | Matches existing `deliverables` (`output-spec.ts`) and `asset_lock` (`dimension-lock.ts`) cards cleanly. |
| Lightweight 2D SVG/HTML Light Direction Compass | **Adopt** | Zero WebGL overhead; gives instant visual spatial feedback for Key + optional Fill/Rim light direction. |
| Anti-buzzword physical preset compiler + negative chips | **Adopt** | Directly solves Issue #7 (`35mm`, soft window light, `3200K`, micro-pores, `no HDR sharpen`) with editable overrides. |
| Dual storage: structured BriefCard fields + server `compile_scene` extraction | **Adopt** | Keeps MCP `create_brief_card` / `update_brief_card`, arrow linking, undo/redo, and `get_task` working with zero new node primitives. |
| Embedded 3D Three.js/WebGL viewports inside canvas cards | **Skip** | Heavy GPU/event overhead inside `tldraw` zoomed canvases; 2D top-down light compass gives 90% of the spatial clarity at <1% cost. |
| Low-level diffusion node wiring (`KSampler`, `LoRA`, latent tensors) | **Skip** | Crispy orchestrates multi-tier image/video APIs and collaborative review, not raw ComfyUI shader/sampler pipelines. |

---

## 4. Implementation Blueprint for Issue #7 (`camera_lighting`)

- **Board contract**: Add `"camera_lighting"` to `BriefSection` (`app/schemas/boards.py`, `frontend/src/boards.ts`) and extract `compiled.camera_lighting` in `app/services/boards.py` + `build_task_handoff_bundle` (`app/services/tasks.py`), including arrow `linked_targets` / `linked_sources` and automatic server-side fallback synthesis if `Prompt Guidance` is omitted.
- **Core look presets** (editable at any chip level, snapping to `custom` when modified):

| Preset Key | Operator Intent | Compiled Physical Guidance |
| :--- | :--- | :--- |
| `cinematic_editorial` | 高级感 / 电影级画质 | `35mm` DoF falloff, 3/4 view, front-left soft single window light, neutral-cool `~5200K` WB, shadow detail + subtle high-ISO grain; avoid plastic skin / neon oversat / flat flash |
| `moody_ambient` | 氛围感十足 / 唯美动人 | `50mm` shallow bokeh, eye-level, dusk blue-grey left window + `3200K` warm bedside practical rim/fill, breeze cheek hair strands, background bokeh orbs |
| `raw_candid_ugc` | 超写实 8K → 真实直出 | `24mm` front phone camera look, handheld, ambient natural light, auto WB, `720p` light compression, visible nose-wing micro-pores, subtle handheld drift; **ban HDR sharpening** |
| `studio_product_hero` | 商业棚拍 / 质感商品 | `85mm` crisp material fidelity, 3/4 hero angle, front-left softbox + secondary rim separation, `5600K` daylight; avoid color cast / HDR sharpen |
| `sunlit_lifestyle` | 自然日光 / 生活方式 | `50mm` natural depth, eye-level, front-right direct sun, warm golden `4200K`, shadow detail + light film grain |
