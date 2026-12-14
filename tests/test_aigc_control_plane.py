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
