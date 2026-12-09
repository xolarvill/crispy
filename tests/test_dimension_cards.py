from __future__ import annotations

import base64
import io
from pathlib import Path

from PIL import Image

from app.services.dimension_cards import (
    build_assembly_plan,
    create_reusable_asset,
    delete_dimension_card,
    delete_reusable_asset,
    generate_blueprint_card,
    get_category_profile,
    get_reusable_asset,
    list_category_profiles,
    list_reusable_assets,
    merged_special_modifications,
    render_scale_blueprint,
    serialize_reusable_asset,
    update_reusable_asset,
    upsert_dimension_card,
)


def _nonwhite_bbox(image_path: Path) -> tuple[int, int, int, int] | None:
    with Image.open(image_path) as img:
        assert img.size == (1254, 1254)
        rgb = img.convert("RGB")
        # Invert white background -> find bounding box of drawn geometry
        gray = rgb.convert("L")
        mask = gray.point(lambda p: 255 if p < 250 else 0)
        return mask.getbbox()


def _tiny_png_data_uri(color: tuple[int, int, int] = (240, 220, 200)) -> str:
    im = Image.new("RGB", (32, 32), color)
    buf = io.BytesIO()
    im.save(buf, format="PNG")
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def test_category_profiles_and_special_modifications() -> None:
    profiles = list_category_profiles()
    keys = {p["key"] for p in profiles}
    assert keys == {"product_object", "human_apparel", "pet_character", "vehicle_gear", "custom"}

    apparel = get_category_profile("human_apparel")
    assert "2->1" in apparel["special_modifications"]["fusion_rule"]
    assert "shrink-wrapping" in apparel["special_modifications"]["anti_bleed_clause"]

    mug_mods = merged_special_modifications(
        "product_object",
        {"preserve_details": "Matte speckled glaze + gold rim", "avoid": "Warped ceramic rim"},
    )
    assert mug_mods["preserve_details"] == "Matte speckled glaze + gold rim"
    assert mug_mods["avoid"] == "Warped ceramic rim"
    assert "ceramic glaze" in mug_mods["anti_bleed_clause"]


def test_render_scale_blueprint_all_categories_and_proportions(tmp_path: Path) -> None:
    # Object metric: short mug vs tall tumbler
    mug_short = render_scale_blueprint(
        "product_object",
        {"shape": "mug", "height_cm": 7.5, "width_cm": 8.0, "scale_anchor": "none"},
        output_dir=tmp_path,
        filename_hint="mug_short",
    )
    mug_tall = render_scale_blueprint(
        "product_object",
        {"shape": "cylinder", "height_cm": 19.0, "width_cm": 7.5, "scale_anchor": "none"},
        output_dir=tmp_path,
        filename_hint="mug_tall",
    )
    bbox_short = _nonwhite_bbox(Path(mug_short["uri"]))
    bbox_tall = _nonwhite_bbox(Path(mug_tall["uri"]))
    assert bbox_short is not None and bbox_tall is not None
    # Taller tumbler must start higher (smaller top Y) than short mug
    assert bbox_tall[1] < bbox_short[1] - 100

    # Object with hand scale anchor
    mug_hand = render_scale_blueprint(
        "product_object",
        {"shape": "mug", "height_cm": 9.5, "width_cm": 8.2, "scale_anchor": "hand"},
        output_dir=tmp_path,
        filename_hint="mug_hand",
    )
    bbox_hand = _nonwhite_bbox(Path(mug_hand["uri"]))
    assert bbox_hand is not None and bbox_hand[2] > 900

    # Human mannequin: 158 vs 175
    p158 = render_scale_blueprint("human_apparel", {"preset": "petite_158"}, output_dir=tmp_path, filename_hint="p158")
    p175 = render_scale_blueprint("human_apparel", {"preset": "tall_175"}, output_dir=tmp_path, filename_hint="p175")
    b158 = _nonwhite_bbox(Path(p158["uri"]))
    b175 = _nonwhite_bbox(Path(p175["uri"]))
    assert b158 is not None and b175 is not None
    assert b175[1] < b158[1] - 60

    # Pet proportion
    pet = render_scale_blueprint(
        "pet_character",
        {"shoulder_cm": 28.0, "body_length_cm": 54.0, "leg_ratio": 0.35, "ear_style": "upright"},
        output_dir=tmp_path,
        filename_hint="corgi",
    )
    assert _nonwhite_bbox(Path(pet["uri"])) is not None

    # Vehicle geometry
    bike = render_scale_blueprint(
        "vehicle_gear",
        {"wheel_diameter_cm": 50.8, "wheelbase_cm": 98.0},
        output_dir=tmp_path,
        filename_hint="folding_bike",
    )
    assert _nonwhite_bbox(Path(bike["uri"])) is not None


def test_assembly_plan_enforces_2_to_1_fusion_and_order() -> None:
    cards_unfused = [
        {"id": "c1", "axis": "identity", "label": "Mug Sheet", "status": "washed", "uri": "assets/id.png"},
        {"id": "c2", "axis": "geometry", "label": "Mug Scale", "status": "blueprint", "uri": "assets/geom.png"},
        {"id": "c3", "axis": "pose", "label": "Hand Grip", "status": "washed", "uri": "assets/pose.png"},
        {"id": "c4", "axis": "modifier", "label": "Lid", "status": "washed", "uri": "assets/mod.png"},
    ]
    plan_unfused = build_assembly_plan("product_object", cards_unfused)
    assert plan_unfused["requires_structural_fusion"] is True
    assert plan_unfused["ready"] is False
    assert "2->1" in plan_unfused["warnings"][0]
    assert plan_unfused["fusion_prompt"]

    cards_fused = [
        *cards_unfused,
        {"id": "c5", "axis": "fused_structure", "label": "Fused Grip", "status": "locked", "uri": "assets/fused.png"},
    ]
    plan_fused = build_assembly_plan("product_object", cards_fused)
    assert plan_fused["requires_structural_fusion"] is False
    assert plan_fused["ready"] is True
    assert plan_fused["ordered_reference_uris"] == ["assets/fused.png", "assets/id.png", "assets/mod.png"]


def test_reusable_asset_and_dimension_card_crud(db_session, tmp_path: Path) -> None:
    mug = create_reusable_asset(
        db_session,
        {
            "workspace_project_id": "shop-alpha",
            "name": "Nordic Ceramic Mug",
            "category": "product_object",
            "description": "12oz matte stoneware mug",
            "metric_spec": {"shape": "mug", "height_cm": 9.8, "width_cm": 8.4, "scale_anchor": "hand"},
            "special_modifications": {"preserve_details": "Speckled glaze + bottom stamp"},
            "tags": ["drinkware", "ceramic"],
        },
    )
    shared_body = create_reusable_asset(
        db_session,
        {
            "workspace_project_id": None,
            "name": "Model 158 Petite",
            "category": "human_apparel",
            "metric_spec": {"preset": "petite_158"},
        },
    )
    db_session.commit()

    # Scoping filter
    alpha_assets = list_reusable_assets(db_session, workspace_project_id="shop-alpha", include_shared=True)
    assert {a.id for a in alpha_assets} == {mug.id, shared_body.id}

    alpha_only = list_reusable_assets(db_session, workspace_project_id="shop-alpha", include_shared=False)
    assert [a.id for a in alpha_only] == [mug.id]

    # Blueprint generation + card upsert
    geom_card, rendered = generate_blueprint_card(db_session, mug.id)
    assert geom_card.axis == "geometry"
    assert geom_card.status == "blueprint"
    assert Path(rendered["uri"]).is_file()

    id_card = upsert_dimension_card(
        db_session,
        mug.id,
        {
            "axis": "identity",
            "label": "Mug 3-Zone Sheet",
            "status": "washed",
            "data_uri": _tiny_png_data_uri(),
            "filename": "mug_identity.png",
        },
    )
    db_session.commit()

    loaded = get_reusable_asset(db_session, mug.id)
    assert loaded is not None
    serialized = serialize_reusable_asset(loaded)
    assert len(serialized["cards"]) == 2
    assert serialized["special_modifications"]["preserve_details"] == "Speckled glaze + bottom stamp"
    assert serialized["assembly"]["ready"] is True
    assert serialized["assembly"]["ordered_reference_uris"] == [geom_card.uri, id_card.uri]

    # Update & delete card & delete asset
    updated = update_reusable_asset(db_session, mug.id, {"name": "Nordic Mug V2"})
    assert updated is not None and updated.name == "Nordic Mug V2"

    assert delete_dimension_card(db_session, mug.id, id_card.id) is True
    assert delete_reusable_asset(db_session, mug.id) is True
    db_session.commit()
    assert get_reusable_asset(db_session, mug.id) is None
    assert not Path(rendered["uri"]).exists()
