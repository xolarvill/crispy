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


def _server_params(secrets_path: Path, *, actor: str = ACTOR) -> StdioServerParameters:
    env = dict(os.environ)
    env["PYTHONPATH"] = str(ROOT) + os.pathsep + env.get("PYTHONPATH", "")
    env["CRISPY_ENABLE_WORKER"] = "false"
    env["CRISPY_SECRETS_FILE"] = str(secrets_path)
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
                policy = _payload(await session.call_tool("get_media_generation_policy", {}))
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
                return tools, listed_runs, selected, policy, ingested, board_after

    tools, listed_runs, selected, policy, ingested_call, board_after = asyncio.run(_phase1())

    tool_names = {tool.name for tool in tools.tools}
    assert set(TOOL_SPECS).issubset(tool_names)
    assert {
        "list_runs",
        "select_run",
        "get_media_generation_policy",
        "list_generation_requests",
        "claim_generation_request",
        "ingest_generated_image",
        "generate_image",
    }.issubset(tool_names)

    assert {r["id"] for r in listed_runs["runs"]} >= {run1, run2}
    assert selected["run"]["id"] == run2
    assert policy["effective_mode"] == "auto"
    assert policy["tiers"]["harness_native"]["enabled"] is True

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


def test_workbench_generate_image_tool_routes_through_configured_profile(
    client, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    secrets_path = tmp_path / "secrets.json"
    monkeypatch.setenv("CRISPY_SECRETS_FILE", str(secrets_path))

    run_id = _create_run(client, "WB-GEN")
    profile = client.post(
        "/media-models",
        json={
            "name": "Gateway OpenAI",
            "tier": "external_gateway",
            "protocol": "openai_images",
            "provider_name": "cc-switch",
            "model_name": "gpt-image-1",
            "api_base_url": "https://ccswitch.local/v1",
            "api_key": "sk-ccswitch-key-1234",
            "is_default": True,
        },
    ).json()

    png = _png_bytes((90, 40, 180))
    b64_png = base64.b64encode(png).decode("ascii")

    class FakeResp:
        status_code = 200
        text = ""
        headers = {"content-type": "application/json"}

        def json(self):
            return {"model": "gpt-image-1", "data": [{"b64_json": b64_png}]}

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, json=None, data=None, files=None, headers=None):
            return FakeResp()

    monkeypatch.setattr(httpx, "Client", FakeClient)

    cfg = WorkbenchMcpConfig(actor="codex", root=ROOT)
    state: dict = {"run_id": run_id, "board_id": None}
    res = call_tool(
        cfg,
        state,
        "generate_image",
        {"prompt": "Studio product shot", "profile_id": profile["id"]},
    )
    assert not res.isError
    data = _payload(res)
    assert data["provenance"]["generation_tier"] == "external_gateway"
    assert data["provenance"]["model_profile_id"] == profile["id"]
    assert data["board_node_id"]
    assert any(getattr(b, "type", None) == "image" for b in res.content)
