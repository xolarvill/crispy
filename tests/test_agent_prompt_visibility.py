"""Half-real end-to-end test verifying agents see camera, lighting, and Brand VI in prompts."""
from __future__ import annotations

import base64
import io
import json
from pathlib import Path
from types import SimpleNamespace

from PIL import Image

from app.agents.runtime import AgentsRuntime
from app.data.models import PipelineRun, RunVariant, VariantAsset
from app.data.session import SessionLocal
from app.mcp.workbench import SERVER_INSTRUCTIONS, WorkbenchMcpConfig, call_tool
from app.services.runs import execute_next_queued_stage


def _png_b64(color: tuple[int, int, int] = (200, 125, 50)) -> str:
    buf = io.BytesIO()
    Image.new("RGB", (64, 64), color).save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _mcp_payload(result) -> dict:
    for block in result.content:
        if getattr(block, "type", None) == "text":
            return json.loads(block.text)
    raise AssertionError("MCP tool result had no text block")


def _seed_source_asset(run_id: str, uri: str) -> None:
    with SessionLocal() as db:
        variant = RunVariant(run_id=run_id, variant_id="v1")
        db.add(variant)
        db.flush()
        db.add(
            VariantAsset(
                run_id=run_id,
                run_variant_id=variant.id,
                stage_name="copy_image_generation",
                asset_type="image",
                uri=uri,
                idempotency_key=f"seed-src-{run_id}",
                prompt_summary="Seed product reference",
            )
        )
        db.commit()


def _realistic_board_scene(source_uri: str) -> dict:
    """Build a realistic board with Goal, Deliverables, Asset Lock, Camera/Light, Region, Link.

    Deliberately does NOT place a ``brand_vi`` card on the board so we verify that active
    Brand VI is automatically injected into both MCP ``get_task`` and in-process prompts.
    """
    return {
        "version": 1,
        "goal": "Autumn editorial linen shirt hero",
        "items": [
            {
                "type": "asset",
                "id": "a1",
                "mark": 1,
                "assetId": "va_shirt",
                "uri": source_uri,
                "role": "source",
                "caption": "Washed linen shirt",
                "x": 40,
                "y": 40,
                "w": 300,
                "h": 380,
            },
            {
                "type": "region",
                "id": "r1",
                "assetId": "a1",
                "x": 0.25,
                "y": 0.15,
                "w": 0.4,
                "h": 0.3,
                "note": "Keep collar stitching crisp",
            },
            {
                "type": "brief",
                "id": "deliv1",
                "section": "deliverables",
                "title": "Output Specs",
                "body": "Editorial IG feed visual.",
                "fields": [
                    {"label": "Media", "value": "Image"},
                    {"label": "Preset", "value": "ig_post"},
                    {"label": "Aspect Ratio", "value": "4:5"},
                    {"label": "Dimensions", "value": "1080×1350 px"},
                    {"label": "Resolution", "value": "1K"},
                ],
                "x": 400,
                "y": 40,
                "w": 400,
                "h": 420,
            },
            {
                "type": "brief",
                "id": "lock1",
                "section": "asset_lock",
                "title": "Asset Dimensions Lock",
                "body": "",
                "fields": [
                    {"label": "Category", "value": "product_object"},
                    {"label": "Asset Name", "value": "Linen Shirt"},
                    {"label": "Metric Spec", "value": "74cm length"},
                ],
                "x": 400,
                "y": 500,
                "w": 400,
                "h": 320,
            },
            {
                "type": "brief",
                "id": "cam1",
                "section": "camera_lighting",
                "title": "Camera & Light",
                "body": "Respect optical softness without glossy retouching.",
                "fields": [
                    {"label": "Preset", "value": "cinematic_editorial"},
                    {"label": "Lens", "value": "35mm"},
                    {"label": "Angle", "value": "three_quarter"},
                    {"label": "Light Direction", "value": "front_left"},
                    {"label": "Light Quality", "value": "soft_window"},
                    {"label": "Color Temp", "value": "cool_neutral_5200k"},
                    {"label": "Texture", "value": "shadow_detail, subtle_grain"},
                    {"label": "Avoid", "value": "no_plastic_skin, no_hdr_sharpen"},
                    {
                        "label": "Prompt Guidance",
                        "value": "35mm 景深衰减、单侧柔窗光、中性略冷白平衡、暗部保留细节与轻微高感颗粒；避坑：禁磨皮塑料感、禁 HDR 锐化",
                    },
                ],
                "x": 840,
                "y": 40,
                "w": 400,
                "h": 540,
            },
        ],
        "links": [
            {
                "id": "lnk_cam_to_asset",
                "kind": "annotation",
                "from": "cam1",
                "to": "a1",
                "label": "Apply lens and window light",
            }
        ],
        "viewport": {"x": 0, "y": 0, "zoom": 1},
    }


def test_half_real_agent_prompt_visibility_camera_lighting_and_brand_vi(
    client, tmp_path: Path, monkeypatch
) -> None:
    project_id = "demo-prompt-shop"

    # 1. Activate a Brand VI in the DB for demo-prompt-shop
    vi_resp = client.post(
        "/brand-vi",
        json={
            "workspace_project_id": project_id,
            "name": "Atelier Warm Minimal",
            "status": "active",
            "scope": "primary",
            "source_mode": "imported",
            "summary": "Calm tactile editorial with natural linen warmth.",
            "guide": {
                "colors": [
                    {"name": "Terracotta", "hex": "#C87D32", "role": "primary"},
                    {"name": "Linen", "hex": "#FAF7F2", "role": "neutral"},
                ],
                "typography": {
                    "display_font": "Cormorant Garamond",
                    "body_font": "Inter",
                    "notes": "Generous serif headline breathing room",
                },
                "visual_style": "Warm tactile linen & stone editorial",
                "dos": ["Keep natural grain"],
                "donts": ["No neon gradients"],
            },
        },
    )
    assert vi_resp.status_code == 201, vi_resp.text

    # -----------------------------------------------------------------------
    # Block A: External MCP Harness path (crispy-workbench -> get_task)
    # -----------------------------------------------------------------------
    task_resp = client.post(
        "/tasks",
        json={
            "workspace_project_id": project_id,
            "title": "Autumn Linen Hero",
            "template_key": "product_hero",
        },
    )
    assert task_resp.status_code == 201, task_resp.text
    task = task_resp.json()
    task_run_id = task["id"]
    task_code = task["task_code"]
    source_uri = f"assets/{task_run_id}/linen-shirt.png"
    _seed_source_asset(task_run_id, source_uri)

    board_meta = client.get(f"/runs/{task_run_id}/board").json()
    save_task_board = client.put(
        f"/runs/{task_run_id}/board-docs/{board_meta['id']}",
        json={
            "scene": _realistic_board_scene(source_uri),
            "title": "Editorial Board",
            "actor": "human",
            "expected_revision": board_meta["revision"],
        },
    )
    assert save_task_board.status_code == 200, save_task_board.text

    assert "brand_vi" in SERVER_INSTRUCTIONS
    assert "camera_lighting" in SERVER_INSTRUCTIONS
    assert "skills/marketing-teardown/SKILL.md" in SERVER_INSTRUCTIONS
    assert "Brand VI" in task["agent_prompt"]
    assert "camera & lighting" in task["agent_prompt"]

    mcp_cfg = WorkbenchMcpConfig(actor="half_real_harness", root=tmp_path)
    mcp_state: dict = {}
    mcp_bundle = _mcp_payload(call_tool(mcp_cfg, mcp_state, "get_task", {"task_ref": task_code}))
    assert mcp_bundle["ok"] is True
    assert mcp_bundle["brand_vi"]["name"] == "Atelier Warm Minimal"
    assert mcp_bundle["brand_vi"]["colors"][0]["hex"] == "#C87D32"
    assert mcp_bundle["brand_vi"]["typography"]["display_font"] == "Cormorant Garamond"
    assert "No neon gradients" in mcp_bundle["brand_vi"]["donts"]

    mcp_board = mcp_bundle["board"]
    assert mcp_board["output_specs"][0]["aspect_ratio"] == "4:5"
    assert mcp_board["output_specs"][0]["width"] == 1080
    assert mcp_board["output_specs"][0]["height"] == 1350
    assert mcp_board["asset_locks"][0]["asset_name"] == "Linen Shirt"
    assert len(mcp_board["camera_lighting"]) == 1
    cam_entry = mcp_board["camera_lighting"][0]
    assert "35mm 景深衰减" in cam_entry["prompt_guidance"]
    assert "单侧柔窗光" in cam_entry["prompt_guidance"]
    assert "禁 HDR 锐化" in cam_entry["prompt_guidance"]
    assert cam_entry["linked_targets"] == ["a1"]

    mcp_digest = mcp_board["digest"]
    assert "…(truncated)" not in mcp_digest
    assert "[camera_lighting] Camera & Light" in mcp_digest
    assert "35mm 景深衰减" in mcp_digest
    assert "Keep collar stitching crisp" in mcp_digest
    assert "[Brief: Camera & Light] -[annotation]-> ①" in mcp_digest

    # -----------------------------------------------------------------------
    # Block B: In-process AgentsRuntime path (intake -> planning -> divergence -> copy_image_generation)
    # -----------------------------------------------------------------------
    captured_chat_prompts: list[str] = []
    captured_image_prompts: list[dict] = []

    def fake_chat_complete(self, provider, model, prompt, runtime_config, **kwargs):
        captured_chat_prompts.append(prompt)
        return "Focus on tactile weave and soft natural light.", model, 0.0

    def fake_generate_image(
        self,
        *,
        fallback_provider: str,
        fallback_model: str,
        prompt: str,
        size: str,
        runtime_config: dict | None,
        **kwargs,
    ):
        captured_image_prompts.append({"prompt": prompt, "size": size, "model": fallback_model})
        return (
            SimpleNamespace(
                images=[
                    SimpleNamespace(
                        b64_json=_png_b64(),
                        url=None,
                        task_id=None,
                        status="completed",
                        raw_response={},
                    )
                ],
                estimated_cost=0.0,
                model_used="stub-image-model",
            ),
            fallback_provider,
            "stub-image-model",
        )

    monkeypatch.setattr(AgentsRuntime, "_chat_complete", fake_chat_complete)
    monkeypatch.setattr(AgentsRuntime, "_generate_image", fake_generate_image)

    run_resp = client.post(
        "/runs",
        json={
            "workspace_name": "prompt-vis-shop",
            "project_name": "prompt-vis-project",
            "product_name": "Washed Linen Shirt",
            "product_code": "LINEN-01",
            "industry_code": "apparel",
            "campaign_name": "autumn-editorial",
            "creative_preset": "meta_square_5s",
            "pipeline_mode": "copy_image_only",
            "approval_mode": "manual",
            "variant_count": 1,
        },
    )
    assert run_resp.status_code == 200, run_resp.text
    run_id = run_resp.json()["id"]

    with SessionLocal() as db:
        row = db.get(PipelineRun, run_id)
        assert row is not None
        row.workspace_project_id = project_id
        db.commit()

    run_source_uri = f"assets/{run_id}/linen-shirt.png"
    _seed_source_asset(run_id, run_source_uri)
    save_run_board = client.put(
        f"/runs/{run_id}/board",
        json={
            "scene": _realistic_board_scene(run_source_uri),
            "title": "Editorial Board",
            "actor": "human",
        },
    )
    assert save_run_board.status_code == 200, save_run_board.text

    def run_once() -> None:
        with SessionLocal() as db:
            worked = execute_next_queued_stage(db)
            assert worked is not None
            db.commit()

    run_once()  # intake
    assert client.post(f"/runs/{run_id}/advance", json={"notes": "approved"}).status_code == 200
    run_once()  # planning
    assert client.post(f"/runs/{run_id}/advance", json={"notes": "approved"}).status_code == 200
    run_once()  # divergence
    assert client.post(f"/runs/{run_id}/advance", json={"notes": "approved"}).status_code == 200
    run_once()  # copy_image_generation

    planning_prompt = next(p for p in captured_chat_prompts if "OPERATOR INSTRUCTION BOARD" in p)
    for expected in (
        "OPERATOR INSTRUCTION BOARD",
        "35mm 景深衰减",
        "单侧柔窗光",
        "禁 HDR 锐化",
        "Keep collar stitching crisp",
        "[BRAND VI] Atelier Warm Minimal",
        "#C87D32",
        "Cormorant Garamond",
        "No neon gradients",
    ):
        assert expected in planning_prompt, f"Missing {expected!r} in planning prompt"
    assert "…(truncated)" not in planning_prompt

    assert len(captured_image_prompts) >= 1
    image_prompt = captured_image_prompts[0]["prompt"]
    for expected in (
        "OPERATOR INSTRUCTION BOARD",
        "35mm 景深衰减",
        "单侧柔窗光",
        "禁 HDR 锐化",
        "Keep collar stitching crisp",
        "[BRAND VI] Atelier Warm Minimal",
        "#C87D32",
        "No neon gradients",
    ):
        assert expected in image_prompt, f"Missing {expected!r} in image prompt"
    assert "…(truncated)" not in image_prompt

    print("\n--- CAPTURED MCP DIGEST (excerpt) ---\n" + mcp_digest)
    print("\n--- CAPTURED IMAGE PROMPT (tail) ---\n" + image_prompt[-1400:])
