"""Tests for the camera_lighting brief section, scene compiler, and task handoff."""
from __future__ import annotations

from app.data.models import PipelineRun
from app.data.session import SessionLocal
from app.services.board_tools import BoardToolSession
from app.services.tasks import build_task_handoff_bundle


def _create_task(client, code: str = "CAM-01") -> dict:
    resp = client.post(
        "/tasks",
        json={
            "workspace_name": "cam-shop",
            "project_name": "cam-project",
            "title": f"Task {code}",
            "template_key": "social_post",
        },
    )
    assert resp.status_code == 201
    return resp.json()


def test_camera_lighting_brief_card_compiles_with_links_and_digest(client) -> None:
    task = _create_task(client, "CAM-101")
    run_id = task["id"]
    board_resp = client.get(f"/runs/{run_id}/board")
    assert board_resp.status_code == 200
    board_data = board_resp.json()
    board_id = board_data["id"]
    expected_rev = board_data["revision"]

    scene = {
        "version": 1,
        "goal": "Editorial lifestyle shot",
        "items": [
            {
                "type": "asset",
                "id": "a1",
                "mark": 1,
                "assetId": "va_hero",
                "uri": f"assets/{run_id}/hero.png",
                "role": "source",
                "caption": "Subject",
                "x": 0,
                "y": 0,
                "w": 320,
                "h": 400,
            },
            {
                "type": "brief",
                "id": "cam1",
                "section": "camera_lighting",
                "title": "Camera & Light Setup",
                "body": "Keep natural skin texture.",
                "fields": [
                    {"label": "Preset", "value": "cinematic_editorial"},
                    {"label": "Lens", "value": "35mm"},
                    {"label": "Angle", "value": "three_quarter"},
                    {"label": "Light Direction", "value": "front_left"},
                    {"label": "Light Quality", "value": "soft_window"},
                    {"label": "Color Temp", "value": "cool_neutral_5200k"},
                    {"label": "Texture", "value": "shadow_detail, subtle_grain"},
                    {"label": "Avoid", "value": "no_plastic_skin, no_neon_oversat"},
                    {
                        "label": "Prompt Guidance",
                        "value": "35mm shallow depth falloff, single-side soft window light, neutral-cool WB",
                    },
                ],
                "x": 380,
                "y": 0,
                "w": 400,
                "h": 540,
            },
        ],
        "links": [
            {
                "id": "lnk1",
                "kind": "annotation",
                "from": "cam1",
                "to": "a1",
                "label": "Apply lighting",
            }
        ],
        "viewport": {"x": 0, "y": 0, "zoom": 1},
    }

    save_resp = client.put(
        f"/runs/{run_id}/board-docs/{board_id}",
        json={"scene": scene, "title": "Camera test", "actor": "human", "expected_revision": expected_rev},
    )
    assert save_resp.status_code == 200
    compiled = save_resp.json()["compiled"]
    assert "[camera_lighting] Camera & Light Setup" in compiled["digest"]
    assert len(compiled["camera_lighting"]) == 1
    cam = compiled["camera_lighting"][0]
    assert cam["node_id"] == "cam1"
    assert cam["preset"] == "cinematic_editorial"
    assert cam["lens"] == "35mm"
    assert cam["angle"] == "three_quarter"
    assert cam["lighting_direction"] == "front_left"
    assert cam["lighting_quality"] == "soft_window"
    assert cam["color_temp"] == "cool_neutral_5200k"
    assert cam["texture"] == "shadow_detail, subtle_grain"
    assert cam["avoid"] == "no_plastic_skin, no_neon_oversat"
    assert "35mm shallow depth falloff" in cam["prompt_guidance"]
    assert cam["linked_targets"] == ["a1"]
    assert cam["linked_sources"] == []


def test_camera_lighting_compiler_synthesizes_prompt_guidance_fallback(client) -> None:
    task = _create_task(client, "CAM-102")
    run_id = task["id"]
    board_data = client.get(f"/runs/{run_id}/board").json()
    board_id = board_data["id"]
    expected_rev = board_data["revision"]

    scene = {
        "version": 1,
        "goal": "",
        "items": [
            {
                "type": "brief",
                "id": "cam2",
                "section": "camera_lighting",
                "title": "UGC Candid",
                "body": "",
                "fields": [
                    {"label": "镜头", "value": "手机前置 24mm"},
                    {"label": "机位", "value": "轻微手持呼吸漂移"},
                    {"label": "布光方向", "value": "正面自然环境光"},
                    {"label": "质感", "value": "720p 轻微压缩感, 鼻翼可见微毛孔"},
                    {"label": "禁忌", "value": "禁 HDR 锐化"},
                ],
                "x": 40,
                "y": 40,
                "w": 400,
                "h": 300,
            }
        ],
        "links": [],
        "viewport": {"x": 0, "y": 0, "zoom": 1},
    }

    resp = client.put(
        f"/runs/{run_id}/board-docs/{board_id}",
        json={"scene": scene, "title": "Fallback synth", "actor": "human", "expected_revision": expected_rev},
    )
    assert resp.status_code == 200
    cam = resp.json()["compiled"]["camera_lighting"][0]
    assert cam["lens"] == "手机前置 24mm"
    assert "手机前置 24mm" in cam["prompt_guidance"]
    assert "720p 轻微压缩感" in cam["prompt_guidance"]
    assert "Avoid: 禁 HDR 锐化" in cam["prompt_guidance"]


def test_agent_board_tools_and_task_handoff_surface_camera_lighting(client) -> None:
    task = _create_task(client, "CAM-103")
    run_id = task["id"]

    with SessionLocal() as db:
        run = db.get(PipelineRun, run_id)
        assert run is not None
        session = BoardToolSession(
            db,
            run,
            actor="planning_agent",
            stage_task_id="cam-tool-1",
        )
        created = session.execute(
            "create_brief_card",
            {
                "section": "camera_lighting",
                "title": "Moody Evening Setup",
                "fields": [
                    {"label": "Preset", "value": "moody_ambient"},
                    {"label": "Lens", "value": "50mm"},
                    {"label": "Light Quality", "value": "dusk window + 3200K lamp"},
                ],
            },
        )
        assert created.ok, created.error
        node_id = created.data["id"]
        updated = session.execute(
            "update_brief_card",
            {
                "node_id": node_id,
                "fields": [
                    {"label": "Preset", "value": "moody_ambient"},
                    {"label": "Lens", "value": "50mm"},
                    {"label": "Light Quality", "value": "dusk blue-grey window + 3200K warm lamp"},
                    {"label": "Color Temp", "value": "dual_cool_3200k"},
                ],
            },
        )
        assert updated.ok, updated.error
        session.commit(summary="add camera_lighting guidance")
        db.commit()

        bundle = build_task_handoff_bundle(db, run)
        cam_list = bundle["board"]["camera_lighting"]
        assert len(cam_list) == 1
        assert cam_list[0]["node_id"] == node_id
        assert cam_list[0]["preset"] == "moody_ambient"
        assert "3200K warm lamp" in cam_list[0]["prompt_guidance"]
