from __future__ import annotations

import base64
import io

from PIL import Image


def _png_bytes(color: tuple[int, int, int] = (210, 175, 130)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (48, 48), color).save(buf, format="PNG")
    return buf.getvalue()


def _png_data_uri(color: tuple[int, int, int] = (210, 175, 130)) -> str:
    return "data:image/png;base64," + base64.b64encode(_png_bytes(color)).decode("ascii")


def test_reusable_assets_rest_api_flow(client) -> None:
    cats = client.get("/reusable-assets/categories")
    assert cats.status_code == 200
    cat_keys = {c["key"] for c in cats.json()["categories"]}
    assert {"product_object", "human_apparel", "pet_character", "vehicle_gear", "custom"} <= cat_keys

    # Create a dog asset with special modifications
    created = client.post(
        "/reusable-assets",
        json={
            "workspace_project_id": "pets-shop",
            "name": "Corgi Brand Mascot",
            "category": "pet_character",
            "description": "Tricolor Pembroke Welsh Corgi",
            "metric_spec": {"shoulder_cm": 28.0, "body_length_cm": 56.0, "leg_ratio": 0.34, "ear_style": "upright"},
            "special_modifications": {"preserve_details": "White chest blaze + upright tan ears"},
            "tags": ["dog", "mascot"],
        },
    )
    assert created.status_code == 201, created.text
    asset = created.json()
    asset_id = asset["id"]
    assert asset["category"] == "pet_character"
    assert asset["special_modifications"]["preserve_details"] == "White chest blaze + upright tan ears"

    # Generate deterministic blueprint geometry card
    bp = client.post(f"/reusable-assets/{asset_id}/blueprint", json={})
    assert bp.status_code == 200, bp.text
    bp_data = bp.json()
    assert bp_data["card"]["axis"] == "geometry"
    assert bp_data["card"]["status"] == "blueprint"

    # Upload an identity card image via multipart upload
    up = client.post(
        f"/reusable-assets/{asset_id}/cards/upload",
        data={"axis": "identity", "label": "Corgi Coat Sheet", "status": "washed"},
        files={"file": ("corgi_coat.png", _png_bytes(), "image/png")},
    )
    assert up.status_code == 200, up.text
    assert up.json()["card"]["axis"] == "identity"

    # Upsert pose + fused_structure via JSON
    pose_resp = client.post(
        f"/reusable-assets/{asset_id}/cards",
        json={"axis": "pose", "status": "washed", "data_uri": _png_data_uri((150, 150, 150))},
    )
    assert pose_resp.status_code == 200
    assert pose_resp.json()["asset"]["assembly"]["requires_structural_fusion"] is True

    fused_resp = client.post(
        f"/reusable-assets/{asset_id}/cards",
        json={"axis": "fused_structure", "status": "locked", "data_uri": _png_data_uri((140, 148, 162))},
    )
    assert fused_resp.status_code == 200
    assert fused_resp.json()["asset"]["assembly"]["requires_structural_fusion"] is False

    # List & filter
    listed = client.get("/reusable-assets", params={"workspace_project_id": "pets-shop", "q": "corgi"})
    assert listed.status_code == 200
    assert len(listed.json()["assets"]) == 1

    # Create a harness task & attach asset -> pins cards & writes asset_lock brief card
    task_resp = client.post("/tasks", json={"title": "Corgi Park Hero", "template_key": "blank"})
    assert task_resp.status_code == 201, task_resp.text
    task_code = task_resp.json()["task_code"]

    attached = client.post(
        f"/reusable-assets/{asset_id}/attach-to-task/{task_code}",
        json={"pin_images": True},
    )
    assert attached.status_code == 200, attached.text
    attach_data = attached.json()
    assert attach_data["task_code"] == task_code
    assert len(attach_data["pinned"]) >= 3

    # Verify board compiles asset_locks cleanly and validates dimension_cards URIs on save
    task_bundle = client.get(f"/tasks/{task_code}")
    assert task_bundle.status_code == 200, task_bundle.text
    bundle = task_bundle.json()
    assert len(bundle["board"]["asset_locks"]) == 1
    lock = bundle["board"]["asset_locks"][0]
    assert lock["category"] == "pet_character"
    assert lock["asset_id"] == asset_id
    assert lock["requires_structural_fusion"] is False
    assert len(lock["ordered_reference_uris"]) == 2  # fused_structure + identity

    # Delete card + delete asset
    del_card = client.delete(f"/reusable-assets/{asset_id}/cards/{pose_resp.json()['card']['id']}")
    assert del_card.status_code == 200
    del_asset = client.delete(f"/reusable-assets/{asset_id}")
    assert del_asset.status_code == 200
    assert client.get(f"/reusable-assets/{asset_id}").status_code == 404


def test_seed_examples_endpoint_is_idempotent(client) -> None:
    first = client.post("/reusable-assets/seed-examples", json={"workspace_project_id": "example"})
    assert first.status_code == 200, first.text
    first_assets = first.json()["assets"]
    assert len(first_assets) == 4
    categories = {item["category"] for item in first_assets}
    assert categories == {"product_object", "pet_character", "vehicle_gear", "human_apparel"}
    for item in first_assets:
        assert any(card["axis"] == "geometry" and card["uri"] for card in item["cards"])

    # Second call must return the same 4 assets without creating duplicates
    second = client.post("/reusable-assets/seed-examples", json={"workspace_project_id": "example"})
    assert second.status_code == 200, second.text
    second_ids = [item["id"] for item in second.json()["assets"]]
    assert second_ids == [item["id"] for item in first_assets]

    listed = client.get("/reusable-assets", params={"workspace_project_id": "example", "include_shared": True})
    assert listed.status_code == 200
    assert len(listed.json()["assets"]) == 4
