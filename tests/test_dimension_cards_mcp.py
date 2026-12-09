from __future__ import annotations

import base64
import io
import json
from pathlib import Path

from PIL import Image

from app.mcp.workbench import WorkbenchMcpConfig, call_tool


ROOT = Path(__file__).resolve().parents[1]


def _payload(res) -> dict:
    for block in res.content:
        if getattr(block, "type", None) == "text":
            return json.loads(block.text)
    raise AssertionError("No text block returned")


def _tiny_data_uri(color: tuple[int, int, int] = (180, 120, 90)) -> str:
    buf = io.BytesIO()
    Image.new("RGB", (64, 64), color).save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def test_workbench_dimension_cards_and_provenance(client) -> None:
    cfg = WorkbenchMcpConfig(actor="antigravity", root=ROOT)
    state: dict = {"run_id": None, "board_id": None}

    # 1. Create a task via MCP
    task_res = _payload(
        call_tool(
            cfg,
            state,
            "create_task",
            {"title": "Folding Bike Trail Shot", "template_key": "product_hero"},
        )
    )
    assert task_res["ok"] is True
    task_code = task_res["task_code"]

    # 2. Save a reusable vehicle_gear asset with special modifications
    saved_asset = _payload(
        call_tool(
            cfg,
            state,
            "save_reusable_asset",
            {
                "name": "Brompton X2 Folding Bike",
                "category": "vehicle_gear",
                "metric_spec": {"wheel_diameter_cm": 40.6, "wheelbase_cm": 104.0},
                "special_modifications": {"preserve_details": "16-inch circular wheels + drive-side chainring"},
                "tags": ["bike", "mobility"],
            },
        )
    )
    assert saved_asset["ok"] is True
    asset_id = saved_asset["asset"]["id"]

    # 3. Render deterministic scale blueprint onto the asset AND pin to the task board
    bp_res = call_tool(
        cfg,
        state,
        "render_scale_blueprint",
        {
            "category": "vehicle_gear",
            "asset_id": asset_id,
            "run_id": task_code,
            "pin_to_board": True,
            "label": "16in Frame Blueprint",
        },
    )
    bp_payload = _payload(bp_res)
    assert bp_payload["ok"] is True
    assert bp_payload["card"]["axis"] == "geometry"
    assert bp_payload["pinned"]["run_id"] == task_res["id"]
    assert any(getattr(b, "type", None) == "image" for b in bp_res.content)

    # 4. Save identity card on the asset
    id_res = _payload(
        call_tool(
            cfg,
            state,
            "save_dimension_card",
            {
                "asset_id": asset_id,
                "axis": "identity",
                "label": "Racing Green Bike Sheet",
                "status": "washed",
                "data_uri": _tiny_data_uri((30, 95, 65)),
            },
        )
    )
    assert id_res["ok"] is True

    # 5. Inspect asset via get_reusable_asset (returns ImageContent for cards)
    got_res = call_tool(cfg, state, "get_reusable_asset", {"asset_id": asset_id, "include_images": True})
    got_payload = _payload(got_res)
    assert got_payload["ok"] is True
    assert len(got_payload["asset"]["cards"]) == 2
    assert len([b for b in got_res.content if getattr(b, "type", None) == "image"]) == 2

    # 6. get_task exposes reusable_assets in handoff bundle
    handoff = _payload(call_tool(cfg, state, "get_task", {"task_ref": task_code, "include_snapshot": False}))
    assert any(a["id"] == asset_id for a in handoff["reusable_assets"])

    # 7. Ingest generated output with dimension_card_refs provenance
    ingested = _payload(
        call_tool(
            cfg,
            state,
            "ingest_generated_image",
            {
                "run_id": task_code,
                "data_uri": _tiny_data_uri((45, 110, 75)),
                "prompt": "Racing green folding bike on wet cobbles",
                "reference_uris": got_payload["asset"]["assembly"]["ordered_reference_uris"],
                "dimension_card_refs": [
                    {
                        "asset_id": asset_id,
                        "card_id": c["id"],
                        "axis": c["axis"],
                        "uri": c["uri"],
                        "status": c["status"],
                    }
                    for c in got_payload["asset"]["cards"]
                ],
                "caption": "Final bike render",
            },
        )
    )
    assert ingested["ok"] is True
    assert len(ingested["provenance"]["dimension_card_refs"]) == 2
