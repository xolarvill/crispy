from __future__ import annotations

import io
from pathlib import Path

from PIL import Image


def _png_bytes(color: tuple[int, int, int] = (40, 140, 90), size: tuple[int, int] = (64, 64)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, format="PNG")
    return buf.getvalue()


def _create_run(client, code: str = "MEDIA-TEST", creative_specs: dict | None = None) -> str:
    resp = client.post(
        "/runs",
        json={
            "workspace_name": "media-shop",
            "project_name": "media-project",
            "product_name": code,
            "product_code": code,
            "industry_code": "apparel",
            "campaign_name": "media-campaign",
            "creative_preset": "meta_square_5s",
            "pipeline_mode": "copy_image_only",
            "creative_specs": creative_specs or {},
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()["id"]


def test_legacy_media_vault_and_builtin_generation_endpoints_removed(client):
    run_id = _create_run(client, "PRUNED-VAULT")
    assert client.get("/media-models").status_code == 404
    assert client.get("/media-routing-policy").status_code == 404
    assert client.post(f"/runs/{run_id}/media/generate", json={"prompt": "test"}).status_code == 404


def test_ingest_provenance_and_redraw_assignment_and_reassign(client, tmp_path: Path):
    run_id = _create_run(client, "REDRAW-1")
    local_img = tmp_path / "native.png"
    local_img.write_bytes(_png_bytes((30, 90, 200)))

    # 1. Harness native agent ingests generated image -> pinned to board with provenance
    ingest_resp = client.post(
        f"/runs/{run_id}/media/ingest",
        json={
            "local_path": str(local_img),
            "prompt": "Minimalist candle on stone plinth",
            "generation_tier": "harness_native",
            "generator_actor": "antigravity",
            "model_name": "antigravity-image",
            "caption": "Native hero v1",
            "pin_to_board": True,
        },
    )
    assert ingest_resp.status_code == 200, ingest_resp.text
    ingested = ingest_resp.json()
    assert ingested["board_node_id"]
    assert ingested["provenance"]["generation_tier"] == "harness_native"
    assert ingested["provenance"]["generator_actor"] == "antigravity"

    media = client.get(f"/runs/{run_id}/media").json()
    assert media["media_count"] == 1
    assert media["media_previews"][0]["provenance"]["generator_actor"] == "antigravity"

    # 2. Default redraw creates a portable Work Order assigned to original actor ('antigravity')
    redraw_resp = client.post(
        f"/runs/{run_id}/generation-requests",
        json={
            "prompt": "Make the stone plinth warmer and brighten label",
            "source_asset_uri": ingested["uri"],
        },
    )
    assert redraw_resp.status_code == 200, redraw_resp.text
    redraw_data = redraw_resp.json()
    req = redraw_data["request"]
    assert redraw_data["generated"] is None
    assert req["status"] == "pending"
    assert req["preferred_actor"] == "antigravity"
    assert req["allow_any_actor"] is False
    assert req["preferred_model"] == "antigravity-image"
    assert "handoff_packet" in req and req["id"] in req["handoff_packet"]["markdown"]

    # 3. Reassign to any actor + preferred external model -> stays pending with updated handoff packet
    reassign_resp = client.post(
        f"/generation-requests/{req['id']}/reassign",
        json={
            "allow_any_actor": True,
            "preferred_engine": "human:midjourney-web",
            "preferred_model": "Midjourney v7",
        },
    )
    assert reassign_resp.status_code == 200, reassign_resp.text
    reassigned = reassign_resp.json()
    assert reassigned["generated"] is None
    assert reassigned["request"]["allow_any_actor"] is True
    assert reassigned["request"]["preferred_actor"] is None
    assert reassigned["request"]["preferred_engine"] == "human:midjourney-web"
    assert reassigned["request"]["preferred_model"] == "Midjourney v7"
    assert "Midjourney v7" in reassigned["request"]["handoff_packet"]["markdown"]

    # Claim as codex, then cancel cleanly
    claim_resp = client.post(
        f"/generation-requests/{req['id']}/claim",
        json={"actor": "codex"},
    )
    assert claim_resp.status_code == 200
    assert claim_resp.json()["status"] == "claimed"
    assert claim_resp.json()["claimed_by"] == "codex"

    cancel_resp = client.post(f"/generation-requests/{req['id']}/cancel")
    assert cancel_resp.status_code == 200
    assert cancel_resp.json()["status"] == "cancelled"
