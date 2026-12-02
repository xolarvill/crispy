"""Universal AIGC image generation adapter for OpenAI and Gemini protocol families.

Supports:
- ``openai_images``: Standard OpenAI ``/images/generations`` and ``/images/edits``
  (also covers OpenAI-compatible gateways/managers such as CC Switch).
- ``openai_chat_image``: Multimodal ``/chat/completions`` image generation
  (used by relays and OpenRouter for Gemini / Nano Banana models).
- ``gemini_native``: Google Gemini ``generateContent`` (``responseModalities``)
  and Imagen ``predict`` endpoints using ``x-goog-api-key``.
- ``async_openai_images``: Async submit-and-poll ``/images/generations`` + task
  polling (APIMart / aggregator style).
"""
from __future__ import annotations

import base64
import json
import mimetypes
import re
import time
from dataclasses import dataclass, field
from typing import Any

import httpx

from app.providers.llm import ProviderRequestError

MEDIA_PROTOCOLS = (
    "openai_images",
    "openai_chat_image",
    "gemini_native",
    "async_openai_images",
)

_DATA_URI_RE = re.compile(r"data:(image/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)")
_MD_IMAGE_URL_RE = re.compile(r"!\[[^\]]*\]\((https?://[^)\s]+)\)")
_BARE_IMAGE_URL_RE = re.compile(r"(https?://[^\s<>'\"]+\.(?:png|jpe?g|webp|gif)(?:\?[^\s<>'\"]*)?)", re.IGNORECASE)

_GEMINI_ASPECT_RATIOS = ("1:1", "3:4", "4:3", "9:16", "16:9", "2:3", "3:2")
_RATIO_TO_OPENAI_SIZE = {
    "1:1": "1024x1024",
    "3:4": "1024x1536",
    "2:3": "1024x1536",
    "9:16": "1024x1536",
    "4:3": "1536x1024",
    "3:2": "1536x1024",
    "16:9": "1536x1024",
}


class MediaGenerationError(RuntimeError):
    """Structured failure raised by universal media adapters."""


@dataclass
class UniversalImageRequest:
    prompt: str
    model_name: str
    size: str | None = None
    n: int = 1
    reference_images: list[tuple[bytes, str, str]] = field(default_factory=list)
    reference_urls: list[str] = field(default_factory=list)
    extra: dict[str, Any] = field(default_factory=dict)


@dataclass
class UniversalImageOutput:
    images: list[tuple[bytes, str]]
    model_used: str
    revised_prompt: str | None = None
    raw_response: dict[str, Any] = field(default_factory=dict)


def default_base_url_for_protocol(protocol: str) -> str:
    if protocol == "gemini_native":
        return "https://generativelanguage.googleapis.com/v1beta"
    return "https://api.openai.com/v1"


def normalize_openai_size(size: str | None) -> str | None:
    clean = (size or "").strip()
    if not clean:
        return None
    if clean in _RATIO_TO_OPENAI_SIZE:
        return _RATIO_TO_OPENAI_SIZE[clean]
    return clean


def size_to_aspect_ratio(size: str | None) -> str | None:
    clean = (size or "").strip()
    if not clean:
        return None
    if clean in _GEMINI_ASPECT_RATIOS:
        return clean
    if "x" in clean.lower():
        parts = clean.lower().split("x", 1)
        try:
            w = float(parts[0])
            h = float(parts[1])
            if w > 0 and h > 0:
                ratio = w / h
                if abs(ratio - 1.0) < 0.08:
                    return "1:1"
                if abs(ratio - (9 / 16)) < 0.08:
                    return "9:16"
                if abs(ratio - (16 / 9)) < 0.08:
                    return "16:9"
                if abs(ratio - (3 / 4)) < 0.12:
                    return "3:4"
                if abs(ratio - (4 / 3)) < 0.12:
                    return "4:3"
                if abs(ratio - (2 / 3)) < 0.1:
                    return "2:3"
                if abs(ratio - (3 / 2)) < 0.1:
                    return "3:2"
                return "9:16" if ratio < 0.7 else ("3:4" if ratio < 1.0 else ("16:9" if ratio > 1.5 else "4:3"))
        except ValueError:
            return None
    return None


def _openai_endpoints(base_url: str, path: str) -> list[str]:
    normalized = "/" + path.strip("/")
    base = base_url.rstrip("/")
    candidates: list[str] = []
    if base.endswith(normalized):
        candidates.append(base)
    else:
        candidates.append(f"{base}{normalized}")
        if "/v1" not in base:
            candidates.append(f"{base}/v1{normalized}")
    deduped: list[str] = []
    for item in candidates:
        if item not in deduped:
            deduped.append(item)
    return deduped


def _gemini_endpoint(base_url: str, path: str) -> str:
    base = base_url.rstrip("/")
    clean_path = "/" + path.lstrip("/")
    if base.endswith("/v1beta") or base.endswith("/v1"):
        return f"{base}{clean_path}"
    return f"{base}/v1beta{clean_path}"


def _bearer_headers(api_key: str | None, *, json_content: bool = True) -> dict[str, str]:
    headers: dict[str, str] = {}
    if json_content:
        headers["Content-Type"] = "application/json"
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    return headers


def _decode_data_uri(uri: str) -> tuple[bytes, str] | None:
    match = _DATA_URI_RE.search(uri or "")
    if not match:
        return None
    mime = match.group(1).lower()
    raw_b64 = re.sub(r"\s+", "", match.group(2))
    return base64.b64decode(raw_b64), mime


def _fetch_url_bytes(url: str, *, timeout_seconds: float = 60.0) -> tuple[bytes, str]:
    with httpx.Client(timeout=timeout_seconds, follow_redirects=True) as client:
        resp = client.get(url)
        resp.raise_for_status()
        mime = (resp.headers.get("content-type") or "").split(";")[0].strip().lower()
        if not mime.startswith("image/"):
            guessed = mimetypes.guess_type(url.split("?")[0])[0]
            mime = guessed if guessed and guessed.startswith("image/") else "image/png"
        return resp.content, mime


def _post_json(
    candidates: list[str],
    payload: dict[str, Any],
    headers: dict[str, str],
    *,
    timeout_seconds: float = 90.0,
) -> dict[str, Any]:
    errors: list[dict[str, Any]] = []
    last_error: Exception | None = None
    with httpx.Client(timeout=timeout_seconds) as client:
        for idx, url in enumerate(candidates):
            try:
                response = client.post(url, json=payload, headers=headers)
            except httpx.HTTPError as exc:
                last_error = exc
                errors.append({"url": url, "error_type": type(exc).__name__, "message": str(exc)[:500]})
                continue
            if response.status_code in {404, 405} and idx < len(candidates) - 1:
                errors.append({"url": url, "status_code": response.status_code, "body": response.text[:500]})
                last_error = RuntimeError(f"{response.status_code} from {url}")
                continue
            if response.status_code >= 400:
                errors.append({"url": url, "status_code": response.status_code, "body": response.text[:500]})
                last_error = RuntimeError(f"HTTP {response.status_code} from {url}: {response.text[:300]}")
                continue
            data = response.json()
            if not isinstance(data, dict):
                raise MediaGenerationError(f"Unexpected JSON response type from {url}")
            return data
    if last_error:
        raise ProviderRequestError(f"Media request failed: {last_error}", errors) from last_error
    raise ProviderRequestError("No endpoint candidates for media request", errors)


def _extract_openai_image_rows(rows: Any, *, timeout_seconds: float = 60.0) -> tuple[list[tuple[bytes, str]], str | None]:
    if not isinstance(rows, list):
        return [], None
    images: list[tuple[bytes, str]] = []
    revised_prompt: str | None = None
    for row in rows:
        if not isinstance(row, dict):
            continue
        if not revised_prompt and isinstance(row.get("revised_prompt"), str) and row["revised_prompt"].strip():
            revised_prompt = row["revised_prompt"].strip()
        b64_val = row.get("b64_json") or row.get("b64")
        if isinstance(b64_val, str) and b64_val.strip():
            decoded = _decode_data_uri(b64_val)
            if decoded:
                images.append(decoded)
            else:
                mime = str(row.get("mime_type") or "image/png")
                images.append((base64.b64decode(b64_val.strip()), mime))
            continue
        url_val = row.get("url")
        if isinstance(url_val, str) and url_val.strip():
            decoded = _decode_data_uri(url_val)
            if decoded:
                images.append(decoded)
            else:
                images.append(_fetch_url_bytes(url_val.strip(), timeout_seconds=timeout_seconds))
    return images, revised_prompt


def _generate_openai_images(
    *,
    base_url: str,
    api_key: str,
    request: UniversalImageRequest,
    extra: dict[str, Any],
) -> UniversalImageOutput:
    timeout = float(extra.get("request_timeout_seconds") or 90)
    size = normalize_openai_size(request.size)

    # Prefer multipart /images/edits when local reference image bytes are attached,
    # unless the caller explicitly prefers JSON image_urls on /images/generations.
    ref_mode = str(extra.get("reference_mode") or "auto").lower()
    if request.reference_images and ref_mode != "json_image_urls":
        edit_candidates = _openai_endpoints(base_url, "/images/edits")
        form_data: dict[str, Any] = {
            "model": request.model_name,
            "prompt": request.prompt,
            "n": str(max(1, request.n)),
        }
        if size:
            form_data["size"] = size
        files_payload = []
        if len(request.reference_images) == 1:
            img_bytes, mime, fname = request.reference_images[0]
            files_payload.append(("image", (fname, img_bytes, mime)))
        else:
            for img_bytes, mime, fname in request.reference_images[:4]:
                files_payload.append(("image[]", (fname, img_bytes, mime)))

        edit_headers = _bearer_headers(api_key, json_content=False)
        fallback_to_generations = False
        with httpx.Client(timeout=timeout) as client:
            for idx, url in enumerate(edit_candidates):
                try:
                    resp = client.post(url, data=form_data, files=files_payload, headers=edit_headers)
                except httpx.HTTPError as exc:
                    if idx < len(edit_candidates) - 1:
                        continue
                    raise MediaGenerationError(f"OpenAI image edit request failed: {exc}") from exc
                if resp.status_code in {404, 405}:
                    if idx < len(edit_candidates) - 1:
                        continue
                    fallback_to_generations = True
                    break
                if resp.status_code >= 400:
                    raise MediaGenerationError(f"OpenAI image edit HTTP {resp.status_code}: {resp.text[:300]}")
                data = resp.json()
                images, revised = _extract_openai_image_rows(data.get("data"), timeout_seconds=timeout)
                if not images:
                    raise MediaGenerationError("OpenAI image edit returned no images")
                return UniversalImageOutput(
                    images=images,
                    model_used=str(data.get("model") or request.model_name),
                    revised_prompt=revised,
                    raw_response=data,
                )
        if not fallback_to_generations:
            raise MediaGenerationError("OpenAI image edit failed")

    payload: dict[str, Any] = {
        "model": request.model_name,
        "prompt": request.prompt,
        "n": max(1, request.n),
    }
    if size:
        payload["size"] = size
    if request.reference_urls:
        payload["image_urls"] = list(request.reference_urls)
    elif request.reference_images:
        payload["image_urls"] = [
            f"data:{mime};base64,{base64.b64encode(img_bytes).decode('ascii')}"
            for img_bytes, mime, _ in request.reference_images[:4]
        ]
    if isinstance(extra.get("image_payload"), dict):
        payload = {**extra["image_payload"], **payload}

    data = _post_json(
        _openai_endpoints(base_url, "/images/generations"),
        payload,
        _bearer_headers(api_key),
        timeout_seconds=timeout,
    )
    images, revised = _extract_openai_image_rows(data.get("data"), timeout_seconds=timeout)
    if not images:
        raise MediaGenerationError("OpenAI image generation returned no images")
    return UniversalImageOutput(
        images=images,
        model_used=str(data.get("model") or request.model_name),
        revised_prompt=revised,
        raw_response=data,
    )


def _generate_openai_chat_image(
    *,
    base_url: str,
    api_key: str,
    request: UniversalImageRequest,
    extra: dict[str, Any],
) -> UniversalImageOutput:
    timeout = float(extra.get("request_timeout_seconds") or 120)
    content_parts: list[dict[str, Any]] = [{"type": "text", "text": request.prompt}]
    for img_bytes, mime, _ in request.reference_images[:4]:
        b64 = base64.b64encode(img_bytes).decode("ascii")
        content_parts.append({"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}})
    for url in request.reference_urls[:4]:
        content_parts.append({"type": "image_url", "image_url": {"url": url}})

    messages: list[dict[str, Any]] = [
        {"role": "user", "content": content_parts if len(content_parts) > 1 else request.prompt}
    ]
    payload: dict[str, Any] = {
        "model": request.model_name,
        "messages": messages,
    }
    if extra.get("send_modalities", True):
        payload["modalities"] = ["image", "text"]
    aspect_ratio = size_to_aspect_ratio(request.size)
    if aspect_ratio and extra.get("send_image_config"):
        payload["image_config"] = {"aspect_ratio": aspect_ratio}
    if isinstance(extra.get("chat_payload"), dict):
        payload = {**payload, **extra["chat_payload"]}

    data = _post_json(
        _openai_endpoints(base_url, "/chat/completions"),
        payload,
        _bearer_headers(api_key),
        timeout_seconds=timeout,
    )

    images: list[tuple[bytes, str]] = []
    revised_parts: list[str] = []
    choices = data.get("choices") or []
    for choice in choices:
        if not isinstance(choice, dict):
            continue
        message = choice.get("message") or {}
        if not isinstance(message, dict):
            continue
        for img_entry in message.get("images") or []:
            if not isinstance(img_entry, dict):
                continue
            url_obj = img_entry.get("image_url") or img_entry
            url = url_obj.get("url") if isinstance(url_obj, dict) else None
            if isinstance(url, str) and url.strip():
                decoded = _decode_data_uri(url)
                images.append(decoded if decoded else _fetch_url_bytes(url.strip(), timeout_seconds=timeout))
        content = message.get("content")
        if isinstance(content, list):
            for block in content:
                if not isinstance(block, dict):
                    continue
                if block.get("type") == "text" and isinstance(block.get("text"), str):
                    revised_parts.append(block["text"].strip())
                elif block.get("type") in {"image_url", "output_image"}:
                    img_obj = block.get("image_url") or block
                    url = img_obj.get("url") if isinstance(img_obj, dict) else None
                    if isinstance(url, str) and url.strip():
                        decoded = _decode_data_uri(url)
                        images.append(decoded if decoded else _fetch_url_bytes(url.strip(), timeout_seconds=timeout))
                elif isinstance(block.get("inline_data"), dict):
                    inline = block["inline_data"]
                    b64_data = inline.get("data")
                    if isinstance(b64_data, str) and b64_data.strip():
                        images.append((base64.b64decode(b64_data), str(inline.get("mime_type") or "image/png")))
        elif isinstance(content, str) and content.strip():
            for match in _DATA_URI_RE.finditer(content):
                mime = match.group(1).lower()
                raw_b64 = re.sub(r"\s+", "", match.group(2))
                images.append((base64.b64decode(raw_b64), mime))
            if not images:
                for match in _MD_IMAGE_URL_RE.finditer(content):
                    images.append(_fetch_url_bytes(match.group(1), timeout_seconds=timeout))
            if not images:
                for match in _BARE_IMAGE_URL_RE.finditer(content):
                    images.append(_fetch_url_bytes(match.group(1), timeout_seconds=timeout))
            if not images:
                revised_parts.append(content.strip())

    if not images:
        raise MediaGenerationError("OpenAI chat completion returned no image content")
    return UniversalImageOutput(
        images=images,
        model_used=str(data.get("model") or request.model_name),
        revised_prompt="\n".join(p for p in revised_parts if p) or None,
        raw_response=data,
    )


def _generate_gemini_native(
    *,
    base_url: str,
    api_key: str,
    request: UniversalImageRequest,
    extra: dict[str, Any],
) -> UniversalImageOutput:
    timeout = float(extra.get("request_timeout_seconds") or 120)
    headers = {
        "Content-Type": "application/json",
        "x-goog-api-key": api_key,
    }
    model_id = request.model_name.strip()
    if model_id.startswith("models/"):
        model_id = model_id.removeprefix("models/")

    aspect_ratio = size_to_aspect_ratio(request.size)

    if model_id.lower().startswith("imagen-"):
        url = _gemini_endpoint(base_url, f"/models/{model_id}:predict")
        params: dict[str, Any] = {"sampleCount": max(1, request.n)}
        if aspect_ratio:
            params["aspectRatio"] = aspect_ratio
        payload: dict[str, Any] = {
            "instances": [{"prompt": request.prompt}],
            "parameters": params,
        }
        with httpx.Client(timeout=timeout) as client:
            resp = client.post(url, json=payload, headers=headers)
            if resp.status_code >= 400:
                raise MediaGenerationError(f"Gemini Imagen HTTP {resp.status_code}: {resp.text[:300]}")
            data = resp.json()
        images: list[tuple[bytes, str]] = []
        for pred in data.get("predictions") or []:
            if not isinstance(pred, dict):
                continue
            b64 = pred.get("bytesBase64Encoded")
            if isinstance(b64, str) and b64.strip():
                images.append((base64.b64decode(b64), str(pred.get("mimeType") or "image/png")))
        if not images:
            raise MediaGenerationError("Gemini Imagen returned no predictions")
        return UniversalImageOutput(images=images, model_used=model_id, raw_response=data)

    url = _gemini_endpoint(base_url, f"/models/{model_id}:generateContent")
    parts: list[dict[str, Any]] = [{"text": request.prompt}]
    for img_bytes, mime, _ in request.reference_images[:4]:
        parts.append(
            {
                "inlineData": {
                    "mimeType": mime,
                    "data": base64.b64encode(img_bytes).decode("ascii"),
                }
            }
        )
    generation_config: dict[str, Any] = {"responseModalities": ["IMAGE", "TEXT"]}
    if aspect_ratio:
        generation_config["imageConfig"] = {"aspectRatio": aspect_ratio}
    if isinstance(extra.get("generation_config"), dict):
        generation_config = {**generation_config, **extra["generation_config"]}

    payload = {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": generation_config,
    }
    with httpx.Client(timeout=timeout) as client:
        resp = client.post(url, json=payload, headers=headers)
        if resp.status_code >= 400:
            raise MediaGenerationError(f"Gemini generateContent HTTP {resp.status_code}: {resp.text[:300]}")
        data = resp.json()

    images = []
    text_parts: list[str] = []
    for cand in data.get("candidates") or []:
        if not isinstance(cand, dict):
            continue
        content = cand.get("content") or {}
        for part in content.get("parts") or []:
            if not isinstance(part, dict):
                continue
            inline = part.get("inlineData") or part.get("inline_data")
            if isinstance(inline, dict):
                b64_val = inline.get("data")
                if isinstance(b64_val, str) and b64_val.strip():
                    mime = str(inline.get("mimeType") or inline.get("mime_type") or "image/png")
                    images.append((base64.b64decode(b64_val), mime))
            if isinstance(part.get("text"), str) and part["text"].strip():
                text_parts.append(part["text"].strip())
    if not images:
        raise MediaGenerationError("Gemini generateContent returned no image parts")
    return UniversalImageOutput(
        images=images,
        model_used=model_id,
        revised_prompt="\n".join(text_parts) or None,
        raw_response=data,
    )


def _extract_task_id(payload: dict[str, Any]) -> str | None:
    data = payload.get("data")
    if isinstance(data, list) and data and isinstance(data[0], dict):
        tid = data[0].get("task_id") or data[0].get("id")
        if isinstance(tid, str) and tid:
            return tid
    if isinstance(data, dict):
        tid = data.get("task_id") or data.get("id")
        if isinstance(tid, str) and tid:
            return tid
    tid = payload.get("task_id") or payload.get("id")
    return tid if isinstance(tid, str) and tid else None


def _extract_async_rows(payload: dict[str, Any]) -> list[dict[str, Any]]:
    data = payload.get("data")
    if isinstance(data, list):
        return [row for row in data if isinstance(row, dict)]
    if isinstance(data, dict):
        result = data.get("result")
        if isinstance(result, dict):
            nested_images = result.get("images") or result.get("data")
            if isinstance(nested_images, list):
                rows: list[dict[str, Any]] = []
                for item in nested_images:
                    if isinstance(item, dict):
                        if isinstance(item.get("url"), list):
                            for u in item["url"]:
                                rows.append({"url": u})
                        else:
                            rows.append(item)
                    elif isinstance(item, str):
                        rows.append({"url": item})
                return rows
        if data.get("url") or data.get("b64_json"):
            return [data]
    return []


def _generate_async_openai_images(
    *,
    base_url: str,
    api_key: str,
    request: UniversalImageRequest,
    extra: dict[str, Any],
) -> UniversalImageOutput:
    timeout = float(extra.get("request_timeout_seconds") or 90)
    size = normalize_openai_size(request.size)
    payload: dict[str, Any] = {
        "model": request.model_name,
        "prompt": request.prompt,
        "n": max(1, request.n),
    }
    if size:
        payload["size"] = size
    if request.reference_urls:
        payload["image_urls"] = list(request.reference_urls)
    elif request.reference_images:
        payload["image_urls"] = [
            f"data:{mime};base64,{base64.b64encode(img_bytes).decode('ascii')}"
            for img_bytes, mime, _ in request.reference_images[:4]
        ]
    if isinstance(extra.get("image_payload"), dict):
        payload = {**extra["image_payload"], **payload}

    data = _post_json(
        _openai_endpoints(base_url, "/images/generations"),
        payload,
        _bearer_headers(api_key),
        timeout_seconds=timeout,
    )
    rows = _extract_async_rows(data)
    images, revised = _extract_openai_image_rows(rows, timeout_seconds=timeout)
    if images:
        return UniversalImageOutput(
            images=images,
            model_used=str(data.get("model") or request.model_name),
            revised_prompt=revised,
            raw_response=data,
        )

    task_id = _extract_task_id(data)
    if not task_id:
        raise MediaGenerationError("Async image endpoint returned neither image data nor task_id")

    poll_candidates = _openai_endpoints(base_url, f"/tasks/{task_id}") + _openai_endpoints(
        base_url, f"/images/generations/{task_id}"
    )
    max_wait = float(extra.get("image_poll_max_wait_seconds") or 180)
    poll_interval = float(extra.get("poll_interval_seconds") or 2.0)
    deadline = time.time() + max_wait
    headers = _bearer_headers(api_key)
    last_payload = data
    while True:
        with httpx.Client(timeout=timeout) as client:
            for url in poll_candidates:
                try:
                    resp = client.get(url, headers=headers)
                except httpx.HTTPError:
                    continue
                if resp.status_code in {404, 405}:
                    continue
                if resp.status_code >= 400:
                    raise MediaGenerationError(f"Async poll HTTP {resp.status_code}: {resp.text[:300]}")
                polled = resp.json()
                if not isinstance(polled, dict):
                    continue
                last_payload = polled
                polled_rows = _extract_async_rows(polled)
                polled_images, polled_revised = _extract_openai_image_rows(polled_rows, timeout_seconds=timeout)
                if polled_images:
                    return UniversalImageOutput(
                        images=polled_images,
                        model_used=str(polled.get("model") or request.model_name),
                        revised_prompt=polled_revised,
                        raw_response=polled,
                    )
                nested = polled.get("data") if isinstance(polled.get("data"), dict) else {}
                status = str((nested or {}).get("status") or polled.get("status") or "").lower()
                if status in {"failed", "cancelled", "canceled", "error"}:
                    raise MediaGenerationError(f"Async image task {task_id} ended with status '{status}'")
                break
        if time.time() >= deadline:
            raise MediaGenerationError(f"Async image task {task_id} timed out after {max_wait:.0f}s")
        time.sleep(poll_interval)


def generate_image_with_profile(
    *,
    protocol: str,
    model_name: str,
    api_base_url: str | None,
    api_key: str | None,
    request: UniversalImageRequest,
    extra: dict[str, Any] | None = None,
) -> UniversalImageOutput:
    if not (api_key or "").strip():
        raise MediaGenerationError("API key is required for media generation")
    base_url = (api_base_url or "").strip() or default_base_url_for_protocol(protocol)
    merged_extra = dict(extra or {})

    if protocol == "openai_images":
        return _generate_openai_images(base_url=base_url, api_key=api_key, request=request, extra=merged_extra)
    if protocol == "openai_chat_image":
        return _generate_openai_chat_image(base_url=base_url, api_key=api_key, request=request, extra=merged_extra)
    if protocol == "gemini_native":
        return _generate_gemini_native(base_url=base_url, api_key=api_key, request=request, extra=merged_extra)
    if protocol == "async_openai_images":
        return _generate_async_openai_images(base_url=base_url, api_key=api_key, request=request, extra=merged_extra)
    raise MediaGenerationError(f"Unsupported media protocol: {protocol}")


def test_profile_connection(
    *,
    protocol: str,
    model_name: str,
    api_base_url: str | None,
    api_key: str | None,
    extra: dict[str, Any] | None = None,
    run_sample: bool = False,
) -> dict[str, Any]:
    if not (api_key or "").strip():
        return {
            "ok": False,
            "status_code": None,
            "latency_ms": 0,
            "detail": "API key is not configured",
            "model_found": None,
        }
    base_url = (api_base_url or "").strip() or default_base_url_for_protocol(protocol)
    started = time.monotonic()

    if run_sample:
        try:
            output = generate_image_with_profile(
                protocol=protocol,
                model_name=model_name,
                api_base_url=base_url,
                api_key=api_key,
                request=UniversalImageRequest(
                    prompt="A clean studio product photo of a minimal ceramic mug on a warm neutral surface",
                    model_name=model_name,
                    size="1:1" if protocol == "gemini_native" else "1024x1024",
                    n=1,
                ),
                extra=extra,
            )
            elapsed = int((time.monotonic() - started) * 1000)
            first_bytes, first_mime = output.images[0]
            return {
                "ok": True,
                "status_code": 200,
                "latency_ms": elapsed,
                "detail": f"Sample image generated ({len(first_bytes)} bytes, {first_mime})",
                "model_found": True,
                "sample_bytes": len(first_bytes),
                "sample_mime": first_mime,
            }
        except Exception as exc:
            elapsed = int((time.monotonic() - started) * 1000)
            return {
                "ok": False,
                "status_code": None,
                "latency_ms": elapsed,
                "detail": str(exc),
                "model_found": None,
            }

    try:
        with httpx.Client(timeout=20.0) as client:
            if protocol == "gemini_native":
                model_id = model_name.strip().removeprefix("models/")
                url = _gemini_endpoint(base_url, f"/models/{model_id}")
                resp = client.get(url, headers={"x-goog-api-key": api_key})
                elapsed = int((time.monotonic() - started) * 1000)
                if resp.status_code < 400:
                    return {
                        "ok": True,
                        "status_code": resp.status_code,
                        "latency_ms": elapsed,
                        "detail": f"Gemini model '{model_id}' reachable",
                        "model_found": True,
                    }
                return {
                    "ok": False,
                    "status_code": resp.status_code,
                    "latency_ms": elapsed,
                    "detail": f"HTTP {resp.status_code}: {resp.text[:200]}",
                    "model_found": False if resp.status_code == 404 else None,
                }

            candidates = _openai_endpoints(base_url, "/models")
            last_resp: httpx.Response | None = None
            for url in candidates:
                resp = client.get(url, headers=_bearer_headers(api_key, json_content=False))
                last_resp = resp
                if resp.status_code in {404, 405}:
                    continue
                break
            elapsed = int((time.monotonic() - started) * 1000)
            if last_resp is None:
                return {
                    "ok": False,
                    "status_code": None,
                    "latency_ms": elapsed,
                    "detail": "No models endpoint reachable",
                    "model_found": None,
                }
            if last_resp.status_code < 400:
                model_found: bool | None = None
                try:
                    data = last_resp.json()
                    ids = {
                        str(item.get("id"))
                        for item in (data.get("data") or [])
                        if isinstance(item, dict) and item.get("id")
                    }
                    if ids:
                        model_found = model_name in ids
                except Exception:
                    pass
                detail = (
                    f"Endpoint reachable; model '{model_name}' found"
                    if model_found is True
                    else (
                        f"Endpoint reachable (model '{model_name}' not in /models list; some gateways omit it)"
                        if model_found is False
                        else "Endpoint reachable"
                    )
                )
                return {
                    "ok": True,
                    "status_code": last_resp.status_code,
                    "latency_ms": elapsed,
                    "detail": detail,
                    "model_found": model_found,
                }
            return {
                "ok": False,
                "status_code": last_resp.status_code,
                "latency_ms": elapsed,
                "detail": f"HTTP {last_resp.status_code}: {last_resp.text[:200]}",
                "model_found": None,
            }
    except Exception as exc:
        elapsed = int((time.monotonic() - started) * 1000)
        return {
            "ok": False,
            "status_code": None,
            "latency_ms": elapsed,
            "detail": str(exc),
            "model_found": None,
        }
