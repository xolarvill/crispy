from __future__ import annotations

from pathlib import Path

import httpx

from app.core.config import get_settings
from app.services import inspirations as inspirations_service

_SAMPLE_SEEDS = (
    {
        "seed_key": "sample_detail",
        "title": "材质特写 · 局部摄影",
        "media_type": "image",
        "media_url": "/robe.jpg",
        "poster_url": "",
        "prompt": "素色陶杯材质细节图，低对比邻近色背景",
        "category": "材质细节",
        "tags": ["微距", "釉面质感"],
        "credit_name": "crispy 内置库",
        "credit_url": "",
        "notes": "局部摄影 · 呈现触感与工艺细节。",
        "sort_order": 10,
    },
    {
        "seed_key": "sample_illustration",
        "title": "叙事插画 · 木刻版画风",
        "media_type": "image",
        "media_url": "/dress.jpg",
        "poster_url": "",
        "prompt": "雨后街角面馆竖幅木刻版画，比例尺度明确",
        "category": "插画风格",
        "tags": ["木刻版画", "故事感"],
        "credit_name": "crispy 内置库",
        "credit_url": "",
        "notes": "生活方式 · 交代空间与比例尺度。",
        "sort_order": 20,
    },
)


def test_empty_default_catalog_and_seeded_filtering(client, monkeypatch):
    # Fresh DB starts empty now that legacy placeholders were cleared
    empty = client.get("/inspirations")
    assert empty.status_code == 200
    assert empty.json()["total"] == 0
    assert empty.json()["items"] == []

    # When developer seeds are configured, seeding runs once and supports filtering
    monkeypatch.setattr(inspirations_service, "DEFAULT_INSPIRATIONS", _SAMPLE_SEEDS)

    first = client.get("/inspirations")
    assert first.status_code == 200
    body = first.json()
    assert body["total"] == 2
    assert len(body["items"]) == 2
    assert body["has_customized_defaults"] is False
    assert "材质细节" in body["categories"]
    assert all(item["is_default"] is True for item in body["items"])

    # Second call should be idempotent
    second = client.get("/inspirations")
    assert second.status_code == 200
    assert second.json()["total"] == 2

    # Filter by category
    by_cat = client.get("/inspirations", params={"category": "材质细节"})
    assert by_cat.status_code == 200
    assert len(by_cat.json()["items"]) == 1
    assert by_cat.json()["items"][0]["seed_key"] == "sample_detail"

    # Filter by query across prompt, tags, credit_name, notes
    by_prompt = client.get("/inspirations", params={"q": "木刻版画"})
    assert by_prompt.status_code == 200
    assert len(by_prompt.json()["items"]) == 1
    assert by_prompt.json()["items"][0]["seed_key"] == "sample_illustration"

    by_note = client.get("/inspirations", params={"q": "比例尺度"})
    assert by_note.status_code == 200
    assert len(by_note.json()["items"]) == 1
    assert by_note.json()["items"][0]["seed_key"] == "sample_illustration"

    by_credit = client.get("/inspirations", params={"q": "crispy 内置库"})
    assert by_credit.status_code == 200
    assert len(by_credit.json()["items"]) == 2

    # Filter by media_type
    videos = client.get("/inspirations", params={"media_type": "video"})
    assert videos.status_code == 200
    assert videos.json()["items"] == []


def test_crud_custom_items_and_upload_cleanup(client, monkeypatch, tmp_path):
    assets_dir = tmp_path / "assets"
    monkeypatch.setattr(get_settings(), "assets_dir", assets_dir)

    # Upload PNG image
    png_bytes = b"\x89PNG\r\n\x1a\nfake-png-content"
    up_img = client.post(
        "/inspirations/upload",
        files={"file": ("hero.png", png_bytes, "image/png")},
    )
    assert up_img.status_code == 200
    img_payload = up_img.json()
    assert img_payload["media_type"] == "image"
    assert img_payload["size_bytes"] == len(png_bytes)

    # Verify /media?path=... serves the uploaded image
    served_img = client.get("/media", params={"path": img_payload["media_url"]})
    assert served_img.status_code == 200
    assert served_img.content == png_bytes

    # Upload MP4 video
    mp4_bytes = b"\x00\x00\x00\x18ftypmp42fake-mp4"
    up_vid = client.post(
        "/inspirations/upload",
        files={"file": ("clip.mp4", mp4_bytes, "video/mp4")},
    )
    assert up_vid.status_code == 200
    vid_payload = up_vid.json()
    assert vid_payload["media_type"] == "video"

    served_vid = client.get("/media", params={"path": vid_payload["media_url"]})
    assert served_vid.status_code == 200
    assert served_vid.content == mp4_bytes

    # Create custom image & video items
    created_img = client.post(
        "/inspirations",
        json={
            "title": "极简大理石静物",
            "media_type": "image",
            "media_url": img_payload["media_url"],
            "prompt": "大理石台面静物摄影，柔和自然侧光",
            "category": "静物摆拍",
            "tags": ["极简", "大理石", "极简"],
            "credit_name": "Studio Alpha",
            "credit_url": "https://example.com/studio-alpha",
            "notes": "适合护肤品主图",
        },
    )
    assert created_img.status_code == 201
    img_item = created_img.json()
    assert img_item["is_default"] is False
    assert img_item["tags"] == ["极简", "大理石"]

    created_vid = client.post(
        "/inspirations",
        json={
            "title": "开箱动效参考",
            "media_type": "video",
            "media_url": vid_payload["media_url"],
            "poster_url": img_payload["media_url"],
            "prompt": "俯拍开箱慢动作，暖色调桌面",
            "category": "视频灵感",
            "tags": ["开箱", "俯拍"],
            "credit_name": "Creator B",
            "credit_url": "https://example.com/creator-b",
            "notes": "前3秒黄金钩子",
        },
    )
    assert created_vid.status_code == 201
    vid_item = created_vid.json()

    # Filter by video
    videos = client.get("/inspirations", params={"media_type": "video"})
    assert videos.status_code == 200
    assert [row["id"] for row in videos.json()["items"]] == [vid_item["id"]]

    # Update custom item
    patched = client.patch(
        f"/inspirations/{img_item['id']}",
        json={"title": "极简大理石静物 v2", "tags": ["静物", "高奢"]},
    )
    assert patched.status_code == 200
    assert patched.json()["title"] == "极简大理石静物 v2"
    assert patched.json()["tags"] == ["静物", "高奢"]

    # Delete custom video item removes its unreferenced local video file, but keeps poster still referenced by img_item
    deleted_vid = client.delete(f"/inspirations/{vid_item['id']}")
    assert deleted_vid.status_code == 200
    assert deleted_vid.json()["soft_hidden"] is False
    assert not Path(vid_payload["media_url"]).exists()
    assert Path(img_payload["media_url"]).exists()

    # Now delete custom image item -> removes remaining image file
    deleted_img = client.delete(f"/inspirations/{img_item['id']}")
    assert deleted_img.status_code == 200
    assert not Path(img_payload["media_url"]).exists()


def test_default_items_edit_soft_hide_and_reset(client, monkeypatch):
    monkeypatch.setattr(inspirations_service, "DEFAULT_INSPIRATIONS", _SAMPLE_SEEDS)
    initial = client.get("/inspirations").json()
    first_default = initial["items"][0]
    second_default = initial["items"][1]

    # Add a custom item that must survive reset-defaults
    custom = client.post(
        "/inspirations",
        json={
            "title": "自定义保留项",
            "media_type": "image",
            "media_url": "/dress.jpg",
            "prompt": "自定义提示词内容",
            "category": "自定义分类",
            "tags": ["保留"],
        },
    ).json()

    # Edit first default -> is_customized=True
    edited = client.patch(
        f"/inspirations/{first_default['id']}",
        json={"title": "改写后的默认项", "prompt": "改写后的提示词"},
    )
    assert edited.status_code == 200
    assert edited.json()["is_customized"] is True

    # Delete second default -> soft-hidden
    hidden = client.delete(f"/inspirations/{second_default['id']}")
    assert hidden.status_code == 200
    assert hidden.json()["soft_hidden"] is True

    # Subsequent GET does not resurrect deleted default
    after = client.get("/inspirations").json()
    assert after["has_customized_defaults"] is True
    ids = {row["id"] for row in after["items"]}
    assert second_default["id"] not in ids
    assert custom["id"] in ids
    assert after["total"] == 2  # 1 visible default + 1 custom

    # Reset defaults restores edited & hidden defaults while keeping custom item
    reset = client.post("/inspirations/reset-defaults")
    assert reset.status_code == 200
    reset_body = reset.json()
    assert reset_body["has_customized_defaults"] is False
    assert reset_body["total"] == 3  # 2 defaults + 1 custom
    restored_first = next(row for row in reset_body["items"] if row["id"] == first_default["id"])
    restored_second = next(row for row in reset_body["items"] if row["id"] == second_default["id"])
    assert restored_first["title"] == first_default["title"]
    assert restored_first["is_customized"] is False
    assert restored_second["is_hidden"] is False
    assert any(row["id"] == custom["id"] for row in reset_body["items"])


def test_rejects_unsafe_urls_and_invalid_uploads(client, monkeypatch, tmp_path):
    monkeypatch.setattr(get_settings(), "assets_dir", tmp_path / "assets")

    bad_credit = client.post(
        "/inspirations",
        json={
            "title": "bad link",
            "media_type": "image",
            "media_url": "/dress.jpg",
            "prompt": "some prompt",
            "category": "商品主图",
            "credit_url": "javascript:alert(1)",
        },
    )
    assert bad_credit.status_code == 400

    bad_media = client.post(
        "/inspirations",
        json={
            "title": "bad media",
            "media_type": "image",
            "media_url": "data:text/html,<script>alert(1)</script>",
            "prompt": "some prompt",
            "category": "商品主图",
        },
    )
    assert bad_media.status_code == 400

    for filename, ctype in [("malware.exe", "application/octet-stream"), ("vector.svg", "image/svg+xml")]:
        bad_upload = client.post(
            "/inspirations/upload",
            files={"file": (filename, b"payload", ctype)},
        )
        assert bad_upload.status_code == 400

    empty_upload = client.post(
        "/inspirations/upload",
        files={"file": ("empty.png", b"", "image/png")},
    )
    assert empty_upload.status_code == 400


def test_visual_only_inspiration_without_prompt_can_be_created_and_filled_later(client):
    created = client.post(
        "/inspirations",
        json={
            "title": "A24 电影海报视觉参考",
            "media_type": "image",
            "media_url": "/dress.jpg",
            "category": "海报参考",
            "tags": ["电影海报", "排版"],
            "credit_name": "Studio Poster",
            "credit_url": "https://example.com/poster",
        },
    )
    assert created.status_code == 201
    item = created.json()
    assert item["prompt"] == ""

    # Summarized prompt added later via PATCH
    filled = client.patch(
        f"/inspirations/{item['id']}",
        json={"prompt": "Minimalist A24 film poster, high-contrast serif title at top"},
    )
    assert filled.status_code == 200
    assert filled.json()["prompt"] == "Minimalist A24 film poster, high-contrast serif title at top"

    # Prompt can also be cleared back to empty
    cleared = client.patch(
        f"/inspirations/{item['id']}",
        json={"prompt": ""},
    )
    assert cleared.status_code == 200
    assert cleared.json()["prompt"] == ""


def test_multi_media_inspiration_crud_filter_and_cleanup(client, monkeypatch, tmp_path):
    assets_dir = tmp_path / "assets"
    monkeypatch.setattr(get_settings(), "assets_dir", assets_dir)

    up1 = client.post("/inspirations/upload", files={"file": ("shot1.png", b"\x89PNG\r\n\x1a\n1", "image/png")}).json()
    up2 = client.post("/inspirations/upload", files={"file": ("shot2.png", b"\x89PNG\r\n\x1a\n2", "image/png")}).json()
    up3 = client.post("/inspirations/upload", files={"file": ("shot3.mp4", b"\x00\x00\x00\x18ftypmp42", "video/mp4")}).json()

    created = client.post(
        "/inspirations",
        json={
            "title": "多角度产品大片",
            "prompt": "Minimalist studio lighting, 3 shots",
            "media_items": [
                {"media_type": "image", "media_url": up1["media_url"]},
                {"media_type": "image", "media_url": up2["media_url"]},
                {"media_type": "video", "media_url": up3["media_url"], "poster_url": up1["media_url"]},
            ],
            "category": "多图合集",
            "tags": ["多图", "混合媒体"],
        },
    )
    assert created.status_code == 201
    item = created.json()
    assert item["media_count"] == 3
    assert len(item["media_items"]) == 3
    assert item["media_url"] == up1["media_url"]
    assert item["media_type"] == "image"

    # Second card sharing up1 so deleting first card must keep up1
    shared = client.post(
        "/inspirations",
        json={
            "title": "复用首图卡片",
            "media_items": [{"media_type": "image", "media_url": up1["media_url"]}],
            "category": "多图合集",
        },
    ).json()

    # Mixed card should appear in BOTH image and video filters
    imgs = client.get("/inspirations", params={"media_type": "image"}).json()["items"]
    vids = client.get("/inspirations", params={"media_type": "video"}).json()["items"]
    assert any(r["id"] == item["id"] for r in imgs)
    assert [r["id"] for r in vids] == [item["id"]]

    # Update media_items order
    patched = client.patch(
        f"/inspirations/{item['id']}",
        json={
            "media_items": [
                {"media_type": "image", "media_url": up2["media_url"]},
                {"media_type": "video", "media_url": up3["media_url"], "poster_url": up1["media_url"]},
            ]
        },
    )
    assert patched.status_code == 200
    assert patched.json()["media_count"] == 2
    assert patched.json()["media_url"] == up2["media_url"]

    # Deleting first card cleans up up2 & up3, keeps up1 because shared card still references it
    assert client.delete(f"/inspirations/{item['id']}").status_code == 200
    assert not Path(up2["media_url"]).exists()
    assert not Path(up3["media_url"]).exists()
    assert Path(up1["media_url"]).exists()

    assert client.delete(f"/inspirations/{shared['id']}").status_code == 200
    assert not Path(up1["media_url"]).exists()


def test_batch_create_dedup_and_error_handling(client, monkeypatch, tmp_path):
    assets_dir = tmp_path / "assets"
    monkeypatch.setattr(get_settings(), "assets_dir", assets_dir)

    local_img = tmp_path / "batch_a.png"
    local_img.write_bytes(b"\x89PNG\r\n\x1a\nbatch-a")
    local_img_b = tmp_path / "batch_b.png"
    local_img_b.write_bytes(b"\x89PNG\r\n\x1a\nbatch-b")

    # Seed one existing X inspiration to verify DB-level canonical dedup
    existing = client.post(
        "/inspirations",
        json={
            "title": "Existing X ref",
            "media_type": "image",
            "media_url": "/dress.jpg",
            "category": "editorial",
            "credit_url": "https://x.com/studio/status/1001",
        },
    )
    assert existing.status_code == 201

    # Batch with: valid item, DB duplicate (with tracking query), in-batch duplicate, and invalid item
    resp = client.post(
        "/inspirations/batch",
        json={
            "skip_duplicates": True,
            "continue_on_error": True,
            "request_delay_ms": 0,
            "items": [
                {
                    "title": "Batch item A",
                    "local_path": str(local_img),
                    "category": "editorial",
                    "tags": ["minimal"],
                    "credit_url": "https://x.com/artist/status/2002?s=20&t=abc",
                },
                {
                    "title": "DB dup",
                    "local_path": str(local_img_b),
                    "credit_url": "https://twitter.com/studio/status/1001?s=20",
                },
                {
                    "title": "In-batch dup",
                    "local_path": str(local_img_b),
                    "credit_url": "https://x.com/artist/status/2002?foo=bar",
                },
                {
                    "title": "",
                    "media_url": "/dress.jpg",
                },
            ],
        },
    )
    assert resp.status_code == 201
    data = resp.json()
    assert data["summary"]["requested"] == 4
    assert data["summary"]["created_count"] == 1
    assert data["summary"]["skipped_count"] == 2
    assert data["summary"]["error_count"] == 1
    assert data["summary"]["media_downloaded_count"] == 1
    assert {s["reason"] for s in data["skipped"]} == {"duplicate_existing", "duplicate_in_batch"}
    assert data["created"][0]["title"] == "Batch item A"
    saved_path = Path(data["created"][0]["media_url"])
    assert saved_path.exists()

    # Strict mode (continue_on_error=False) rolls back DB inserts and cleans up newly saved files
    before_files = set((assets_dir / "inspirations").glob("*"))
    strict_resp = client.post(
        "/inspirations/batch",
        json={
            "continue_on_error": False,
            "request_delay_ms": 0,
            "items": [
                {
                    "title": "Should roll back",
                    "local_path": str(local_img_b),
                    "credit_url": "https://x.com/other/status/3003",
                },
                {
                    "title": "Invalid URL",
                    "media_url": "javascript:alert(1)",
                },
            ],
        },
    )
    assert strict_resp.status_code == 400
    after_files = set((assets_dir / "inspirations").glob("*"))
    assert after_files == before_files
    all_items = client.get("/inspirations").json()["items"]
    assert not any(row["title"] == "Should roll back" for row in all_items)


def test_remote_download_retries_on_429_and_succeeds(monkeypatch, tmp_path):
    assets_dir = tmp_path / "assets"
    monkeypatch.setattr(get_settings(), "assets_dir", assets_dir)

    png_bytes = b"\x89PNG\r\n\x1a\nretry-ok"
    calls = {"count": 0}

    class FakeResp:
        def __init__(self, status_code: int, headers: dict[str, str], body: bytes):
            self.status_code = status_code
            self.headers = headers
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

        def stream(self, method: str, url: str):
            calls["count"] += 1
            if calls["count"] == 1:
                return FakeResp(429, {"retry-after": "0"}, b"")
            return FakeResp(200, {"content-type": "image/png"}, png_bytes)

    monkeypatch.setattr(httpx, "Client", FakeClient)

    result = inspirations_service.ingest_inspiration_media(
        media_url="https://pbs.twimg.com/media/retry_test.png",
        download_media=True,
        max_retries=2,
        retry_base_delay=0.0,
    )
    assert calls["count"] == 2
    assert result["media_downloaded"] is True
    assert result["download_warning"] is None
    assert Path(result["media_url"]).read_bytes() == png_bytes


def test_resolve_social_urls_and_batch_source_url(client, monkeypatch, tmp_path):
    assets_dir = tmp_path / "assets"
    monkeypatch.setattr(get_settings(), "assets_dir", assets_dir)
    png_bytes = b"\x89PNG\r\n\x1a\nfrom-x"

    # Existing saved item for already_saved annotation
    existing = client.post(
        "/inspirations",
        json={
            "title": "Already saved post",
            "media_type": "image",
            "media_url": "/dress.jpg",
            "credit_url": "https://x.com/alice/status/111",
        },
    ).json()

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
            if "api.fxtwitter.com/alice/status/111" in url:
                return FakeJsonResp(
                    200,
                    {
                        "tweet": {
                            "id": "111",
                            "text": "Saved photo https://t.co/abc",
                            "author": {"screen_name": "alice", "name": "Alice"},
                            "media": {
                                "all": [
                                    {"type": "photo", "url": "https://pbs.twimg.com/media/111.png"}
                                ]
                            },
                        }
                    },
                )
            if "api.fxtwitter.com/bob/status/222" in url:
                return FakeJsonResp(503, {})
            if "api.vxtwitter.com/bob/status/222" in url:
                return FakeJsonResp(
                    200,
                    {
                        "tweetID": "222",
                        "user_screen_name": "bob",
                        "user_name": "Bob",
                        "text": "Minimalist studio lamp",
                        "media_extended": [
                            {"type": "image", "url": "https://pbs.twimg.com/media/222.png"}
                        ],
                    },
                )
            return FakeJsonResp(404, {})

        def stream(self, method: str, url: str):
            return FakeStreamResp(200, "image/png", png_bytes)

    monkeypatch.setattr(httpx, "Client", FakeClient)

    res = client.post(
        "/inspirations/resolve-urls",
        json={
            "request_delay_ms": 0,
            "concurrency": 1,
            "urls": [
                "https://x.com/alice/status/111?s=20",
                "https://x.com/bob/status/222?t=xyz&s=20",
                "https://example.com/not-supported",
            ],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["summary"]["resolved_count"] == 2
    assert body["summary"]["existing_count"] == 1
    assert body["summary"]["error_count"] == 1

    alice_item = next(i for i in body["items"] if i["canonical_url"].endswith("/111"))
    assert alice_item["ok"] is True
    assert alice_item["already_saved"] is True
    assert alice_item["existing_item_id"] == existing["id"]
    assert alice_item["provider"] == "fxtwitter"

    bob_item = next(i for i in body["items"] if i["canonical_url"].endswith("/222"))
    assert bob_item["ok"] is True
    assert bob_item["already_saved"] is False
    assert bob_item["provider"] == "vxtwitter"
    assert bob_item["credit_name"] == "@bob"

    # Batch create with source_url auto-resolution
    batch_res = client.post(
        "/inspirations/batch",
        json={
            "request_delay_ms": 0,
            "concurrency": 1,
            "items": [
                {"source_url": "https://x.com/alice/status/111?s=20"},
                {"source_url": "https://x.com/bob/status/222?s=20", "category": "lighting"},
            ],
        },
    )
    assert batch_res.status_code == 201
    bdata = batch_res.json()
    assert bdata["summary"]["created_count"] == 1
    assert bdata["summary"]["skipped_count"] == 1
    created = bdata["created"][0]
    assert created["credit_url"] == "https://x.com/bob/status/222"
    assert created["credit_name"] == "@bob"
    assert created["title"] == "Minimalist studio lamp"
    assert created["category"] == "lighting"
    assert Path(created["media_url"]).read_bytes() == png_bytes


def test_folder_export_import_conflicts_and_two_way_sync(db_session, monkeypatch, tmp_path):
    from datetime import datetime, timedelta, timezone
    from app.data.models import InspirationItem
    from app.services.inspiration_sync import (
        export_inspirations_bundle,
        import_inspirations_bundle,
        sync_inspirations_folder,
    )

    assets_dir = tmp_path / "assets_a"
    monkeypatch.setattr(get_settings(), "assets_dir", assets_dir)
    bundle_dir = tmp_path / "shared_bundle"

    img_bytes_a = b"\x89PNG\r\n\x1a\nwin-machine-img"
    uploaded = inspirations_service.save_inspiration_upload(filename="a.png", content=img_bytes_a)
    win_item = inspirations_service.create_inspiration(
        db_session,
        {
            "title": "Windows Card",
            "media_type": "image",
            "media_url": uploaded["media_url"],
            "category": "海报设计",
            "tags": ["win", "poster"],
            "credit_name": "@win",
            "credit_url": "https://x.com/win/status/1",
            "notes": "From Windows",
        },
    )

    # Export to shared folder
    exp = export_inspirations_bundle(db_session, bundle_dir)
    assert exp["item_count"] == 1
    assert exp["media_files_copied"] == 1
    assert (bundle_dir / "manifest.json").is_file()

    # Incremental second export reuses existing media blob
    exp2 = export_inspirations_bundle(db_session, bundle_dir)
    assert exp2["media_files_copied"] == 0
    assert exp2["media_files_reused"] == 1

    # Simulate Mac machine: wipe DB + switch assets_dir
    db_session.query(InspirationItem).delete()
    db_session.commit()
    mac_assets = tmp_path / "assets_mac"
    monkeypatch.setattr(get_settings(), "assets_dir", mac_assets)

    imp = import_inspirations_bundle(db_session, bundle_dir)
    assert imp["summary"]["created_count"] == 1
    assert imp["summary"]["media_files_imported"] == 1
    restored = db_session.get(InspirationItem, win_item.id)
    assert restored is not None
    assert restored.title == "Windows Card"
    assert Path(restored.media_url).read_bytes() == img_bytes_a

    # Re-import is idempotent
    imp_again = import_inspirations_bundle(db_session, bundle_dir)
    assert imp_again["summary"]["created_count"] == 0
    assert imp_again["summary"]["updated_count"] == 0
    assert imp_again["summary"]["skipped_count"] == 1

    # Add a newer Mac-only card and sync back to shared folder (must preserve Windows card!)
    img_bytes_mac = b"\x89PNG\r\n\x1a\nmac-machine-img"
    mac_up = inspirations_service.save_inspiration_upload(filename="mac.png", content=img_bytes_mac)
    mac_item = inspirations_service.create_inspiration(
        db_session,
        {
            "title": "Mac Card",
            "media_type": "image",
            "media_url": mac_up["media_url"],
            "category": "插画风格",
            "credit_url": "https://x.com/mac/status/2",
        },
    )
    # Also update Windows card on Mac with a future timestamp to test update_newer
    restored.prompt = "Refined prompt on Mac"
    restored.updated_at = datetime.now(timezone.utc) + timedelta(minutes=5)
    db_session.commit()

    sync_res = sync_inspirations_folder(db_session, bundle_dir, conflict_strategy="update_newer")
    assert sync_res["export"]["item_count"] == 2

    # Conflict strategy: skip vs overwrite
    overwrite_test_row = db_session.get(InspirationItem, win_item.id)
    assert overwrite_test_row is not None
    overwrite_test_row.title = "Local Edited"
    overwrite_test_row.updated_at = datetime.now(timezone.utc) + timedelta(minutes=10)
    db_session.commit()

    skipped = import_inspirations_bundle(db_session, bundle_dir, conflict_strategy="skip")
    assert skipped["summary"]["skipped_count"] == 2

    newer = import_inspirations_bundle(db_session, bundle_dir, conflict_strategy="update_newer")
    assert newer["summary"]["updated_count"] == 0
    assert db_session.get(InspirationItem, win_item.id).title == "Local Edited"

    overwritten = import_inspirations_bundle(db_session, bundle_dir, conflict_strategy="overwrite")
    assert overwritten["summary"]["updated_count"] == 2
    assert db_session.get(InspirationItem, win_item.id).title == "Windows Card"
    assert db_session.get(InspirationItem, mac_item.id).title == "Mac Card"


def test_zip_export_import_endpoints_and_zip_slip_rejection(client, monkeypatch, tmp_path):
    import io
    import zipfile

    assets_dir = tmp_path / "assets_zip_exp"
    monkeypatch.setattr(get_settings(), "assets_dir", assets_dir)

    png_bytes = b"\x89PNG\r\n\x1a\nzip-roundtrip"
    up = client.post(
        "/inspirations/upload",
        files={"file": ("shot.png", png_bytes, "image/png")},
    ).json()

    created = client.post(
        "/inspirations",
        json={
            "title": "Zip Local Card",
            "media_items": [
                {"media_type": "image", "media_url": up["media_url"]},
                {"media_type": "image", "media_url": "https://cdn.example.com/remote.jpg"},
            ],
            "category": "海报设计",
            "tags": ["zip"],
            "model": "Midjourney v6",
            "credit_url": "https://x.com/zip/status/99",
        },
    ).json()

    exp_resp = client.get("/inspirations/export")
    assert exp_resp.status_code == 200
    assert exp_resp.headers["content-type"].startswith("application/zip")
    zip_bytes = exp_resp.content

    # Delete original item + switch assets_dir to simulate fresh machine
    client.delete(f"/inspirations/{created['id']}")
    assets_dir_2 = tmp_path / "assets_zip_imp"
    monkeypatch.setattr(get_settings(), "assets_dir", assets_dir_2)

    imp_resp = client.post(
        "/inspirations/import-bundle",
        files={"file": ("crispy-inspirations.zip", zip_bytes, "application/zip")},
    )
    assert imp_resp.status_code == 200
    assert imp_resp.json()["summary"]["created_count"] == 1
    assert imp_resp.json()["summary"]["media_files_imported"] == 1

    listed = client.get("/inspirations").json()["items"]
    assert len(listed) == 1
    assert listed[0]["id"] == created["id"]
    assert listed[0]["model"] == "Midjourney v6"
    media_items = listed[0]["media_items"]
    assert len(media_items) == 2
    assert Path(media_items[0]["media_url"]).read_bytes() == png_bytes
    assert media_items[1]["media_url"] == "https://cdn.example.com/remote.jpg"

    # Reject malformed zip
    bad_resp = client.post(
        "/inspirations/import-bundle",
        files={"file": ("bad.zip", b"not-a-zip", "application/zip")},
    )
    assert bad_resp.status_code == 400

    # Reject zip-slip traversal entry
    slip_buf = io.BytesIO()
    with zipfile.ZipFile(slip_buf, "w") as zf:
        zf.writestr("manifest.json", '{"schema_version": 1, "items": []}')
        zf.writestr("../evil.png", png_bytes)
    slip_resp = client.post(
        "/inspirations/import-bundle",
        files={"file": ("slip.zip", slip_buf.getvalue(), "application/zip")},
    )
    assert slip_resp.status_code == 400


def test_inspiration_model_field_create_update_and_search(client, monkeypatch, tmp_path):
    monkeypatch.setattr(get_settings(), "assets_dir", tmp_path / "assets")

    created = client.post(
        "/inspirations",
        json={
            "title": "Flux 风格街拍参考",
            "media_type": "image",
            "media_url": "/dress.jpg",
            "category": "摄影参考",
            "credit_name": "Studio",
            "model": "Flux 1.1 Pro",
        },
    )
    assert created.status_code == 201
    item = created.json()
    assert item["model"] == "Flux 1.1 Pro"

    # Search matches the model field (case-insensitive)
    found = client.get("/inspirations", params={"q": "flux 1.1"})
    assert found.status_code == 200
    assert [row["id"] for row in found.json()["items"]] == [item["id"]]

    # Update model via PATCH
    patched = client.patch(f"/inspirations/{item['id']}", json={"model": "Midjourney v6"})
    assert patched.status_code == 200
    assert patched.json()["model"] == "Midjourney v6"

    # Unrelated partial update keeps the stored model
    renamed = client.patch(f"/inspirations/{item['id']}", json={"title": "改名后的参考"})
    assert renamed.status_code == 200
    assert renamed.json()["model"] == "Midjourney v6"

    # Model can be cleared back to empty
    cleared = client.patch(f"/inspirations/{item['id']}", json={"model": ""})
    assert cleared.status_code == 200
    assert cleared.json()["model"] == ""


def test_runtime_migration_adds_inspiration_model_column(tmp_path):
    from sqlalchemy import create_engine, inspect, text

    from app.data.base import Base
    from app.data.session import apply_runtime_migrations

    legacy_path = tmp_path / "legacy.db"
    legacy_engine = create_engine(f"sqlite:///{legacy_path.as_posix()}")
    try:
        # Simulate a pre-existing database created before inspiration_item.model existed
        Base.metadata.create_all(bind=legacy_engine)
        with legacy_engine.begin() as conn:
            conn.execute(text("ALTER TABLE inspiration_item DROP COLUMN model"))
            conn.execute(
                text(
                    "INSERT INTO inspiration_item ("
                    "id, title, media_type, media_url, poster_url, media_items, prompt, "
                    "category, tags, credit_name, credit_url, notes, is_hidden, is_customized, "
                    "sort_order, created_at, updated_at"
                    ") VALUES ('legacy-1', 'old row', 'image', '', '', '[]', '', 'general', '[]', "
                    "'', '', '', 0, 0, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
                )
            )
        assert "model" not in {col["name"] for col in inspect(legacy_engine).get_columns("inspiration_item")}

        apply_runtime_migrations(legacy_engine)
        columns = {col["name"] for col in inspect(legacy_engine).get_columns("inspiration_item")}
        assert "model" in columns
        with legacy_engine.connect() as conn:
            value = conn.execute(
                text("SELECT model FROM inspiration_item WHERE id = 'legacy-1'")
            ).scalar_one()
        assert value == ""
    finally:
        legacy_engine.dispose()
