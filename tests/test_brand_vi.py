from __future__ import annotations

import base64
import io
import json
from pathlib import Path

from PIL import Image

from app.core.config import get_settings
from app.mcp.workbench import WorkbenchMcpConfig, call_tool

ROOT = Path(__file__).resolve().parents[1]


def _png_bytes(color: tuple[int, int, int] = (23, 92, 70)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (64, 64), color).save(buf, format="PNG")
    return buf.getvalue()


def _png_data_uri(color: tuple[int, int, int] = (23, 92, 70)) -> str:
    return "data:image/png;base64," + base64.b64encode(_png_bytes(color)).decode("ascii")


def _mcp_payload(result) -> dict:
    for block in result.content:
        if getattr(block, "type", None) == "text":
            return json.loads(block.text)
    raise AssertionError("MCP tool result had no text block")


def test_brand_vi_crud_media_svg_and_cleanup(client) -> None:
    created = client.post(
        "/brand-vi",
        json={
            "workspace_project_id": "solstice-tea",
            "name": "Solstice Core VI",
            "status": "active",
            "scope": "primary",
            "source_mode": "imported",
            "summary": "Calm botanical minimalism with warm ceramic neutrals.",
            "guide": {
                "colors": [
                    {"name": "Forest", "hex": "#175c46", "role": "primary"},
                    {"name": "Warm Oat", "hex": "#faf9f7", "role": "neutral"},
                ],
                "typography": {
                    "display_font": "Fraunces",
                    "body_font": "Inter",
                    "notes": "Generous tracking on uppercase tags.",
                },
                "visual_style": "Morning window light, tactile stoneware, breathing room.",
                "dos": ["Use natural daylight", "Keep logo clear of texture"],
                "donts": ["No neon gradients", "No cluttered collages"],
            },
        },
    )
    assert created.status_code == 201, created.text
    vi = created.json()["item"]
    vi_id = vi["id"]
    assert vi["guide"]["colors"][0]["hex"] == "#175C46"

    # Upload PNG reference
    up_png = client.post(
        f"/brand-vi/{vi_id}/media",
        data={"bucket": "references", "kind": "on_brand", "label": "Tea Table Light"},
        files={"file": ("tea_table.png", _png_bytes(), "image/png")},
    )
    assert up_png.status_code == 200, up_png.text
    ref_id = up_png.json()["media"]["id"]
    ref_uri = up_png.json()["media"]["uri"]
    assert Path(ref_uri).is_file()

    # Upload safe SVG logo
    safe_svg = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="12" fill="#175C46"/></svg>'
    up_svg = client.post(
        f"/brand-vi/{vi_id}/media",
        data={"bucket": "logos", "variant": "primary", "label": "Primary Mark"},
        files={"file": ("mark.svg", safe_svg, "image/svg+xml")},
    )
    assert up_svg.status_code == 200, up_svg.text
    logo_id = up_svg.json()["media"]["id"]
    assert up_svg.json()["media"]["uri"].endswith(".svg")

    # Reject unsafe SVG with <script>
    bad_svg = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
    rejected = client.post(
        f"/brand-vi/{vi_id}/media",
        data={"bucket": "logos", "variant": "dark", "label": "Bad SVG"},
        files={"file": ("bad.svg", bad_svg, "image/svg+xml")},
    )
    assert rejected.status_code == 400

    # List & filter + markdown export
    listed = client.get("/brand-vi", params={"workspace_project_id": "solstice-tea", "status": "active", "q": "botanical"})
    assert listed.status_code == 200
    assert listed.json()["active_primary_id"] == vi_id
    assert len(listed.json()["items"]) == 1

    md_resp = client.get(f"/brand-vi/{vi_id}/markdown")
    assert md_resp.status_code == 200
    assert "# Solstice Core VI — Brand VI" in md_resp.json()["markdown"]
    assert "#175C46" in md_resp.json()["markdown"]

    # Remove single media & delete whole VI (verifying folder cleanup)
    del_media = client.delete(f"/brand-vi/{vi_id}/media/{ref_id}")
    assert del_media.status_code == 200
    assert not Path(ref_uri).exists()
    assert len(del_media.json()["item"]["guide"]["logos"]) == 1
    assert del_media.json()["item"]["guide"]["logos"][0]["id"] == logo_id

    vi_dir = get_settings().assets_dir / "brand_vi" / vi_id
    assert vi_dir.is_dir()
    del_vi = client.delete(f"/brand-vi/{vi_id}")
    assert del_vi.status_code == 200
    assert not vi_dir.exists()
    assert client.get(f"/brand-vi/{vi_id}").status_code == 404


def test_brand_vi_conflicts_and_resolutions(client) -> None:
    vi_a = client.post(
        "/brand-vi",
        json={
            "workspace_project_id": "oak-roast",
            "name": "Oak Roast v1",
            "status": "active",
            "scope": "primary",
            "guide": {
                "colors": [{"name": "Espresso", "hex": "#2B1D14", "role": "primary"}],
                "typography": {"display_font": "Georgia", "body_font": "Inter"},
            },
        },
    ).json()["item"]

    # Diverging draft in same scope -> draft_differs conflict
    vi_b_resp = client.post(
        "/brand-vi",
        json={
            "workspace_project_id": "oak-roast",
            "name": "Oak Roast Holiday Draft",
            "status": "draft",
            "scope": "primary",
            "guide": {
                "colors": [{"name": "Crimson", "hex": "#9E2A2B", "role": "primary"}],
                "typography": {"display_font": "Playfair Display", "body_font": "Inter"},
            },
        },
    )
    assert vi_b_resp.status_code == 201
    vi_b = vi_b_resp.json()["item"]
    conflicts = vi_b_resp.json()["conflicts"]
    assert len(conflicts) == 1
    assert conflicts[0]["kind"] == "draft_differs"
    field_names = {d["field"] for d in conflicts[0]["diffs"]}
    assert {"primary_colors", "display_font"} <= field_names

    # Activating vi_b without archiving triggers scope_overlap
    client.patch(f"/brand-vi/{vi_b['id']}", json={"status": "active"})
    listed = client.get("/brand-vi", params={"workspace_project_id": "oak-roast"}).json()
    assert any(c["kind"] == "scope_overlap" for c in listed["conflicts"])

    # Splitting vi_b to campaign scope resolves conflict cleanly
    split = client.patch(
        f"/brand-vi/{vi_b['id']}",
        json={"scope": "campaign", "scope_label": "Holiday 2026"},
    )
    assert split.status_code == 200
    assert split.json()["conflicts"] == []

    # Another active primary resolved via activate(archive_conflicting=True)
    vi_c = client.post(
        "/brand-vi",
        json={
            "workspace_project_id": "oak-roast",
            "name": "Oak Roast v2",
            "status": "draft",
            "scope": "primary",
            "guide": {"colors": [{"name": "Forest", "hex": "#175C46", "role": "primary"}]},
        },
    ).json()["item"]
    activated = client.post(f"/brand-vi/{vi_c['id']}/activate", json={"archive_conflicting": True})
    assert activated.status_code == 200
    assert activated.json()["conflicts"] == []
    old = client.get(f"/brand-vi/{vi_a['id']}").json()["item"]
    assert old["status"] == "archived"


def test_brand_vi_cocreate_task_handoff_and_pinning(client) -> None:
    vi = client.post(
        "/brand-vi",
        json={
            "workspace_project_id": "amber-skin",
            "name": "Amber Skin VI",
            "status": "active",
            "scope": "primary",
            "summary": "Sunlit botanical skincare aesthetic.",
            "guide": {
                "colors": [{"name": "Amber", "hex": "#C87D32", "role": "primary"}],
                "typography": {"display_font": "Cormorant", "body_font": "DM Sans"},
                "visual_style": "Warm glass reflections on travertine stone.",
                "dos": ["Show glass bottle refractions"],
                "donts": ["No harsh flash"],
                "logos": [{"label": "Amber Mark", "variant": "primary", "data_uri": _png_data_uri((200, 125, 50))}],
                "references": [{"label": "Stone Mood", "kind": "on_brand", "data_uri": _png_data_uri((235, 224, 206))}],
            },
        },
    ).json()["item"]

    # Spawn a co-create Whiteboard Task
    co = client.post(
        "/brand-vi/co-create-task",
        json={"workspace_project_id": "amber-skin", "brand_name": "Amber Skin"},
    )
    assert co.status_code == 201, co.text
    task_code = co.json()["task_code"]
    assert "skills/brand-vi/SKILL.md" in co.json()["handoff_prompt"]

    # get_task auto-injects active brand_vi
    bundle = client.get(f"/tasks/{task_code}").json()
    assert bundle["brand_vi"]["id"] == vi["id"]
    assert bundle["brand_vi"]["colors"][0]["hex"] == "#C87D32"
    assert bundle["brand_vi_conflicts_count"] == 0

    # Pin Brand VI onto the task's InstructionBoard
    pinned = client.post(f"/brand-vi/{vi['id']}/attach-to-task/{task_code}", json={"pin_images": True})
    assert pinned.status_code == 200, pinned.text
    assert len(pinned.json()["pinned"]) == 2

    # Ensure board scene saves cleanly with pinned brand_vi assets (validate_scene_assets allows brand_vi dir)
    board = client.get(f"/runs/{task_code}/board").json()
    scene = board["scene"]
    vi_cards = [it for it in scene["items"] if it.get("type") == "brief" and it.get("section") == "brand_vi"]
    assert len(vi_cards) == 1
    resave = client.put(
        f"/runs/{task_code}/board",
        json={"scene": scene, "actor": "human", "expected_revision": board["revision"]},
    )
    assert resave.status_code == 200, resave.text


def test_brand_vi_workbench_mcp_tools(client, tmp_path: Path) -> None:
    local_logo = tmp_path / "brand_logo.png"
    local_logo.write_bytes(_png_bytes((20, 40, 60)))

    cfg = WorkbenchMcpConfig(actor="antigravity", root=ROOT)
    state: dict = {"run_id": None, "board_id": None}

    saved = _mcp_payload(
        call_tool(
            cfg,
            state,
            "save_brand_vi",
            {
                "workspace_project_id": "mcp-shop",
                "name": "MCP Shop VI",
                "status": "active",
                "scope": "primary",
                "source_mode": "imported",
                "summary": "Crisp Nordic utility.",
                "guide": {
                    "colors": [{"name": "Slate", "hex": "#2F3E46", "role": "primary"}],
                    "logos": [{"label": "Slate Mark", "variant": "primary", "local_path": str(local_logo)}],
                },
            },
        )
    )
    assert saved["ok"] is True
    vi_id = saved["item"]["id"]
    assert saved["item"]["guide"]["logos"][0]["uri"]

    listed = _mcp_payload(call_tool(cfg, state, "list_brand_vis", {"workspace_project_id": "mcp-shop"}))
    assert listed["active_primary_id"] == vi_id
    assert len(listed["items"]) == 1

    fetched_res = call_tool(cfg, state, "get_brand_vi", {"workspace_project_id": "mcp-shop", "include_images": True})
    fetched = _mcp_payload(fetched_res)
    assert fetched["item"]["id"] == vi_id
    assert any(getattr(block, "type", None) == "image" for block in fetched_res.content)

    deleted = _mcp_payload(call_tool(cfg, state, "delete_brand_vi", {"vi_id": vi_id}))
    assert deleted["ok"] is True
    assert deleted["deleted"] == vi_id
