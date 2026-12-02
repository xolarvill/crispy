from __future__ import annotations

import base64
import io
import json
import stat
from pathlib import Path
from typing import Any

import httpx
import pytest
from PIL import Image

from app.core.secrets import get_secret, resolve_api_key, secret_status, set_secret
from app.providers.media_gen import UniversalImageRequest, generate_image_with_profile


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


@pytest.fixture(autouse=True)
def isolated_secrets_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    secrets_path = tmp_path / "crispy-secrets.json"
    monkeypatch.setenv("CRISPY_SECRETS_FILE", str(secrets_path))
    return secrets_path


def test_local_secret_store_permissions_masking_and_env_fallback(isolated_secrets_file: Path, monkeypatch: pytest.MonkeyPatch):
    masked = set_secret("media_profile_1", "sk-test-secret-key-987654")
    assert masked == "sk-t…7654"
    assert isolated_secrets_file.exists()
    mode = stat.S_IMODE(isolated_secrets_file.stat().st_mode)
    assert mode == 0o600
    assert get_secret("media_profile_1") == "sk-test-secret-key-987654"

    status = secret_status(secret_ref="media_profile_1", api_key_env="CRISPY_API_KEY_TEST_IMG")
    assert status == {"configured": True, "source": "local_secret", "masked": "sk-t…7654"}

    monkeypatch.setenv("CRISPY_API_KEY_TEST_IMG", "sk-env-fallback-123456")
    assert resolve_api_key(secret_ref=None, api_key_env="CRISPY_API_KEY_TEST_IMG") == "sk-env-fallback-123456"
    env_status = secret_status(secret_ref=None, api_key_env="CRISPY_API_KEY_TEST_IMG")
    assert env_status == {"configured": True, "source": "env", "masked": "sk-e…3456"}


def test_media_profile_crud_never_leaks_plaintext_and_routes_correctly(client, isolated_secrets_file: Path):
    raw_key = "sk-super-secret-value-11223344"
    create_resp = client.post(
        "/media-models",
        json={
            "name": "CC Switch Proxy",
            "modality": "image",
            "tier": "external_gateway",
            "protocol": "openai_images",
            "provider_name": "cc-switch",
            "model_name": "gpt-image-1",
            "api_base_url": "http://127.0.0.1:4000/v1",
            "api_key": raw_key,
            "is_default": True,
        },
    )
    assert create_resp.status_code == 200, create_resp.text
    gw = create_resp.json()
    assert raw_key not in json.dumps(gw)
    assert gw["secret_status"] == {"configured": True, "source": "local_secret", "masked": "sk-s…3344"}
    assert gw["is_default"] is True

    builtin_resp = client.post(
        "/media-models",
        json={
            "name": "Gemini Native Studio",
            "modality": "image",
            "tier": "builtin",
            "protocol": "gemini_native",
            "provider_name": "google",
            "model_name": "gemini-2.5-flash-image",
            "api_key_env": "CRISPY_API_KEY_GEMINI",
            "is_default": True,
        },
    )
    assert builtin_resp.status_code == 200, builtin_resp.text
    bi = builtin_resp.json()
    assert bi["is_default"] is True

    listed = client.get("/media-models", params={"modality": "image"}).json()
    by_id = {row["id"]: row for row in listed}
    assert by_id[gw["id"]]["is_default"] is False
    assert by_id[bi["id"]]["is_default"] is True
    assert raw_key not in json.dumps(listed)

    policy = client.get("/media-routing-policy").json()
    assert policy["effective_mode"] == "auto"
    assert policy["backend_selected_profile"]["id"] == bi["id"]

    locked = client.patch(
        "/media-routing-policy",
        json={"modality": "image", "routing_mode": "locked_profile", "locked_profile_id": gw["id"]},
    ).json()
    assert locked["effective_mode"] == "locked_profile"
    assert locked["backend_selected_profile"]["id"] == gw["id"]
    assert "generate_image" in locked["agent_guidance"]

    run_id = _create_run(client, "OVERRIDE-RUN", creative_specs={"image_model_profile_id": bi["id"]})
    run_route = client.get("/media-routing-policy", params={"run_id": run_id}).json()
    assert run_route["run_override_profile"]["id"] == bi["id"]
    assert run_route["backend_selected_profile"]["id"] == bi["id"]

    del_resp = client.delete(f"/media-models/{gw['id']}")
    assert del_resp.status_code == 200
    assert get_secret(gw["secret_ref"]) is None
    reset_policy = client.get("/media-routing-policy").json()
    assert reset_policy["routing_mode"] == "auto"


def test_universal_adapter_supports_openai_and_gemini_protocols(monkeypatch: pytest.MonkeyPatch):
    png = _png_bytes((220, 60, 40))
    b64_png = base64.b64encode(png).decode("ascii")
    calls: list[dict[str, Any]] = []

    class FakeResponse:
        def __init__(self, status_code: int, payload: dict | bytes):
            self.status_code = status_code
            self._payload = payload
            self.headers = {"content-type": "image/png" if isinstance(payload, bytes) else "application/json"}
            self.text = "" if isinstance(payload, bytes) else json.dumps(payload)

        def json(self):
            return self._payload

        @property
        def content(self):
            return self._payload if isinstance(self._payload, bytes) else self.text.encode("utf-8")

        def raise_for_status(self):
            if self.status_code >= 400:
                raise httpx.HTTPStatusError("err", request=httpx.Request("GET", "http://test"), response=self)

    poll_counter = {"n": 0}

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, json=None, data=None, files=None, headers=None):
            calls.append({"method": "POST", "url": url, "json": json, "data": data, "files": bool(files), "headers": headers})
            if url.endswith("/images/edits"):
                return FakeResponse(200, {"model": "gpt-image-1", "data": [{"b64_json": b64_png}]})
            if url.endswith("/images/generations"):
                if json and json.get("model") == "async-model":
                    return FakeResponse(200, {"data": {"task_id": "t_123", "status": "pending"}})
                return FakeResponse(200, {"model": "gpt-image-1", "data": [{"b64_json": b64_png}]})
            if url.endswith("/chat/completions"):
                return FakeResponse(
                    200,
                    {
                        "model": "google/gemini-2.5-flash-image",
                        "choices": [
                            {
                                "message": {
                                    "role": "assistant",
                                    "content": [
                                        {"type": "text", "text": "Here is the render"},
                                        {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{b64_png}"}},
                                    ],
                                }
                            }
                        ],
                    },
                )
            if ":generateContent" in url:
                return FakeResponse(
                    200,
                    {
                        "candidates": [
                            {
                                "content": {
                                    "parts": [
                                        {"text": "Generated"},
                                        {"inlineData": {"mimeType": "image/png", "data": b64_png}},
                                    ]
                                }
                            }
                        ]
                    },
                )
            if ":predict" in url:
                return FakeResponse(
                    200,
                    {"predictions": [{"bytesBase64Encoded": b64_png, "mimeType": "image/png"}]},
                )
            return FakeResponse(404, {"error": "not found"})

        def get(self, url, headers=None):
            calls.append({"method": "GET", "url": url, "headers": headers})
            if "/tasks/t_123" in url:
                poll_counter["n"] += 1
                if poll_counter["n"] == 1:
                    return FakeResponse(200, {"data": {"task_id": "t_123", "status": "processing"}})
                return FakeResponse(
                    200,
                    {"data": {"task_id": "t_123", "status": "completed", "result": {"images": [{"url": ["https://cdn.test/out.png"]}]}}},
                )
            if url == "https://cdn.test/out.png":
                return FakeResponse(200, png)
            return FakeResponse(404, {})

    monkeypatch.setattr(httpx, "Client", FakeClient)

    # 1. OpenAI images generate + edits with reference
    out1 = generate_image_with_profile(
        protocol="openai_images",
        model_name="gpt-image-1",
        api_base_url="https://proxy.example/v1",
        api_key="sk-test",
        request=UniversalImageRequest(prompt="hero shot", model_name="gpt-image-1", size="1:1"),
    )
    assert out1.images[0][0] == png
    assert calls[-1]["url"] == "https://proxy.example/v1/images/generations"

    out1_edit = generate_image_with_profile(
        protocol="openai_images",
        model_name="gpt-image-1",
        api_base_url="https://proxy.example/v1",
        api_key="sk-test",
        request=UniversalImageRequest(
            prompt="edit hero",
            model_name="gpt-image-1",
            reference_images=[(png, "image/png", "ref.png")],
        ),
    )
    assert out1_edit.images[0][0] == png
    assert calls[-1]["url"] == "https://proxy.example/v1/images/edits"
    assert calls[-1]["files"] is True

    # 2. OpenAI chat completions multimodal image (relays / OpenRouter Gemini)
    out2 = generate_image_with_profile(
        protocol="openai_chat_image",
        model_name="google/gemini-2.5-flash-image",
        api_base_url="https://openrouter.ai/api/v1",
        api_key="sk-or",
        request=UniversalImageRequest(prompt="studio mug", model_name="google/gemini-2.5-flash-image", size="3:4"),
    )
    assert out2.images[0][0] == png
    assert out2.revised_prompt == "Here is the render"

    # 3. Gemini native generateContent + Imagen predict
    out3 = generate_image_with_profile(
        protocol="gemini_native",
        model_name="gemini-2.5-flash-image",
        api_base_url=None,
        api_key="AIza-test",
        request=UniversalImageRequest(
            prompt="warm table scene",
            model_name="gemini-2.5-flash-image",
            size="1024x1024",
            reference_images=[(png, "image/png", "ref.png")],
        ),
    )
    assert out3.images[0][0] == png
    assert calls[-1]["headers"]["x-goog-api-key"] == "AIza-test"
    assert calls[-1]["json"]["generationConfig"]["imageConfig"]["aspectRatio"] == "1:1"

    out3_imagen = generate_image_with_profile(
        protocol="gemini_native",
        model_name="imagen-3.0-generate-002",
        api_base_url=None,
        api_key="AIza-test",
        request=UniversalImageRequest(prompt="minimalist bottle", model_name="imagen-3.0-generate-002", size="9:16"),
    )
    assert out3_imagen.images[0][0] == png
    assert ":predict" in calls[-1]["url"]

    # 4. Async submit + poll
    out4 = generate_image_with_profile(
        protocol="async_openai_images",
        model_name="async-model",
        api_base_url="https://api.apimart.test/v1",
        api_key="sk-async",
        request=UniversalImageRequest(prompt="async shoe", model_name="async-model"),
        extra={"poll_interval_seconds": 0.01, "image_poll_max_wait_seconds": 2},
    )
    assert out4.images[0][0] == png


def test_ingest_provenance_and_redraw_assignment_and_override(client, tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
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

    # 2. Default redraw of harness-native image -> creates pending request assigned to original actor ('antigravity')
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

    # 3. Reassign to any actor so another agent can claim it
    reassign_resp = client.post(
        f"/generation-requests/{req['id']}/reassign",
        json={"allow_any_actor": True},
    )
    assert reassign_resp.status_code == 200
    assert reassign_resp.json()["request"]["allow_any_actor"] is True
    assert reassign_resp.json()["request"]["preferred_actor"] is None

    # Claim as codex
    claim_resp = client.post(
        f"/generation-requests/{req['id']}/claim",
        json={"actor": "codex"},
    )
    assert claim_resp.status_code == 200
    assert claim_resp.json()["status"] == "claimed"
    assert claim_resp.json()["claimed_by"] == "codex"

    # 4. Create a built-in profile and override a redraw request to run immediately with it
    prof = client.post(
        "/media-models",
        json={
            "name": "Builtin OpenAI",
            "tier": "builtin",
            "protocol": "openai_images",
            "provider_name": "openai",
            "model_name": "gpt-image-1",
            "api_base_url": "https://mock.openai.test/v1",
            "api_key": "sk-builtin-key-1234",
            "is_default": True,
        },
    ).json()

    from app.providers.media_gen import UniversalImageOutput

    monkeypatch.setattr(
        "app.services.media_generation.generate_image_with_profile",
        lambda **kwargs: UniversalImageOutput(images=[(_png_bytes((20, 180, 120)), "image/png")], model_used="gpt-image-1"),
    )

    override_resp = client.post(
        f"/generation-requests/{req['id']}/reassign",
        json={"target_profile_id": prof["id"]},
    )
    assert override_resp.status_code == 200, override_resp.text
    override_data = override_resp.json()
    assert override_data["request"]["status"] == "completed"
    builtin_uri = override_data["generated"]["uri"]
    assert override_data["generated"]["provenance"]["generation_tier"] == "builtin"
    assert override_data["generated"]["provenance"]["model_profile_id"] == prof["id"]

    # 5. Default redraw of a builtin-produced image -> runs immediately using its original profile
    auto_redraw = client.post(
        f"/runs/{run_id}/generation-requests",
        json={
            "prompt": "Try golden hour side lighting",
            "source_asset_uri": builtin_uri,
        },
    )
    assert auto_redraw.status_code == 200, auto_redraw.text
    auto_data = auto_redraw.json()
    assert auto_data["request"]["status"] == "completed"
    assert auto_data["generated"] is not None
    assert auto_data["generated"]["provenance"]["model_profile_id"] == prof["id"]
