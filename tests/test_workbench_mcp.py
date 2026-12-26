"""End-to-end tests for the workspace-wide ``app.mcp.workbench`` stdio MCP server."""
from __future__ import annotations

import asyncio
import base64
import io
import json
import os
import sys
from pathlib import Path

import httpx
import pytest
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from PIL import Image

from app.core.config import get_settings
from app.data.models import InstructionBoard, MediaGenerationRequest
from app.data.session import SessionLocal, get_active_database_url
from app.mcp.workbench import WorkbenchMcpConfig, call_tool, parse_args
from app.schemas.boards import BoardScene
from app.services.board_tools import TOOL_SPECS

ROOT = Path(__file__).resolve().parents[1]
ACTOR = "antigravity"


def _png_bytes(color: tuple[int, int, int] = (50, 120, 90)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (96, 96), color).save(buf, format="PNG")
    return buf.getvalue()


def _create_run(client, code: str) -> str:
    resp = client.post(
        "/runs",
        json={
            "workspace_name": "wb-shop",
            "project_name": "wb-project",
            "product_name": code,
            "product_code": code,
            "industry_code": "apparel",
            "campaign_name": "wb-campaign",
            "creative_preset": "meta_square_5s",
            "pipeline_mode": "copy_image_only",
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()["id"]


def _server_params(
    secrets_path: Path,
    *,
    actor: str = ACTOR,
    assets_dir: Path | None = None,
) -> StdioServerParameters:
    env = dict(os.environ)
    env["PYTHONPATH"] = str(ROOT) + os.pathsep + env.get("PYTHONPATH", "")
    env["CRISPY_ENABLE_WORKER"] = "false"
    env["CRISPY_SECRETS_FILE"] = str(secrets_path)
    if assets_dir is not None:
        env["CRISPY_ASSETS_DIR"] = str(assets_dir)
    return StdioServerParameters(
        command=sys.executable,
        args=[
            "-m",
            "app.mcp.workbench",
            "--actor",
            actor,
            "--database-url",
            get_active_database_url(),
            "--root",
            str(ROOT),
        ],
        env=env,
        cwd=str(ROOT),
    )


def _payload(call_result) -> dict:
    for block in call_result.content:
        if getattr(block, "type", None) == "text":
            return json.loads(block.text)
    raise AssertionError("MCP tool result had no text block")


def test_workbench_cli_does_not_require_run_id(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.delenv("CRISPY_WORKBENCH_RUN_ID", raising=False)
    monkeypatch.delenv("BOARDWRIGHT_RUN_ID", raising=False)
    config = parse_args(["--actor", "codex"])
    assert config.actor == "codex"
    assert config.run_id is None


def test_workbench_mcp_cross_run_ingest_policy_and_redraw_loop(client, tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    secrets_path = tmp_path / "secrets.json"
    monkeypatch.setenv("CRISPY_SECRETS_FILE", str(secrets_path))

    run1 = _create_run(client, "WB-RUN-1")
    run2 = _create_run(client, "WB-RUN-2")

    local_img1 = tmp_path / "hero1.png"
    local_img1.write_bytes(_png_bytes((20, 140, 80)))
    local_img2 = tmp_path / "hero2.png"
    local_img2.write_bytes(_png_bytes((180, 90, 40)))

    async def _phase1():
        async with stdio_client(_server_params(secrets_path)) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                tools = await session.list_tools()
                listed_runs = _payload(await session.call_tool("list_runs", {}))
                selected = _payload(await session.call_tool("select_run", {"run_id": run2}))
                prefs = _payload(await session.call_tool("get_model_preferences", {}))
                ingested = await session.call_tool(
                    "ingest_generated_image",
                    {
                        "local_path": str(local_img1),
                        "prompt": "Warm lifestyle hero",
                        "generation_tier": "harness_native",
                        "model_name": "antigravity-native",
                        "caption": "Hero v1",
                        "pin_to_board": True,
                    },
                )
                board_after = _payload(await session.call_tool("get_board", {"include": "full"}))
                return tools, listed_runs, selected, prefs, ingested, board_after

    tools, listed_runs, selected, prefs, ingested_call, board_after = asyncio.run(_phase1())

    tool_names = {tool.name for tool in tools.tools}
    assert set(TOOL_SPECS).issubset(tool_names)
    assert {
        "list_runs",
        "select_run",
        "get_model_preferences",
        "get_model_trust_scorecard",
        "register_agent_capabilities",
        "list_generation_requests",
        "claim_generation_request",
        "ingest_artifact",
        "ingest_generated_image",
    }.issubset(tool_names)
    assert "get_media_generation_policy" not in tool_names
    assert "generate_image" not in tool_names

    assert {r["id"] for r in listed_runs["runs"]} >= {run1, run2}
    assert selected["run"]["id"] == run2
    assert prefs["fallback_ladder"][0]["step"] == 1

    assert not ingested_call.isError
    assert any(getattr(b, "type", None) == "image" for b in ingested_call.content)
    ingested = _payload(ingested_call)
    assert ingested["board_node_id"]
    assert ingested["provenance"]["generation_tier"] == "harness_native"
    assert ingested["provenance"]["generator_actor"] == ACTOR

    assert board_after["run_id"] == run2
    assert len(board_after["result"]["nodes"]) == 1

    # Operator requests redraw from Web API -> assigned by default to 'antigravity'
    redraw_resp = client.post(
        f"/runs/{run2}/generation-requests",
        json={
            "prompt": "Brighten product highlight and add soft shadow",
            "source_asset_uri": ingested["uri"],
        },
    )
    assert redraw_resp.status_code == 200, redraw_resp.text
    req_id = redraw_resp.json()["request"]["id"]
    assert redraw_resp.json()["request"]["preferred_actor"] == ACTOR

    async def _phase2():
        async with stdio_client(_server_params(secrets_path)) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                pending = _payload(
                    await session.call_tool(
                        "list_generation_requests",
                        {"for_me_only": True, "status": "pending"},
                    )
                )
                claimed = _payload(
                    await session.call_tool("claim_generation_request", {"request_id": req_id})
                )
                fulfilled = await session.call_tool(
                    "ingest_generated_image",
                    {
                        "local_path": str(local_img2),
                        "prompt": "Brighten product highlight and add soft shadow",
                        "generation_tier": "harness_native",
                        "source_asset_uri": ingested["uri"],
                        "fulfills_request_id": req_id,
                        "caption": "Hero v2",
                    },
                )
                return pending, claimed, fulfilled

    pending, claimed, fulfilled_call = asyncio.run(_phase2())
    assert [r["id"] for r in pending["requests"]] == [req_id]
    assert claimed["request"]["status"] == "claimed"
    assert claimed["request"]["claimed_by"] == ACTOR

    assert not fulfilled_call.isError
    fulfilled = _payload(fulfilled_call)
    assert fulfilled["fulfilled_request"]["status"] == "completed"
    assert fulfilled["fulfilled_request"]["result_asset_uri"] == fulfilled["uri"]

    with SessionLocal() as db:
        saved_req = db.get(MediaGenerationRequest, req_id)
        assert saved_req is not None
        assert saved_req.status == "completed"
        board = db.get(InstructionBoard, fulfilled["board_id"])
        assert board is not None
        scene = BoardScene.model_validate(board.document)
        assert len([i for i in scene.items if i.type == "asset"]) == 2
        assert len(scene.links) == 1


def test_workbench_aigc_control_plane_tools_without_builtin_generation(
    client, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    secrets_path = tmp_path / "secrets.json"
    monkeypatch.setenv("CRISPY_SECRETS_FILE", str(secrets_path))

    run_id = _create_run(client, "WB-CTRL")
    local_img = tmp_path / "external_render.png"
    local_img.write_bytes(_png_bytes((90, 40, 180)))

    cfg = WorkbenchMcpConfig(actor="codex", root=ROOT)
    state: dict = {"run_id": run_id, "board_id": None}

    reg_res = call_tool(
        cfg,
        state,
        "register_agent_capabilities",
        {
            "capabilities": [
                {
                    "name": "Nano Banana Pro",
                    "modality": "image",
                    "channel": "agent_native",
                    "engine_hint": "codex-native",
                    "model_label": "Nano Banana Pro",
                }
            ]
        },
    )
    assert not reg_res.isError
    assert _payload(reg_res)["registered"][0]["model_label"] == "Nano Banana Pro"

    prefs_res = call_tool(cfg, state, "get_model_preferences", {"modality": "image"})
    assert not prefs_res.isError
    assert any(e["model_label"] == "Nano Banana Pro" for e in _payload(prefs_res)["engines"])

    ingest_res = call_tool(
        cfg,
        state,
        "ingest_artifact",
        {
            "local_path": str(local_img),
            "prompt": "Studio product shot",
            "engine": "codex-native",
            "model_label": "Nano Banana Pro",
            "recipe": {"seed": 42, "steps": 28},
            "derived_from": ["ref://bottle-front"],
        },
    )
    assert not ingest_res.isError
    data = _payload(ingest_res)
    assert data["provenance"]["engine"] == "codex-native"
    assert data["provenance"]["model_label"] == "Nano Banana Pro"
    assert data["provenance"]["recipe"] == {"seed": 42, "steps": 28}
    assert data["board_node_id"]
    assert any(getattr(b, "type", None) == "image" for b in ingest_res.content)

    scorecard_res = call_tool(cfg, state, "get_model_trust_scorecard", {"modality": "image"})
    assert not scorecard_res.isError
    assert any(row["model_label"] == "Nano Banana Pro" for row in _payload(scorecard_res)["rows"])


def test_workbench_mcp_inspiration_library_workflow(
    client, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    secrets_path = tmp_path / "secrets.json"
    assets_dir = tmp_path / "assets"
    monkeypatch.setenv("CRISPY_SECRETS_FILE", str(secrets_path))
    monkeypatch.setattr(get_settings(), "assets_dir", assets_dir)

    local_img = tmp_path / "post_hero.png"
    local_img.write_bytes(_png_bytes((40, 110, 170)))
    local_vid = tmp_path / "post_reel.mp4"
    local_vid.write_bytes(b"\x00\x00\x00\x18ftypmp42fake-reel-bytes")
    b64_data_uri = "data:image/png;base64," + base64.b64encode(_png_bytes((150, 90, 50))).decode("ascii")

    async def _run_mcp():
        async with stdio_client(_server_params(secrets_path, assets_dir=assets_dir)) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                tools = await session.list_tools()
                initial = _payload(await session.call_tool("list_inspirations", {}))

                saved_img_call = await session.call_tool(
                    "save_inspiration",
                    {
                        "title": "X 帖子 · 柔光陶瓷静物",
                        "prompt": "Soft morning sunlight on ceramic cup, shallow depth of field",
                        "local_path": str(local_img),
                        "category": "社媒参考",
                        "tags": ["陶瓷", "柔光", "X帖子"],
                        "credit_name": "@designer",
                        "credit_url": "https://x.com/designer/status/123456",
                        "notes": "原帖点赞很高，适合早安咖啡新品",
                    },
                )
                saved_data_call = await session.call_tool(
                    "save_inspiration",
                    {
                        "title": "小红书 · 极简白底",
                        "prompt": "Minimalist studio lighting on white pedestal",
                        "data_uri": b64_data_uri,
                        "category": "商品主图",
                        "tags": ["极简", "白底"],
                        "credit_name": "@studio_min",
                        "credit_url": "https://www.xiaohongshu.com/explore/abc",
                    },
                )
                saved_vid_call = await session.call_tool(
                    "save_inspiration",
                    {
                        "title": "TikTok · 开箱转场",
                        "prompt": "Top-down unboxing whip pan with crisp sound",
                        "local_path": str(local_vid),
                        "poster_local_path": str(local_img),
                        "category": "视频灵感",
                        "tags": ["开箱", "转场"],
                        "credit_name": "@tiktok_creator",
                        "credit_url": "https://www.tiktok.com/@creator/video/999",
                    },
                )
                filtered_videos = _payload(
                    await session.call_tool(
                        "list_inspirations",
                        {"media_type": "video", "tags": ["开箱"]},
                    )
                )
                img_id = _payload(saved_img_call)["item"]["id"]
                updated = _payload(
                    await session.call_tool(
                        "update_inspiration",
                        {
                            "item_id": img_id,
                            "tags": ["陶瓷", "柔光", "已归档"],
                            "notes": "补充：适合3:4竖版",
                        },
                    )
                )
                data_id = _payload(saved_data_call)["item"]["id"]
                deleted = _payload(
                    await session.call_tool("delete_inspiration", {"item_id": data_id})
                )
                return tools, initial, saved_img_call, saved_vid_call, filtered_videos, updated, deleted

    tools, initial, saved_img_call, saved_vid_call, filtered_videos, updated, deleted = asyncio.run(_run_mcp())

    tool_names = {tool.name for tool in tools.tools}
    assert {
        "list_inspirations",
        "save_inspiration",
        "update_inspiration",
        "delete_inspiration",
    }.issubset(tool_names)

    assert initial["ok"] is True
    assert initial["total"] == 0
    assert initial["categories"] == []
    assert initial["tags"] == []

    assert not saved_img_call.isError
    assert any(getattr(b, "type", None) == "image" for b in saved_img_call.content)
    saved_img = _payload(saved_img_call)
    assert saved_img["ok"] is True
    assert saved_img["media_downloaded"] is True
    assert saved_img["item"]["credit_url"] == "https://x.com/designer/status/123456"
    assert Path(saved_img["item"]["media_url"]).is_file()

    assert not saved_vid_call.isError
    saved_vid = _payload(saved_vid_call)
    assert saved_vid["item"]["media_type"] == "video"
    assert Path(saved_vid["item"]["media_url"]).is_file()
    assert Path(saved_vid["item"]["poster_url"]).is_file()

    assert [row["id"] for row in filtered_videos["items"]] == [saved_vid["item"]["id"]]
    assert "已归档" in updated["item"]["tags"]
    assert updated["item"]["notes"] == "补充：适合3:4竖版"
    assert deleted["ok"] is True
    assert deleted["deleted"] is True

    # Confirm FastAPI GET /inspirations sees the MCP-created & updated items
    api_list = client.get("/inspirations", params={"q": "X 帖子"}).json()
    assert len(api_list["items"]) == 1
    assert api_list["items"][0]["id"] == saved_img["item"]["id"]


def test_workbench_mcp_save_inspiration_remote_url_download_and_fallback(
    client, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    assets_dir = tmp_path / "assets"
    monkeypatch.setattr(get_settings(), "assets_dir", assets_dir)

    png_payload = _png_bytes((210, 120, 60))

    class FakeStreamResp:
        def __init__(self, status_code: int, content_type: str, body: bytes):
            self.status_code = status_code
            self.headers = {"content-type": content_type}
            self._body = body

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def raise_for_status(self):
            if self.status_code >= 400:
                raise httpx.HTTPStatusError("err", request=None, response=None)  # type: ignore[arg-type]

        def iter_bytes(self):
            yield self._body

    class FakeHttpClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def stream(self, method: str, url: str):
            if url.endswith(".png"):
                return FakeStreamResp(200, "image/png", png_payload)
            return FakeStreamResp(200, "text/html; charset=utf-8", b"<html>post page</html>")

    monkeypatch.setattr(httpx, "Client", FakeHttpClient)

    cfg = WorkbenchMcpConfig(actor="antigravity", root=ROOT)
    state: dict = {"run_id": None, "board_id": None}

    # 1. Direct remote image URL with download_media=True archives locally and serves via /media
    direct_res = call_tool(
        cfg,
        state,
        "save_inspiration",
        {
            "title": "Remote CDN image",
            "prompt": "Editorial linen dress outdoors",
            "media_url": "https://cdn.example.com/look.png",
            "credit_name": "@editorial",
            "credit_url": "https://x.com/editorial/status/1",
            "download_media": True,
        },
    )
    assert not direct_res.isError
    direct_data = _payload(direct_res)
    assert direct_data["media_downloaded"] is True
    assert direct_data["download_warning"] is None
    assert Path(direct_data["item"]["media_url"]).read_bytes() == png_payload
    served = client.get("/media", params={"path": direct_data["item"]["media_url"]})
    assert served.status_code == 200
    assert served.content == png_payload

    # 2. Non-media HTML response falls back cleanly with warning and still saves prompt + credit URL
    html_res = call_tool(
        cfg,
        state,
        "save_inspiration",
        {
            "title": "HTML fallback post",
            "prompt": "Warm woodcut poster style",
            "media_url": "https://x.com/editorial/status/2",
            "credit_name": "@editorial",
            "credit_url": "https://x.com/editorial/status/2",
            "download_media": True,
        },
    )
    assert not html_res.isError
    html_data = _payload(html_res)
    assert html_data["media_downloaded"] is False
    assert "non-media content" in (html_data["download_warning"] or "")
    assert html_data["item"]["media_url"] == "https://x.com/editorial/status/2"
    assert html_data["item"]["credit_url"] == "https://x.com/editorial/status/2"

    # 3. download_media=False skips download and stores remote URL directly
    skip_res = call_tool(
        cfg,
        state,
        "save_inspiration",
        {
            "title": "Remote reference only",
            "prompt": "Studio glassware",
            "media_url": "https://cdn.example.com/glass.png",
            "download_media": False,
        },
    )
    assert not skip_res.isError
    skip_data = _payload(skip_res)
    assert skip_data["media_downloaded"] is False
    assert skip_data["download_warning"] is None
    assert skip_data["item"]["media_url"] == "https://cdn.example.com/glass.png"

    # 4. Visual-only reference (e.g. 3D render or movie poster) without prompt can be saved, then summarized later
    visual_only = call_tool(
        cfg,
        state,
        "save_inspiration",
        {
            "title": "Blender 3D 玻璃质感渲染",
            "media_url": "https://cdn.example.com/3d-glass.png",
            "category": "3D 参考",
            "tags": ["3D", "玻璃折射"],
            "credit_name": "@3d_artist",
            "credit_url": "https://x.com/3d_artist/status/42",
            "download_media": False,
        },
    )
    assert not visual_only.isError
    visual_data = _payload(visual_only)
    assert visual_data["item"]["prompt"] == ""

    summarized = call_tool(
        cfg,
        state,
        "update_inspiration",
        {
            "item_id": visual_data["item"]["id"],
            "prompt": "Octane 3D render of frosted glass sculpture with caustic rim light",
        },
    )
    assert not summarized.isError
    summarized_data = _payload(summarized)
    assert summarized_data["item"]["prompt"] == (
        "Octane 3D render of frosted glass sculpture with caustic rim light"
    )

    # 5. Multi-image/video carousel post saved via media_items
    carousel_img1 = tmp_path / "carousel1.png"
    carousel_img1.write_bytes(_png_bytes((20, 60, 120)))
    carousel_img2 = tmp_path / "carousel2.png"
    carousel_img2.write_bytes(_png_bytes((120, 60, 20)))
    carousel_vid = tmp_path / "carousel3.mp4"
    carousel_vid.write_bytes(b"\x00\x00\x00\x18ftypmp42carousel-mp4")

    carousel_res = call_tool(
        cfg,
        state,
        "save_inspiration",
        {
            "title": "Instagram 多图轮播组图",
            "prompt": "Editorial studio lookbook across 3 frames",
            "media_items": [
                {"local_path": str(carousel_img1)},
                {"local_path": str(carousel_img2)},
                {"local_path": str(carousel_vid), "poster_local_path": str(carousel_img1)},
            ],
            "category": "多图合集",
            "tags": ["轮播", "多图"],
            "credit_name": "@lookbook",
            "credit_url": "https://instagram.com/p/xyz",
        },
    )
    assert not carousel_res.isError
    assert sum(1 for b in carousel_res.content if getattr(b, "type", None) == "image") == 2
    carousel_data = _payload(carousel_res)
    assert carousel_data["media_downloaded"] is True
    assert carousel_data["item"]["media_count"] == 3
    assert len(carousel_data["item"]["media_items"]) == 3

    listed_carousel = client.get("/inspirations", params={"q": "Instagram 多图轮播组图"}).json()
    assert len(listed_carousel["items"]) == 1
    assert listed_carousel["items"][0]["media_count"] == 3

    # Update replacing media_items
    updated_carousel = call_tool(
        cfg,
        state,
        "update_inspiration",
        {
            "item_id": carousel_data["item"]["id"],
            "media_items": [{"local_path": str(carousel_img2)}],
        },
    )
    assert not updated_carousel.isError
    assert _payload(updated_carousel)["item"]["media_count"] == 1


def test_workbench_harness_task_workflow_and_snapshot_handoff(
    client, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    secrets_path = tmp_path / "secrets.json"
    monkeypatch.setenv("CRISPY_SECRETS_FILE", str(secrets_path))

    cfg = WorkbenchMcpConfig(actor="codex", root=ROOT)
    state: dict[str, str | None] = {"run_id": None, "board_id": None}

    # 1. Agent creates a task directly from chat idea
    created_res = call_tool(
        cfg,
        state,
        "create_task",
        {
            "title": "Autumn Knitwear Launch",
            "template_key": "social_post",
            "goal": "Warm studio lookbook for launch post",
            "status": "ready",
        },
    )
    assert not created_res.isError
    created = _payload(created_res)
    code = created["task_code"]
    assert code == "TSK-001"
    assert created["status"] == "ready"
    assert len(created["board"]["brief_cards"]) == 4

    # 2. Save a snapshot PNG onto the board so get_task returns ImageContent
    snapshot_b64 = base64.b64encode(_png_bytes((200, 160, 110))).decode("ascii")
    board_payload = client.get(f"/runs/{code}/board").json()
    save_resp = client.put(
        f"/runs/{code}/board",
        json={
            "scene": board_payload["scene"],
            "title": board_payload["title"],
            "actor": "human",
            "expected_revision": board_payload["revision"],
            "snapshot": f"data:image/png;base64,{snapshot_b64}",
        },
    )
    assert save_resp.status_code == 200

    # 3. list_tasks & get_task by lowercase task code attach the snapshot PNG
    listed_res = call_tool(cfg, state, "list_tasks", {"status": "ready", "query": "knitwear"})
    assert not listed_res.isError
    listed = _payload(listed_res)
    assert [t["task_code"] for t in listed["tasks"]] == [code]

    fresh_state: dict[str, str | None] = {"run_id": None, "board_id": None}
    fetched_res = call_tool(
        cfg,
        fresh_state,
        "get_task",
        {"task_ref": code.lower(), "include_snapshot": True},
    )
    assert not fetched_res.isError
    assert any(getattr(block, "type", None) == "image" for block in fetched_res.content)
    fetched = _payload(fetched_res)
    assert fetched["task_code"] == code
    assert fetched["board"]["revision"] == 2
    assert len(fetched["board"]["brief_cards"]) == 4

    # 4. Update task status & add agent brief card + ingest generated image using TSK-001
    updated_res = call_tool(
        cfg,
        fresh_state,
        "update_task",
        {"task_ref": code, "status": "in_progress"},
    )
    assert not updated_res.isError
    assert _payload(updated_res)["status"] == "in_progress"

    card_res = call_tool(
        cfg,
        fresh_state,
        "create_brief_card",
        {
            "run_id": code,
            "section": "copy",
            "title": "Proposed Hooks",
            "body": "Soft merino that breathes.",
        },
    )
    assert not card_res.isError

    gen_img = tmp_path / "autumn_draft.png"
    gen_img.write_bytes(_png_bytes((150, 95, 65)))
    ingest_res = call_tool(
        cfg,
        fresh_state,
        "ingest_generated_image",
        {
            "run_id": code,
            "local_path": str(gen_img),
            "prompt": "Warm autumn knitwear editorial portrait",
            "generation_tier": "harness_native",
            "caption": "Draft v1",
            "pin_to_board": True,
        },
    )
    assert not ingest_res.isError
    ingest_data = _payload(ingest_res)
    assert fresh_state["run_id"] == created["id"]
    assert ingest_data["board_node_id"]
    assert created["id"] in ingest_data["uri"]

    done_res = call_tool(
        cfg,
        fresh_state,
        "update_task",
        {"task_ref": code, "status": "needs_review"},
    )
    assert not done_res.isError
    assert _payload(done_res)["status"] == "needs_review"


def test_workbench_mcp_batch_inspirations_and_social_resolve(
    client, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    from app.mcp.workbench import tool_definitions

    assets_dir = tmp_path / "assets"
    monkeypatch.setattr(get_settings(), "assets_dir", assets_dir)
    png_payload = _png_bytes((40, 140, 180))

    tool_names = {t.name for t in tool_definitions()}
    assert {"resolve_social_urls", "batch_save_inspirations"}.issubset(tool_names)

    class FakeJsonResp:
        def __init__(self, status_code: int, payload: dict):
            self.status_code = status_code
            self.headers = {"content-type": "application/json"}
            self._payload = payload

        def json(self):
            return self._payload

    class FakeStreamResp:
        def __init__(self, status_code: int, content_type: str, body: bytes):
            self.status_code = status_code
            self.headers = {"content-type": content_type}
            self._body = body

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def raise_for_status(self):
            if self.status_code >= 400:
                raise httpx.HTTPStatusError("err", request=None, response=None)  # type: ignore[arg-type]

        def iter_bytes(self):
            yield self._body

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url: str):
            if "api.fxtwitter.com/creator/status/555" in url:
                return FakeJsonResp(
                    200,
                    {
                        "tweet": {
                            "id": "555",
                            "text": "Warm ceramic editorial shot",
                            "author": {"screen_name": "creator", "name": "Creator"},
                            "media": {
                                "all": [
                                    {"type": "photo", "url": "https://pbs.twimg.com/media/555.png"}
                                ]
                            },
                        }
                    },
                )
            return FakeJsonResp(404, {})

        def stream(self, method: str, url: str):
            return FakeStreamResp(200, "image/png", png_payload)

    monkeypatch.setattr(httpx, "Client", FakeClient)

    cfg = WorkbenchMcpConfig(actor="antigravity", root=ROOT)
    state: dict = {"run_id": None, "board_id": None}

    resolved_res = call_tool(
        cfg,
        state,
        "resolve_social_urls",
        {
            "urls": ["https://x.com/creator/status/555?s=20"],
            "concurrency": 1,
            "request_delay_ms": 0,
        },
    )
    assert not resolved_res.isError
    resolved_data = _payload(resolved_res)
    assert resolved_data["summary"]["resolved_count"] == 1
    assert resolved_data["items"][0]["canonical_url"] == "https://x.com/creator/status/555"
    assert resolved_data["items"][0]["already_saved"] is False

    local_img = tmp_path / "mcp_batch.png"
    local_img.write_bytes(png_payload)

    batch_res = call_tool(
        cfg,
        state,
        "batch_save_inspirations",
        {
            "include_images": False,
            "request_delay_ms": 0,
            "concurrency": 1,
            "items": [
                {
                    "source_url": "https://x.com/creator/status/555?s=20",
                    "category": "editorial",
                    "tags": ["ceramic"],
                },
                {
                    "title": "Local MCP batch card",
                    "local_path": str(local_img),
                    "category": "studio",
                },
            ],
        },
    )
    assert not batch_res.isError
    assert not any(getattr(b, "type", None) == "image" for b in batch_res.content)
    batch_data = _payload(batch_res)
    assert batch_data["summary"]["created_count"] == 2
    assert batch_data["summary"]["skipped_count"] == 0
    assert batch_data["summary"]["media_downloaded_count"] == 2

    # Repeat call skips the duplicate X source_url
    dup_res = call_tool(
        cfg,
        state,
        "batch_save_inspirations",
        {
            "request_delay_ms": 0,
            "concurrency": 1,
            "items": [
                {"source_url": "https://twitter.com/creator/status/555?t=again"},
            ],
        },
    )
    assert not dup_res.isError
    dup_data = _payload(dup_res)
    assert dup_data["summary"]["created_count"] == 0
    assert dup_data["summary"]["skipped_count"] == 1
    assert dup_data["skipped"][0]["reason"] == "duplicate_existing"


def test_workbench_mcp_inspiration_export_import_and_sync(
    client, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    from app.mcp.workbench import tool_definitions

    tool_names = {t.name for t in tool_definitions()}
    assert {
        "export_inspirations",
        "import_inspirations",
        "sync_inspirations_folder",
    }.issubset(tool_names)

    assets_a = tmp_path / "mcp_assets_a"
    monkeypatch.setattr(get_settings(), "assets_dir", assets_a)

    img = tmp_path / "sync_ref.png"
    img_bytes = _png_bytes((90, 180, 110))
    img.write_bytes(img_bytes)

    cfg = WorkbenchMcpConfig(actor="antigravity", root=ROOT)
    state: dict = {"run_id": None, "board_id": None}

    saved = call_tool(
        cfg,
        state,
        "save_inspiration",
        {
            "title": "MCP Sync Card",
            "local_path": str(img),
            "category": "poster",
            "credit_url": "https://x.com/sync/status/777",
        },
    )
    assert not saved.isError
    item_id = _payload(saved)["item"]["id"]

    zip_path = tmp_path / "bundle.zip"
    exp_zip = call_tool(cfg, state, "export_inspirations", {"target_path": str(zip_path)})
    assert not exp_zip.isError
    assert zip_path.is_file()
    assert _payload(exp_zip)["item_count"] == 1

    # Sync with a shared folder
    shared_dir = tmp_path / "shared_sync"
    synced = call_tool(cfg, state, "sync_inspirations_folder", {"folder_path": str(shared_dir)})
    assert not synced.isError
    assert (shared_dir / "manifest.json").is_file()
    assert _payload(synced)["export"]["item_count"] == 1

    # Delete and re-import from zip
    deleted = call_tool(cfg, state, "delete_inspiration", {"item_id": item_id})
    assert not deleted.isError

    assets_b = tmp_path / "mcp_assets_b"
    monkeypatch.setattr(get_settings(), "assets_dir", assets_b)
    imported = call_tool(cfg, state, "import_inspirations", {"source_path": str(zip_path)})
    assert not imported.isError
    assert _payload(imported)["summary"]["created_count"] == 1
    assert _payload(imported)["summary"]["media_files_imported"] == 1

    listed = client.get("/inspirations").json()["items"]
    assert len(listed) == 1
    assert listed[0]["id"] == item_id
    assert Path(listed[0]["media_url"]).read_bytes() == img_bytes
