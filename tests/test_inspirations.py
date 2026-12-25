from __future__ import annotations

from pathlib import Path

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
