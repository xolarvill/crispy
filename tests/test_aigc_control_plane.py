from __future__ import annotations

import base64
import io
import json
from pathlib import Path

from PIL import Image

from app.data.session import SessionLocal
from app.mcp.workbench import WorkbenchMcpConfig, call_tool
from app.services.media_generation import create_generation_request, ingest_run_artifact
from app.services.run_media import run_media_summaries


def _png_data_uri(color: tuple[int, int, int] = (30, 120, 200)) -> str:
    buf = io.BytesIO()
    Image.new("RGB", (48, 64), color).save(buf, format="PNG")
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{b64}"


def _create_task(client, title: str = "Layer 1 Test Task") -> dict:
    resp = client.post("/tasks", json={"title": title, "template_key": "blank"})
    assert resp.status_code in (200, 201), resp.text
    return resp.json()


def test_ingest_run_artifact_supports_multiple_modalities_and_opaque_receipt(client, tmp_path: Path):
    task = _create_task(client, "Multi-modality Artifact Task")
    run_id = task["id"]

    video_path = tmp_path / "demo-clip.mp4"
    video_path.write_bytes(b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom")

    audio_b64 = base64.b64encode(b"ID3\x03\x00\x00\x00\x00\x00\x00mock-mp3-audio").decode("ascii")
    glb_b64 = base64.b64encode(b"glTF\x02\x00\x00\x00\x10\x00\x00\x00").decode("ascii")

    with SessionLocal() as db:
        img_res = ingest_run_artifact(
            db,
            run_id,
            data_uri=_png_data_uri(),
            modality="image",
            engine="antigravity-native",
            model_label="Nano Banana Pro",
            recipe={"aspect_ratio": "3:4", "seed": 42},
            derived_from=["asset://identity-1"],
            prompt="Studio hero shot",
            generator_actor="antigravity",
        )
        vid_res = ingest_run_artifact(
            db,
            run_id,
            local_path=str(video_path),
            modality="video",
            engine="human:jimeng-web",
            model_label="Seedance 2",
            recipe={"duration_sec": 5, "camera": "orbit"},
            derived_from=[img_res["uri"]],
            prompt="5s orbit motion",
            generator_actor="human",
        )
        aud_res = ingest_run_artifact(
            db,
            run_id,
            data_uri=f"data:audio/mpeg;base64,{audio_b64}",
            filename_hint="jingle.mp3",
            engine="web:suno",
            model_label="Suno v4.5",
            recipe={"bpm": 118, "mood": "bright"},
            prompt="Upbeat product jingle",
            generator_actor="human",
        )
        glb_res = ingest_run_artifact(
            db,
            run_id,
            data_uri=f"data:model/gltf-binary;base64,{glb_b64}",
            filename_hint="bottle.glb",
            modality="3d",
            engine="tripo-mcp",
            model_label="Tripo 2.5",
            recipe={"polycount": 32000},
            prompt="3D bottle mesh",
            generator_actor="codex",
        )
        db.commit()

        assert img_res["modality"] == "image"
        assert img_res["media_meta"]["width"] == 48
        assert img_res["media_meta"]["height"] == 64
        assert img_res["provenance"]["recipe"] == {"aspect_ratio": "3:4", "seed": 42}
        assert img_res["provenance"]["derived_from"] == ["asset://identity-1"]

        assert vid_res["modality"] == "video"
        assert vid_res["mime_type"] == "video/mp4"
        assert vid_res["provenance"]["model_label"] == "Seedance 2"

        assert aud_res["modality"] == "audio"
        assert aud_res["mime_type"] == "audio/mpeg"
        assert aud_res["board_node_id"] is not None

        assert glb_res["modality"] == "3d"
        assert glb_res["mime_type"] == "model/gltf-binary"

        summaries = run_media_summaries(db, [run_id], limit=None, include_provenance=True)
        previews = summaries[run_id]["media_previews"]
        kinds = {item["kind"] for item in previews}
        assert {"image", "video", "audio", "file"}.issubset(kinds)


def test_generalized_work_order_compiles_handoff_packet_and_mcp_ingest(client, tmp_path: Path):
    task = _create_task(client, "Work Order Handoff")
    run_id = task["id"]

    with SessionLocal() as db:
        created = create_generation_request(
            db,
            run_id,
            prompt="Generate a 5s lifestyle reel with warm sunlight",
            modality="video",
            request_kind="generate",
            size="9:16",
            preferred_engine="Jimeng Web",
            preferred_model="Seedance 2",
        )
        db.commit()

    req = created["request"]
    assert created["generated"] is None
    assert req["modality"] == "video"
    assert req["preferred_engine"] == "Jimeng Web"
    assert req["preferred_model"] == "Seedance 2"
    assert req["allow_any_actor"] is True
    assert "Seedance 2" in req["handoff_packet"]["markdown"]
    assert "9:16" in req["handoff_packet"]["markdown"]

    clip = tmp_path / "seedance-out.mp4"
    clip.write_bytes(b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom")

    cfg = WorkbenchMcpConfig(actor="antigravity", root=tmp_path)
    mcp_res = call_tool(
        cfg,
        {},
        "ingest_artifact",
        {
            "run_id": task["task_code"],
            "local_path": str(clip),
            "modality": "video",
            "engine": "human:jimeng-web",
            "model_label": "Seedance 2",
            "recipe": {"fps": 24},
            "fulfills_request_id": req["id"],
        },
    )
    payload = json.loads(mcp_res.content[0].text)
    assert payload["ok"] is True
    assert payload["modality"] == "video"
    assert payload["fulfilled_request"]["status"] == "completed"
    assert payload["fulfilled_request"]["result_asset_uri"] == payload["uri"]


def test_aigc_preferences_engines_and_multipart_upload_to_fulfill(client, tmp_path: Path):
    task = _create_task(client, "Layer 2 Upload Handoff")
    run_id = task["id"]

    # 1. Create zero-key preferred tool
    eng_resp = client.post(
        "/aigc/engines",
        json={
            "name": "Jimeng / Seedance 2",
            "modality": "video",
            "channel": "web_manual",
            "engine_hint": "human:jimeng-web",
            "model_label": "Seedance 2",
            "web_url": "https://jimeng.jianying.com",
            "notes": "Short e-commerce reels",
            "is_default": True,
        },
    )
    assert eng_resp.status_code == 200, eng_resp.text
    eng = eng_resp.json()
    assert eng["model_label"] == "Seedance 2"

    # 2. Set modality default
    mod_resp = client.put(
        "/aigc/modality-preferences/video",
        json={
            "mode": "preferred",
            "preferred_engine": "human:jimeng-web",
            "preferred_model": "Seedance 2",
        },
    )
    assert mod_resp.status_code == 200, mod_resp.text
    assert mod_resp.json()["mode"] == "preferred"

    # 3. Advertise agent capabilities via MCP & read preferences
    cfg = WorkbenchMcpConfig(actor="antigravity", root=tmp_path)
    reg_res = call_tool(
        cfg,
        {},
        "register_agent_capabilities",
        {
            "capabilities": [
                {
                    "name": "Nano Banana Pro",
                    "modality": "image",
                    "channel": "agent_native",
                    "model_label": "Nano Banana Pro",
                    "notes": "Native agent image gen",
                }
            ]
        },
    )
    reg_payload = json.loads(reg_res.content[0].text)
    assert reg_payload["ok"] is True
    assert len(reg_payload["registered"]) == 1

    pref_res = call_tool(cfg, {}, "get_model_preferences", {})
    pref_payload = json.loads(pref_res.content[0].text)
    assert pref_payload["ok"] is True
    assert any(e["name"] == "Jimeng / Seedance 2" for e in pref_payload["engines"])
    assert any(e["name"] == "Nano Banana Pro" for e in pref_payload["engines"])

    # 4. Create Work Order via REST & fulfill via multipart upload (PNG, MP4, MP3)
    req_resp = client.post(
        f"/runs/{run_id}/generation-requests",
        json={
            "prompt": "5s lifestyle studio loop",
            "modality": "video",
            "request_kind": "generate",
            "preferred_engine": "human:jimeng-web",
            "preferred_model": "Seedance 2",
        },
    )
    assert req_resp.status_code == 200, req_resp.text
    req_id = req_resp.json()["request"]["id"]
    assert "Seedance 2" in req_resp.json()["request"]["handoff_packet"]["markdown"]

    up_mp4 = client.post(
        f"/runs/{run_id}/artifacts/upload",
        data={
            "fulfills_request_id": req_id,
            "modality": "video",
            "engine": "human:jimeng-web",
            "model_label": "Seedance 2",
            "prompt": "5s lifestyle studio loop",
        },
        files={"file": ("clip.mp4", b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom", "video/mp4")},
    )
    assert up_mp4.status_code == 200, up_mp4.text
    assert up_mp4.json()["fulfilled_request"]["status"] == "completed"

    buf = io.BytesIO()
    Image.new("RGB", (32, 32), (200, 80, 40)).save(buf, format="PNG")
    up_png = client.post(
        f"/runs/{run_id}/artifacts/upload",
        data={"modality": "image", "model_label": "Midjourney v7"},
        files={"file": ("hero.png", buf.getvalue(), "image/png")},
    )
    assert up_png.status_code == 200, up_png.text
    assert up_png.json()["modality"] == "image"

    up_mp3 = client.post(
        f"/runs/{run_id}/artifacts/upload",
        data={"modality": "audio", "model_label": "Suno v4.5"},
        files={"file": ("theme.mp3", b"ID3\x03\x00\x00\x00mock-audio", "audio/mpeg")},
    )
    assert up_mp3.status_code == 200, up_mp3.text
    assert up_mp3.json()["modality"] == "audio"

    # Cleanup engine
    del_resp = client.delete(f"/aigc/engines/{eng['id']}")
    assert del_resp.status_code == 200


def test_artifact_trust_voting_and_scorecard_aggregation(client, tmp_path: Path):
    task = _create_task(client, "Layer 3 Trust Scorecard")
    run_id = task["id"]

    buf = io.BytesIO()
    Image.new("RGB", (32, 32), (80, 180, 120)).save(buf, format="PNG")
    img_bytes = buf.getvalue()

    up1 = client.post(
        f"/runs/{run_id}/artifacts/upload",
        data={"modality": "image", "engine": "antigravity-native", "model_label": "Nano Banana Pro"},
        files={"file": ("shot1.png", img_bytes, "image/png")},
    )
    assert up1.status_code == 200, up1.text
    uri1 = up1.json()["uri"]

    up2 = client.post(
        f"/runs/{run_id}/artifacts/upload",
        data={"modality": "image", "engine": "antigravity-native", "model_label": "Nano Banana Pro"},
        files={"file": ("shot2.png", img_bytes, "image/png")},
    )
    assert up2.status_code == 200, up2.text
    uri2 = up2.json()["uri"]

    # Vote needs_redraw then toggle to approved on shot1, and needs_redraw on shot2
    v1 = client.post(
        f"/runs/{run_id}/artifacts/trust",
        json={"artifact_uri": uri1, "verdict": "needs_redraw"},
    )
    assert v1.status_code == 200, v1.text
    assert v1.json()["verdict"] == "needs_redraw"

    v1_flip = client.post(
        f"/runs/{run_id}/artifacts/trust",
        json={"artifact_uri": uri1, "verdict": "approved"},
    )
    assert v1_flip.status_code == 200, v1_flip.text
    assert v1_flip.json()["verdict"] == "approved"

    v2 = client.post(
        f"/runs/{run_id}/artifacts/trust",
        json={"artifact_uri": uri2, "verdict": "needs_redraw"},
    )
    assert v2.status_code == 200, v2.text

    # Confirm run media gallery exposes trust_status
    media_resp = client.get(f"/runs/{run_id}/media")
    assert media_resp.status_code == 200
    by_uri = {m["uri"]: m for m in media_resp.json()["media_previews"]}
    assert by_uri[uri1]["trust_status"] == "approved"
    assert by_uri[uri2]["trust_status"] == "needs_redraw"

    # Check REST scorecard
    card_resp = client.get("/aigc/trust-scorecard", params={"modality": "image"})
    assert card_resp.status_code == 200, card_resp.text
    rows = card_resp.json()["rows"]
    nano = next(r for r in rows if r["model_label"] == "Nano Banana Pro")
    assert nano["total_outputs"] >= 2
    assert nano["approved_count"] >= 1
    assert nano["needs_redraw_count"] >= 1
    assert nano["approval_rate"] == 50

    # Check MCP scorecard tool
    cfg = WorkbenchMcpConfig(actor="antigravity", root=tmp_path)
    mcp_res = call_tool(cfg, {}, "get_model_trust_scorecard", {"modality": "image"})
    mcp_payload = json.loads(mcp_res.content[0].text)
    assert mcp_payload["ok"] is True
    assert any(r["model_label"] == "Nano Banana Pro" for r in mcp_payload["rows"])


def test_layer4_and_layer5_legacy_adapters_pruned_and_worker_frozen(client, monkeypatch):
    from app.core.config import Settings

    monkeypatch.delenv("CRISPY_ENABLE_WORKER", raising=False)
    monkeypatch.delenv("CRISPY_ENABLE_RESEARCH_WORKER", raising=False)
    fresh_settings = Settings()
    assert fresh_settings.enable_worker is False
    assert fresh_settings.enable_research_worker is True

    health_resp = client.get("/queue/health")
    assert health_resp.status_code == 200, health_resp.text
    health = health_resp.json()
    assert health["status"] == "stopped"
    assert health["legacy_pipeline_frozen"] is True
    assert "ADR-0001" in (health.get("deprecation_notice") or "")

    repo_root = Path(__file__).resolve().parents[1]
    assert not (repo_root / "app" / "providers" / "media_gen.py").exists()
    assert not (repo_root / "app" / "services" / "capability_registry.py").exists()
    assert not (repo_root / "app" / "core" / "secrets.py").exists()

    task = _create_task(client, "Pruned Routes Check")
    assert client.get("/media-models").status_code == 404
    assert client.get("/media-routing-policy").status_code == 404
    assert client.post(f"/runs/{task['id']}/media/generate", json={"prompt": "test"}).status_code == 404
