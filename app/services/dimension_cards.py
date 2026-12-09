"""Reusable visual asset Dimension Cards, category special modifications, and scale blueprints.

Any commercial subject — a ceramic mug, a pet, a folding bike, or a fashion
model — can be decomposed into orthogonal Dimension Cards (identity/surface,
geometry/scale, pose/angle, swappable modifiers, and fused structure) so one
axis of truth can be locked, scaled, or edited without drifting the others.
"""
from __future__ import annotations

import base64
import io
import re
import shutil
import uuid
from copy import deepcopy
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.data.models import AssetDimensionCard, ReusableAsset

VALID_CARD_STATUSES = ("raw", "blueprint", "washed", "locked")
CANONICAL_AXES = ("identity", "geometry", "pose", "modifier", "fused_structure")

_DATA_URI_RE = re.compile(r"^data:(image/[a-zA-Z0-9.+-]+);base64,(.+)$", re.DOTALL)
_IMAGE_FORMAT_TO_EXT = {
    "PNG": "png",
    "JPEG": "jpg",
    "JPG": "jpg",
    "WEBP": "webp",
    "GIF": "gif",
}

HUMAN_BODY_PRESETS: dict[str, dict[str, Any]] = {
    "petite_158": {
        "height_cm": 158.0,
        "head_h_cm": 22.4,
        "head_w_cm": 14.6,
        "head_d_cm": 17.6,
        "waist_pct": 0.625,
        "hip_pct": 0.515,
        "crotch_pct": 0.460,
        "knee_pct": 0.260,
        "sho_w": 35.0,
        "bust_w": 27.2,
        "waist_w": 21.0,
        "hip_w": 30.8,
        "thigh_w": 14.8,
        "knee_w": 9.4,
        "calf_w": 9.8,
        "ankle_w": 6.2,
        "torso_d": 18.0,
    },
    "curvy_164": {
        "height_cm": 164.0,
        "head_h_cm": 23.1,
        "head_w_cm": 15.1,
        "head_d_cm": 18.3,
        "waist_pct": 0.630,
        "hip_pct": 0.518,
        "crotch_pct": 0.468,
        "knee_pct": 0.264,
        "sho_w": 37.2,
        "bust_w": 29.0,
        "waist_w": 22.8,
        "hip_w": 34.4,
        "thigh_w": 16.8,
        "knee_w": 10.4,
        "calf_w": 10.8,
        "ankle_w": 6.6,
        "torso_d": 21.2,
    },
    "tall_175": {
        "height_cm": 175.0,
        "head_h_cm": 23.4,
        "head_w_cm": 14.8,
        "head_d_cm": 18.0,
        "waist_pct": 0.640,
        "hip_pct": 0.525,
        "crotch_pct": 0.482,
        "knee_pct": 0.272,
        "sho_w": 38.6,
        "bust_w": 28.0,
        "waist_w": 21.2,
        "hip_w": 31.8,
        "thigh_w": 14.6,
        "knee_w": 9.5,
        "calf_w": 9.8,
        "ankle_w": 6.2,
        "torso_d": 18.4,
    },
    "male_188": {
        "height_cm": 188.0,
        "head_h_cm": 24.5,
        "head_w_cm": 15.8,
        "head_d_cm": 19.2,
        "waist_pct": 0.615,
        "hip_pct": 0.515,
        "crotch_pct": 0.478,
        "knee_pct": 0.270,
        "sho_w": 46.0,
        "bust_w": 35.5,
        "waist_w": 28.5,
        "hip_w": 34.0,
        "thigh_w": 17.5,
        "knee_w": 11.2,
        "calf_w": 11.6,
        "ankle_w": 7.2,
        "torso_d": 22.5,
    },
}

CATEGORY_PROFILES: dict[str, dict[str, Any]] = {
    "product_object": {
        "key": "product_object",
        "label_en": "Product / Object",
        "label_zh": "商品 / 器物",
        "description_en": "Mugs, bottles, electronics, packaging, or tabletop products needing exact dimensions, logo fidelity, and angle control.",
        "description_zh": "水杯、瓶罐、数码硬件、包装等实体商品：锁定真实尺寸比例、Logo 印刷与摆放角度。",
        "blueprint_kind": "object_metric",
        "default_slots": [
            {
                "axis": "identity",
                "label_en": "Surface & Detail Sheet",
                "label_zh": "外观与细节标准卡",
                "description_en": "#FFFFFF front/side/detail sheet preserving logo typography, colorway, and material texture.",
                "description_zh": "纯白底正/侧/细节特写标准卡，锁死 Logo 字形、配色与表面质感。",
            },
            {
                "axis": "geometry",
                "label_en": "Metric Scale Proxy",
                "label_zh": "尺寸比例白模卡",
                "description_en": "Orthographic metric silhouette (with optional 18 cm reference hand or scale anchor).",
                "description_zh": "按真实厘米比例生成的正交白模轮廓（可选 18cm 参考手或桌面比例尺）。",
            },
            {
                "axis": "pose",
                "label_en": "Angle / Interaction Proxy",
                "label_zh": "机位与交互姿态卡",
                "description_en": "Neutral clay proxy of camera elevation, grip, tilt, or tabletop placement.",
                "description_zh": "机位俯仰、手持握姿、倾斜角度或桌面摆放的中性灰白模。",
            },
            {
                "axis": "modifier",
                "label_en": "Accessory / Packaging",
                "label_zh": "配件 / 包装组件卡",
                "description_en": "Optional lid, coaster, gift box, or seasonal attachment on #FFFFFF.",
                "description_zh": "可选杯盖、杯垫、礼盒或可替换配件白底卡。",
            },
        ],
        "default_metric_spec": {
            "shape": "mug",
            "height_cm": 9.5,
            "width_cm": 8.2,
            "depth_cm": 8.2,
            "handle_side": "right",
            "scale_anchor": "hand",
        },
        "special_modifications": {
            "wash_notes": (
                "Wash into a 1:1 #FFFFFF studio product sheet: front orthographic view on the left, "
                "side/back silhouette in the center, and macro logo/label/texture close-ups on the right. "
                "Zero scene props, zero colored bounce light, zero text watermarks."
            ),
            "fusion_rule": (
                "When Scale Proxy (geometry) and Angle/Grip Proxy (pose) both exist, fuse them 2->1 into a "
                "single-view neutral clay proxy first so hand grip or camera tilt never stretches or shrinks the object's true cm ratio."
            ),
            "anti_bleed_clause": (
                "Card 1 is strictly a geometric volume and camera-angle proxy: render the true surface finish "
                "(ceramic glaze, brushed metal, frosted glass, matte paper) with zero grey clay residue and exact 1:1 label/logo preservation."
            ),
            "preserve_details": "Logo typography, silhouette curvature, rim/handle proportions, surface finish",
            "avoid": "Warped labels, invented text, wrong hand-to-object scale, melted handles or spouts",
        },
    },
    "human_apparel": {
        "key": "human_apparel",
        "label_en": "Human / Apparel",
        "label_zh": "人物 / 服装",
        "description_en": "Virtual models, creators, and apparel shoots locking face, ghost-mannequin outfit, body proportions, and pose.",
        "description_zh": "虚拟模特与服装上身：解耦锁死人脸、正反透明人服装卡、身高体型白模与姿态白模。",
        "blueprint_kind": "human_mannequin",
        "default_slots": [
            {
                "axis": "identity",
                "label_en": "Face Identity Card",
                "label_zh": "人脸标准卡",
                "description_en": "2:3 #FFFFFF studio headshot in plain white tee with flat lighting and no accessories.",
                "description_zh": "2:3 纯白平光素色白T正脸卡，剥离环境偏色、帽子与夸张饰品。",
            },
            {
                "axis": "geometry",
                "label_en": "Body Scale 3-View",
                "label_zh": "身材白模三视图",
                "description_en": "1:1 #FFFFFF front/side/back cool-grey mannequin locked to 1cm=6.15px floor scale.",
                "description_zh": "1:1 纯白底冷灰雕塑三视图（1cm=6.15px 统一脚底标尺）。",
            },
            {
                "axis": "pose",
                "label_en": "Pose Mannequin",
                "label_zh": "姿态白模卡",
                "description_en": "2:3 #FFFFFF single-figure matte grey mannequin capturing posture and camera angle.",
                "description_zh": "2:3 纯白底单人冷灰雕塑姿态卡，锁定动作与机位透视。",
            },
            {
                "axis": "modifier",
                "label_en": "Outfit Ghost-Mannequin",
                "label_zh": "服装资产标准卡",
                "description_en": "1:1 #FFFFFF front + back invisible mannequin + right-side shoe/accessory close-up strip.",
                "description_zh": "1:1 纯白底正反双面透明人穿搭 + 右侧鞋包配饰特写竖排。",
            },
        ],
        "default_metric_spec": deepcopy(HUMAN_BODY_PRESETS["curvy_164"]),
        "special_modifications": {
            "wash_notes": (
                "Face Card: 2:3 #FFFFFF front flat studio light in plain white crew-neck tee. "
                "Outfit Card: 1:1 #FFFFFF 3-zone layout (left: front invisible mannequin, center: level-aligned back view, "
                "right: vertical stack of shoes, bag, and jewelry close-ups). Zero skin remnants."
            ),
            "fusion_rule": (
                "MANDATORY 2->1 FUSION: Never feed Body 3-View and Pose Mannequin together into final synthesis — "
                "single-figure pose overrides 3-view body proportions. Fuse Body + Pose into `fused_structure` first, "
                "then synthesize in strict order: [1: Fused Pose+Body] + [2: Outfit Card] + [3: Face Card]."
            ),
            "anti_bleed_clause": (
                "Card 1 is strictly a structural pose and body-proportion reference: render natural human skin tone and texture "
                "with zero grey sculpture tint, charcoal bodysuit, or black joint lines; drape garments naturally by fabric weight "
                "instead of shrink-wrapping loose skirts or trousers onto mannequin legs."
            ),
            "preserve_details": "Head-to-body ratio, shoulder/waist/hip width, garment prints, shoes, jewelry, facial bone structure",
            "avoid": "Shrunk/stretched height, random swapped shoes or bags, mannequin grey skin bleed, clinging fabric",
        },
    },
    "pet_character": {
        "key": "pet_character",
        "label_en": "Pet / Character",
        "label_zh": "宠物 / IP 角色",
        "description_en": "Dogs, cats, mascots, and stylized characters keeping breed proportions, coat markings, and lively poses consistent.",
        "description_zh": "宠物与品牌 IP 角色：锁定品种体态比例、毛色斑纹与自然动作姿态。",
        "blueprint_kind": "pet_proportion",
        "default_slots": [
            {
                "axis": "identity",
                "label_en": "Face & Coat Sheet",
                "label_zh": "面部与毛色斑纹卡",
                "description_en": "#FFFFFF front/side markings, ear shape, eye expression, and coat pattern sheet.",
                "description_zh": "纯白底正/侧面斑纹、耳型、眼神与毛色分布标准卡。",
            },
            {
                "axis": "geometry",
                "label_en": "Breed / Body Proxy",
                "label_zh": "品种体型白模卡",
                "description_en": "Orthographic leg-to-torso, neck, snout, and tail proportion blueprint/clay.",
                "description_zh": "锁定腿长躯干比、肩高、口鼻与尾长比例的体型白模卡。",
            },
            {
                "axis": "pose",
                "label_en": "Action / Posture Proxy",
                "label_zh": "动态姿态白模卡",
                "description_en": "Sitting, leaping, head-tilt, or curled posture clay proxy.",
                "description_zh": "坐姿仰望、奔跑跳跃、歪头或趴卧等动作白模卡。",
            },
            {
                "axis": "modifier",
                "label_en": "Collar / Harness / Prop",
                "label_zh": "项圈 / 牵引 / 道具卡",
                "description_en": "Collar, bandana, harness, or toy isolated on #FFFFFF.",
                "description_zh": "白底项圈、胸背带、丝巾或互动玩具卡。",
            },
        ],
        "default_metric_spec": {
            "shoulder_cm": 30.0,
            "body_length_cm": 56.0,
            "head_cm": 16.0,
            "leg_ratio": 0.42,
            "ear_style": "upright",
        },
        "special_modifications": {
            "wash_notes": (
                "Wash into #FFFFFF front portrait + side coat-marking sheet preserving exact ear stance, "
                "muzzle shape, eye spacing, and asymmetric fur patches; strip leash clutter and grass/floor cast."
            ),
            "fusion_rule": (
                "Fuse Breed Proportion (geometry) + Action Posture (pose) 2->1 first whenever the pose reference comes from a "
                "different breed (e.g., Corgi short legs vs. Husky long legs) so breed anatomy never morphs."
            ),
            "anti_bleed_clause": (
                "Card 1 is strictly an anatomical posture and breed-proportion proxy: render natural fur/plush fibers, whiskers, "
                "and realistic coat sheen with zero grey clay texture; keep collars/harnesses sitting over fur without clipping."
            ),
            "preserve_details": "Breed leg-to-body ratio, ear geometry, coat pattern patches, collar/tag hardware",
            "avoid": "Morphing breed proportions, disappearing facial markings, unnatural human-like limbs",
        },
    },
    "vehicle_gear": {
        "key": "vehicle_gear",
        "label_en": "Vehicle / Gear",
        "label_zh": "骑行 / 户外装备",
        "description_en": "Bicycles, strollers, luggage, and technical gear requiring rigid wheel circularity, frame geometry, and decal locks.",
        "description_zh": "自行车、童车、箱包与硬核装备：锁定轮径圆度、车架几何、配件挂点与涂装贴花。",
        "blueprint_kind": "vehicle_geometry",
        "default_slots": [
            {
                "axis": "identity",
                "label_en": "Frame & Decal Sheet",
                "label_zh": "涂装与结构细节卡",
                "description_en": "#FFFFFF side/3-4/detail sheet showing frame color, drivetrain, saddle, and decals.",
                "description_zh": "纯白底整车涂装、传动侧细节、车座与标贴标准卡。",
            },
            {
                "axis": "geometry",
                "label_en": "Wheel & Frame Blueprint",
                "label_zh": "轮径与车架几何卡",
                "description_en": "Metric blueprint locking wheel diameter, wheelbase, tube angles, and bar height.",
                "description_zh": "精确锁定轮径、轴距、车架三角与把立高度的几何白模卡。",
            },
            {
                "axis": "pose",
                "label_en": "Camera / Placement Proxy",
                "label_zh": "机位与停放姿态卡",
                "description_en": "Wheel turn angle, lean angle, folded state, or camera elevation clay proxy.",
                "description_zh": "车把转向、倾斜靠墙、折叠状态或俯仰机位白模卡。",
            },
            {
                "axis": "modifier",
                "label_en": "Rack / Bag / Accessory",
                "label_zh": "车包 / 货架 / 配件卡",
                "description_en": "Pannier bag, bottle cage, headlight, or basket on #FFFFFF.",
                "description_zh": "白底车包、水壶架、车灯或前筐配件卡。",
            },
        ],
        "default_metric_spec": {
            "wheel_diameter_cm": 50.8,
            "wheelbase_cm": 100.0,
            "frame_height_cm": 52.0,
            "bar_height_cm": 98.0,
            "saddle_height_cm": 92.0,
        },
        "special_modifications": {
            "wash_notes": (
                "Wash into #FFFFFF technical studio sheet: full drive-side profile, non-drive side or 3/4 view, "
                "and close-up callouts of headbadge, drivetrain, and tire tread. Keep spoke lines clean and wheels strictly circular."
            ),
            "fusion_rule": (
                "Fuse Wheel & Frame Geometry (geometry) + Placement/Camera Angle (pose) 2->1 first so wheel size "
                "(e.g., 20-inch folding vs. 700c road) is locked before applying paint, decals, and accessories."
            ),
            "anti_bleed_clause": (
                "Card 1 is strictly a mechanical geometry proxy: render crisp anodized aluminum/carbon/matte paint, "
                "taut spoke geometry, rubber tire tread, and legible decals with zero grey clay residue."
            ),
            "preserve_details": "Wheel-to-frame size ratio, circular rims, tube junctions, drivetrain side, brand decals",
            "avoid": "Oval wheels, melted spokes, swapped wheel diameter, mirrored drivetrain",
        },
    },
    "custom": {
        "key": "custom",
        "label_en": "Custom Asset",
        "label_zh": "自定义资产",
        "description_en": "Flexible Dimension Cards for any bespoke category with custom axes and modification rules.",
        "description_zh": "面向特殊品类的自由维度卡与自定义约束规则。",
        "blueprint_kind": "object_metric",
        "default_slots": [
            {
                "axis": "identity",
                "label_en": "Identity / Surface Card",
                "label_zh": "本体外观标准卡",
                "description_en": "Clean #FFFFFF multi-angle reference sheet.",
                "description_zh": "纯白底多视角外观与细节标准卡。",
            },
            {
                "axis": "geometry",
                "label_en": "Scale / Geometry Card",
                "label_zh": "尺度几何白模卡",
                "description_en": "True physical proportions and silhouette anchor.",
                "description_zh": "锁定真实物理比例与轮廓的几何白模卡。",
            },
            {
                "axis": "pose",
                "label_en": "Pose / Angle Card",
                "label_zh": "姿态 / 机位白模卡",
                "description_en": "Camera elevation, articulation, or interaction state.",
                "description_zh": "机位角度、结构状态或交互姿态白模卡。",
            },
            {
                "axis": "modifier",
                "label_en": "Modifier Card",
                "label_zh": "可替换组件卡",
                "description_en": "Swappable accessories, finishes, or attachments.",
                "description_zh": "可替换配件、配色或附加组件卡。",
            },
        ],
        "default_metric_spec": {
            "shape": "box",
            "height_cm": 15.0,
            "width_cm": 12.0,
            "depth_cm": 12.0,
            "scale_anchor": "bar",
        },
        "special_modifications": {
            "wash_notes": "Wash raw inputs onto #FFFFFF studio sheets isolating one dimension per card with zero text.",
            "fusion_rule": "If Geometry and Pose are both provided, fuse 2->1 into `fused_structure` before final synthesis.",
            "anti_bleed_clause": "Treat Card 1 purely as structural geometry/angle reference; render authentic surface materials with zero grey clay bleed.",
            "preserve_details": "Primary proportions, key markings, material finish",
            "avoid": "Dimension drift across shots, hallucinated text, clay texture bleed",
        },
    },
}


def _utcnow() -> datetime:
    return datetime.now(UTC)


def _slugify(value: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "-", (value or "").strip().lower()).strip("-")
    return cleaned[:96] or "asset"


def normalize_category(category: str | None) -> str:
    clean = (category or "product_object").strip().lower()
    if clean in CATEGORY_PROFILES:
        return clean
    return "custom"


def normalize_axis(axis: str | None) -> str:
    clean = re.sub(r"[^a-z0-9_-]+", "_", (axis or "").strip().lower()).strip("_")
    return clean[:64] or "custom"


def normalize_status(status: str | None) -> str:
    clean = (status or "raw").strip().lower()
    if clean not in VALID_CARD_STATUSES:
        raise ValueError(f"Unsupported card status '{status}'. Expected one of: {', '.join(VALID_CARD_STATUSES)}")
    return clean


def list_category_profiles() -> list[dict[str, Any]]:
    return [deepcopy(profile) for profile in CATEGORY_PROFILES.values()]


def get_category_profile(category: str | None) -> dict[str, Any]:
    return deepcopy(CATEGORY_PROFILES[normalize_category(category)])


def merged_special_modifications(category: str | None, overrides: dict[str, Any] | None = None) -> dict[str, str]:
    profile = get_category_profile(category)
    merged: dict[str, str] = {
        str(k): str(v or "")
        for k, v in (profile.get("special_modifications") or {}).items()
    }
    if isinstance(overrides, dict):
        for key, value in overrides.items():
            if value is None:
                continue
            text_val = str(value).strip()
            if text_val:
                merged[str(key)] = text_val
    return merged


def _as_float(spec: dict[str, Any], key: str, default: float, *, low: float = 0.1, high: float = 500.0) -> float:
    raw = spec.get(key)
    if raw is None or raw == "":
        return default
    try:
        val = float(raw)
    except (TypeError, ValueError):
        return default
    return max(low, min(high, val))


def _draw_human_mannequin_blueprint(dr: ImageDraw.ImageDraw, spec: dict[str, Any]) -> dict[str, Any]:
    W, H, FLOOR_Y, PX = 1254, 1254, 1192, 6.15
    preset_name = str(spec.get("preset") or "").strip().lower()
    merged = deepcopy(HUMAN_BODY_PRESETS.get(preset_name, HUMAN_BODY_PRESETS["curvy_164"]))
    for key, val in spec.items():
        if key != "preset" and val not in (None, ""):
            merged[key] = val

    Hc = _as_float(merged, "height_cm", 164.0, low=110.0, high=220.0)
    hh = _as_float(merged, "head_h_cm", 23.1, low=15.0, high=32.0)
    hw = _as_float(merged, "head_w_cm", 15.1, low=10.0, high=24.0) * PX
    hd = _as_float(merged, "head_d_cm", 18.3, low=12.0, high=26.0) * PX
    waist_pct = _as_float(merged, "waist_pct", 0.630, low=0.45, high=0.75)
    hip_pct = _as_float(merged, "hip_pct", 0.518, low=0.40, high=0.65)
    crotch_pct = _as_float(merged, "crotch_pct", 0.468, low=0.38, high=0.58)
    knee_pct = _as_float(merged, "knee_pct", 0.264, low=0.18, high=0.36)

    sho_w = _as_float(merged, "sho_w", 37.2, low=22.0, high=60.0) * PX
    bust_w = _as_float(merged, "bust_w", 29.0, low=18.0, high=50.0) * PX
    waist_w = _as_float(merged, "waist_w", 22.8, low=14.0, high=45.0) * PX
    hip_w = _as_float(merged, "hip_w", 34.4, low=20.0, high=55.0) * PX
    thigh_w = _as_float(merged, "thigh_w", 16.8, low=8.0, high=30.0) * PX
    calf_w = _as_float(merged, "calf_w", 10.8, low=6.0, high=22.0) * PX
    torso_d = _as_float(merged, "torso_d", 20.0, low=12.0, high=36.0) * PX

    def y_at(cm: float) -> float:
        return FLOOR_Y - cm * PX

    top = y_at(Hc)
    chin = y_at(Hc - hh)
    neck = y_at(Hc - hh * 1.28)
    sho = y_at(Hc - hh * 1.48)
    bust = y_at(Hc * 0.725)
    waist = y_at(Hc * waist_pct)
    hip = y_at(Hc * hip_pct)
    crotch = y_at(Hc * crotch_pct)
    knee = y_at(Hc * knee_pct)
    ankle = y_at(7.5)
    nw = 9.4 * PX

    clay = (135, 148, 165)
    clay_back = (122, 134, 150)
    suit = (65, 70, 78)
    joint = (42, 46, 52)

    # Draw subtle shared floor contact line
    dr.line([(90, FLOOR_Y), (W - 90, FLOOR_Y)], fill=(224, 224, 224), width=2)

    # Front & Back views
    for cx, head_fill in ((W * 0.22, clay), (W * 0.78, clay_back)):
        dr.ellipse((cx - hw / 2, top, cx + hw / 2, chin), fill=head_fill)
        dr.rectangle((cx - nw / 2, chin - 4, cx + nw / 2, neck + 8), fill=head_fill)
        pts_l = [
            (cx - nw * 0.62, neck),
            (cx - sho_w * 0.46, sho),
            (cx - bust_w * 0.5, bust),
            (cx - waist_w * 0.5, waist),
            (cx - hip_w * 0.5, hip),
            (cx - hip_w * 0.48, crotch + 20),
        ]
        dr.polygon(pts_l + [(2 * cx - x, y) for x, y in reversed(pts_l)], fill=suit)
        for sign in (-1, 1):
            lx = cx + sign * (hip_w * 0.24)
            dr.line([(lx, crotch), (lx, knee)], fill=head_fill, width=max(4, int(thigh_w * 0.76)))
            dr.line([(lx, knee), (lx, ankle)], fill=head_fill, width=max(4, int(calf_w * 0.76)))
            dr.ellipse(
                (lx - calf_w * 0.42, ankle - 6, lx + calf_w * 0.42, FLOOR_Y),
                fill=head_fill,
            )
            sx = cx + sign * (sho_w * 0.46)
            dr.line(
                [(sx, sho + 8), (sx + sign * 22, waist + 12), (sx + sign * 28, crotch + 34)],
                fill=head_fill,
                width=max(4, int(6.8 * PX)),
            )
            dr.line([(lx - 14, knee), (lx + 14, knee)], fill=joint, width=2)
            dr.line([(lx - 10, ankle), (lx + 10, ankle)], fill=joint, width=2)

    # 90-degree Side view (center)
    cx_side = W * 0.50
    dr.ellipse((cx_side - hd * 0.5, top, cx_side + hd * 0.5, chin), fill=clay)
    dr.rectangle((cx_side - nw * 0.42, chin - 4, cx_side + nw * 0.42, neck + 8), fill=clay)
    side_pts = [
        (cx_side - nw * 0.44, neck),
        (cx_side + torso_d * 0.48, bust),
        (cx_side + torso_d * 0.36, waist),
        (cx_side + torso_d * 0.45, hip),
        (cx_side + torso_d * 0.32, crotch + 20),
        (cx_side - torso_d * 0.48, crotch + 20),
        (cx_side - torso_d * 0.56, hip),
        (cx_side - torso_d * 0.34, waist),
        (cx_side - torso_d * 0.42, sho),
    ]
    dr.polygon(side_pts, fill=suit)
    dr.line([(cx_side, crotch), (cx_side + 6, knee), (cx_side, ankle)], fill=clay, width=max(4, int(thigh_w * 0.78)))
    dr.ellipse((cx_side - 18, ankle - 4, cx_side + 58, FLOOR_Y), fill=clay)
    dr.line([(cx_side - 6, sho + 10), (cx_side, waist + 12), (cx_side + 12, crotch + 34)], fill=clay, width=max(4, int(7.0 * PX)))

    return {"kind": "human_mannequin", "px_per_cm": PX, "applied_spec": merged}


def _draw_object_metric_blueprint(dr: ImageDraw.ImageDraw, spec: dict[str, Any]) -> dict[str, Any]:
    W, H, FLOOR_Y = 1254, 1254, 1140
    shape = str(spec.get("shape") or "mug").strip().lower()
    height_cm = _as_float(spec, "height_cm", 9.5, low=1.5, high=150.0)
    width_cm = _as_float(spec, "width_cm", 8.2, low=1.5, high=150.0)
    depth_cm = _as_float(spec, "depth_cm", width_cm, low=1.5, high=150.0)
    handle_side = str(spec.get("handle_side") or ("right" if shape == "mug" else "none")).strip().lower()
    scale_anchor = str(spec.get("scale_anchor") or "hand").strip().lower()

    # Keep a consistent tabletop ruler (28 px/cm) for standard products <= 34 cm,
    # scaling cleanly for taller objects so the entire blueprint fits inside 1254x1254.
    max_dim = max(height_cm, width_cm, depth_cm)
    px = 28.0 if max_dim <= 34.0 else max(4.0, 950.0 / max_dim)

    clay = (135, 148, 165)
    clay_dark = (88, 98, 112)
    clay_light = (165, 176, 190)

    dr.line([(90, FLOOR_Y), (W - 90, FLOOR_Y)], fill=(224, 224, 224), width=2)

    obj_h = height_cm * px
    obj_w = width_cm * px
    obj_d = depth_cm * px
    top_y = FLOOR_Y - obj_h

    def draw_body(cx: float, body_w: float, *, with_handle: bool) -> None:
        x0, x1 = cx - body_w / 2, cx + body_w / 2
        if shape == "bottle":
            neck_w = max(14.0, body_w * 0.36)
            shoulder_y = top_y + obj_h * 0.28
            cap_y = top_y + obj_h * 0.08
            dr.rounded_rectangle((x0, shoulder_y, x1, FLOOR_Y), radius=max(8, int(body_w * 0.14)), fill=clay)
            dr.polygon(
                [
                    (cx - neck_w / 2, shoulder_y),
                    (cx + neck_w / 2, shoulder_y),
                    (x1, shoulder_y + obj_h * 0.06),
                    (x0, shoulder_y + obj_h * 0.06),
                ],
                fill=clay,
            )
            dr.rectangle((cx - neck_w / 2, cap_y, cx + neck_w / 2, shoulder_y + 2), fill=clay_light)
            dr.rectangle((cx - neck_w * 0.56, top_y, cx + neck_w * 0.56, cap_y), fill=clay_dark)
        elif shape == "box":
            dr.rounded_rectangle((x0, top_y, x1, FLOOR_Y), radius=6, fill=clay)
            dr.line([(x0, top_y + obj_h * 0.18), (x1, top_y + obj_h * 0.18)], fill=clay_dark, width=3)
        else:
            # mug or cylinder
            dr.rounded_rectangle((x0, top_y, x1, FLOOR_Y), radius=max(6, int(body_w * 0.08)), fill=clay)
            dr.ellipse((x0, top_y - min(14.0, body_w * 0.08), x1, top_y + min(14.0, body_w * 0.08)), fill=clay_light)
            if with_handle and handle_side in {"left", "right"}:
                hw = max(18.0, body_w * 0.34)
                hy0 = top_y + obj_h * 0.18
                hy1 = FLOOR_Y - obj_h * 0.20
                if handle_side == "right":
                    hx0, hx1 = x1 - 4, x1 + hw
                    dr.arc((hx0 - hw * 0.4, hy0, hx1, hy1), start=-90, end=90, fill=clay_dark, width=max(8, int(px * 0.65)))
                else:
                    hx0, hx1 = x0 - hw, x0 + 4
                    dr.arc((hx0, hy0, hx1 + hw * 0.4, hy1), start=90, end=270, fill=clay_dark, width=max(8, int(px * 0.65)))

    # Front elevation (left) + Side elevation (center)
    draw_body(W * 0.30, obj_w, with_handle=True)
    draw_body(W * 0.60, obj_d, with_handle=(shape == "mug" and handle_side in {"left", "right"}))

    # Optional scale anchor (right): 18 cm reference hand silhouette or 10 cm neutral scale bar
    if scale_anchor == "hand":
        hand_h = 18.0 * px
        palm_w = 8.4 * px
        hx = W * 0.82
        hand_top = FLOOR_Y - hand_h
        palm_top = FLOOR_Y - 10.0 * px
        dr.rounded_rectangle((hx - palm_w / 2, palm_top, hx + palm_w / 2, FLOOR_Y), radius=max(8, int(palm_w * 0.2)), fill=clay_light)
        finger_xs = [-0.36, -0.12, 0.12, 0.36]
        finger_lens = [7.0, 8.0, 7.4, 5.8]
        fw = max(6.0, palm_w * 0.19)
        for frac, flen in zip(finger_xs, finger_lens):
            fx = hx + frac * palm_w
            dr.rounded_rectangle((fx - fw / 2, FLOOR_Y - (10.0 + flen) * px, fx + fw / 2, palm_top + 6), radius=int(fw / 2), fill=clay_light)
        # Thumb
        dr.line([(hx - palm_w * 0.45, FLOOR_Y - 3.5 * px), (hx - palm_w * 0.85, FLOOR_Y - 8.2 * px)], fill=clay_light, width=max(6, int(fw * 1.1)))
    elif scale_anchor == "bar":
        bar_h = 10.0 * px
        bx = W * 0.82
        dr.rectangle((bx - 12, FLOOR_Y - bar_h, bx + 12, FLOOR_Y), fill=clay_dark)
        dr.rectangle((bx - 22, FLOOR_Y - bar_h, bx + 22, FLOOR_Y - bar_h + 4), fill=clay_dark)
        dr.rectangle((bx - 22, FLOOR_Y - 4, bx + 22, FLOOR_Y), fill=clay_dark)

    return {
        "kind": "object_metric",
        "px_per_cm": px,
        "applied_spec": {
            "shape": shape,
            "height_cm": height_cm,
            "width_cm": width_cm,
            "depth_cm": depth_cm,
            "handle_side": handle_side,
            "scale_anchor": scale_anchor,
        },
    }


def _draw_pet_proportion_blueprint(dr: ImageDraw.ImageDraw, spec: dict[str, Any]) -> dict[str, Any]:
    W, H, FLOOR_Y = 1254, 1254, 1140
    shoulder_cm = _as_float(spec, "shoulder_cm", 30.0, low=10.0, high=120.0)
    body_length_cm = _as_float(spec, "body_length_cm", 56.0, low=15.0, high=180.0)
    head_cm = _as_float(spec, "head_cm", 16.0, low=6.0, high=50.0)
    leg_ratio = _as_float(spec, "leg_ratio", 0.42, low=0.18, high=0.68)
    ear_style = str(spec.get("ear_style") or "upright").strip().lower()

    px = min(13.0, 740.0 / max(body_length_cm + head_cm, shoulder_cm * 1.5, 40.0))
    clay = (135, 148, 165)
    clay_dark = (65, 70, 78)

    dr.line([(90, FLOOR_Y), (W - 90, FLOOR_Y)], fill=(224, 224, 224), width=2)

    sh_px = shoulder_cm * px
    bl_px = body_length_cm * px
    hd_px = head_cm * px
    leg_px = sh_px * leg_ratio
    torso_h = max(18.0, sh_px - leg_px)
    back_y = FLOOR_Y - sh_px
    belly_y = FLOOR_Y - leg_px

    # Side profile (left-center)
    cx = W * 0.36
    tx0 = cx - bl_px * 0.5
    tx1 = cx + bl_px * 0.5
    dr.rounded_rectangle((tx0, back_y, tx1, belly_y), radius=max(12, int(torso_h * 0.42)), fill=clay)
    # Legs (front + rear pairs)
    leg_w = max(10, int(hd_px * 0.24))
    for lx in (tx0 + leg_w * 0.9, tx0 + leg_w * 2.0, tx1 - leg_w * 2.0, tx1 - leg_w * 0.9):
        dr.line([(lx, belly_y - 8), (lx, FLOOR_Y - 6)], fill=clay, width=leg_w)
        dr.ellipse((lx - leg_w * 0.7, FLOOR_Y - 12, lx + leg_w * 0.7, FLOOR_Y), fill=clay_dark)
    # Neck + Head + Snout
    head_cx = tx1 + hd_px * 0.18
    head_cy = back_y - hd_px * 0.28
    dr.line([(tx1 - hd_px * 0.2, back_y + torso_h * 0.2), (head_cx, head_cy)], fill=clay, width=max(12, int(hd_px * 0.52)))
    dr.ellipse((head_cx - hd_px * 0.48, head_cy - hd_px * 0.45, head_cx + hd_px * 0.48, head_cy + hd_px * 0.45), fill=clay)
    dr.rounded_rectangle((head_cx + hd_px * 0.22, head_cy - hd_px * 0.12, head_cx + hd_px * 0.78, head_cy + hd_px * 0.26), radius=8, fill=clay_dark)
    # Ears
    if ear_style == "floppy":
        dr.ellipse((head_cx - hd_px * 0.26, head_cy - hd_px * 0.2, head_cx + hd_px * 0.04, head_cy + hd_px * 0.42), fill=clay_dark)
    elif ear_style == "rounded":
        dr.ellipse((head_cx - hd_px * 0.28, head_cy - hd_px * 0.62, head_cx + hd_px * 0.04, head_cy - hd_px * 0.22), fill=clay_dark)
    else:
        dr.polygon([(head_cx - hd_px * 0.22, head_cy - hd_px * 0.35), (head_cx - hd_px * 0.05, head_cy - hd_px * 0.85), (head_cx + hd_px * 0.12, head_cy - hd_px * 0.32)], fill=clay_dark)
    # Tail
    dr.line([(tx0 + 6, back_y + 12), (tx0 - hd_px * 0.45, back_y - hd_px * 0.35)], fill=clay_dark, width=max(8, int(hd_px * 0.18)))

    # Front orthographic view (right)
    fx = W * 0.78
    chest_w = max(24.0, torso_h * 0.92)
    dr.rounded_rectangle((fx - chest_w * 0.5, back_y, fx + chest_w * 0.5, belly_y), radius=max(10, int(chest_w * 0.35)), fill=clay)
    for sign in (-1, 1):
        flx = fx + sign * chest_w * 0.26
        dr.line([(flx, belly_y - 6), (flx, FLOOR_Y - 6)], fill=clay, width=leg_w)
        dr.ellipse((flx - leg_w * 0.65, FLOOR_Y - 12, flx + leg_w * 0.65, FLOOR_Y), fill=clay_dark)
    dr.ellipse((fx - hd_px * 0.45, head_cy - hd_px * 0.45, fx + hd_px * 0.45, head_cy + hd_px * 0.45), fill=clay)
    for sign in (-1, 1):
        if ear_style == "floppy":
            dr.ellipse((fx + sign * hd_px * 0.35 - 12, head_cy - hd_px * 0.15, fx + sign * hd_px * 0.35 + 12, head_cy + hd_px * 0.42), fill=clay_dark)
        elif ear_style == "rounded":
            dr.ellipse((fx + sign * hd_px * 0.3 - 14, head_cy - hd_px * 0.62, fx + sign * hd_px * 0.3 + 14, head_cy - hd_px * 0.22), fill=clay_dark)
        else:
            dr.polygon(
                [
                    (fx + sign * hd_px * 0.15, head_cy - hd_px * 0.35),
                    (fx + sign * hd_px * 0.34, head_cy - hd_px * 0.85),
                    (fx + sign * hd_px * 0.42, head_cy - hd_px * 0.25),
                ],
                fill=clay_dark,
            )

    return {
        "kind": "pet_proportion",
        "px_per_cm": px,
        "applied_spec": {
            "shoulder_cm": shoulder_cm,
            "body_length_cm": body_length_cm,
            "head_cm": head_cm,
            "leg_ratio": leg_ratio,
            "ear_style": ear_style,
        },
    }


def _draw_vehicle_geometry_blueprint(dr: ImageDraw.ImageDraw, spec: dict[str, Any]) -> dict[str, Any]:
    W, H, FLOOR_Y = 1254, 1254, 1140
    wheel_d_cm = _as_float(spec, "wheel_diameter_cm", 50.8, low=15.0, high=110.0)
    wheelbase_cm = _as_float(spec, "wheelbase_cm", 100.0, low=40.0, high=220.0)
    frame_h_cm = _as_float(spec, "frame_height_cm", 52.0, low=20.0, high=120.0)
    bar_h_cm = _as_float(spec, "bar_height_cm", 98.0, low=35.0, high=150.0)
    saddle_h_cm = _as_float(spec, "saddle_height_cm", 92.0, low=30.0, high=140.0)

    total_len_cm = wheelbase_cm + wheel_d_cm
    max_h_cm = max(bar_h_cm, saddle_h_cm, wheel_d_cm)
    px = min(6.2, 920.0 / max(total_len_cm, max_h_cm, 60.0))

    clay = (135, 148, 165)
    dark = (65, 70, 78)
    tire_w = max(8, int(4.0 * px))
    tube_w = max(6, int(3.2 * px))

    dr.line([(90, FLOOR_Y), (W - 90, FLOOR_Y)], fill=(224, 224, 224), width=2)

    r_px = (wheel_d_cm * 0.5) * px
    wb_px = wheelbase_cm * px
    cx = W * 0.50
    rear_x = cx - wb_px * 0.5
    front_x = cx + wb_px * 0.5
    axle_y = FLOOR_Y - r_px

    for wx in (rear_x, front_x):
        dr.ellipse((wx - r_px, axle_y - r_px, wx + r_px, axle_y + r_px), outline=dark, width=tire_w)
        dr.ellipse((wx - r_px * 0.84, axle_y - r_px * 0.84, wx + r_px * 0.84, axle_y + r_px * 0.84), outline=clay, width=max(3, tire_w // 2))
        dr.ellipse((wx - 8, axle_y - 8, wx + 8, axle_y + 8), fill=dark)

    bb_x = rear_x + wb_px * 0.42
    bb_y = FLOOR_Y - max(22.0, wheel_d_cm * 0.42) * px
    seat_top_x = bb_x - wb_px * 0.14
    seat_top_y = FLOOR_Y - frame_h_cm * px
    head_top_x = front_x - wb_px * 0.18
    head_top_y = FLOOR_Y - max(frame_h_cm * 1.05, wheel_d_cm * 0.95) * px
    bar_y = FLOOR_Y - bar_h_cm * px
    saddle_y = FLOOR_Y - saddle_h_cm * px

    # Frame triangles + fork + stem
    for a, b in (
        ((rear_x, axle_y), (bb_x, bb_y)),
        ((rear_x, axle_y), (seat_top_x, seat_top_y)),
        ((bb_x, bb_y), (seat_top_x, seat_top_y)),
        ((bb_x, bb_y), (head_top_x, head_top_y)),
        ((seat_top_x, seat_top_y), (head_top_x, head_top_y)),
        ((front_x, axle_y), (head_top_x, head_top_y)),
        ((head_top_x, head_top_y), (head_top_x - 6, bar_y)),
        ((seat_top_x, seat_top_y), (seat_top_x - 6, saddle_y)),
    ):
        dr.line([a, b], fill=clay, width=tube_w)

    # Saddle & handlebars
    dr.rounded_rectangle((seat_top_x - 36, saddle_y - 8, seat_top_x + 28, saddle_y + 8), radius=6, fill=dark)
    dr.line([(head_top_x - 6, bar_y), (head_top_x + 26, bar_y - 4)], fill=dark, width=max(8, tube_w))
    dr.ellipse((bb_x - r_px * 0.28, bb_y - r_px * 0.28, bb_x + r_px * 0.28, bb_y + r_px * 0.28), outline=dark, width=max(4, tube_w // 2))

    return {
        "kind": "vehicle_geometry",
        "px_per_cm": px,
        "applied_spec": {
            "wheel_diameter_cm": wheel_d_cm,
            "wheelbase_cm": wheelbase_cm,
            "frame_height_cm": frame_h_cm,
            "bar_height_cm": bar_h_cm,
            "saddle_height_cm": saddle_h_cm,
        },
    }


def render_scale_blueprint(
    category: str,
    metric_spec: dict[str, Any] | None = None,
    *,
    output_dir: Path,
    filename_hint: str = "blueprint",
) -> dict[str, Any]:
    """Render a deterministic #FFFFFF 1254x1254 geometric scale blueprint with zero text."""
    cat = normalize_category(category)
    profile = get_category_profile(cat)
    spec = {**deepcopy(profile.get("default_metric_spec") or {}), **dict(metric_spec or {})}

    kind = str(profile.get("blueprint_kind") or "object_metric")
    if cat == "custom" and ("preset" in spec or ("height_cm" in spec and "sho_w" in spec)):
        kind = "human_mannequin"
    elif cat == "custom" and "wheel_diameter_cm" in spec:
        kind = "vehicle_geometry"
    elif cat == "custom" and "shoulder_cm" in spec:
        kind = "pet_proportion"

    im = Image.new("RGB", (1254, 1254), (255, 255, 255))
    dr = ImageDraw.Draw(im)

    if kind == "human_mannequin":
        # If caller explicitly selected a preset without overriding individual measurements,
        # resolve the preset first so default_metric_spec keys do not shadow it.
        raw_caller = dict(metric_spec or {})
        if raw_caller.get("preset") in HUMAN_BODY_PRESETS:
            hm_spec = {**deepcopy(HUMAN_BODY_PRESETS[raw_caller["preset"]]), **raw_caller}
        else:
            hm_spec = spec
        meta = _draw_human_mannequin_blueprint(dr, hm_spec)
    elif kind == "pet_proportion":
        meta = _draw_pet_proportion_blueprint(dr, spec)
    elif kind == "vehicle_geometry":
        meta = _draw_vehicle_geometry_blueprint(dr, spec)
    else:
        meta = _draw_object_metric_blueprint(dr, spec)

    output_dir.mkdir(parents=True, exist_ok=True)
    safe_stem = re.sub(r"[^a-zA-Z0-9_-]+", "_", Path(filename_hint or "blueprint").stem).strip("_")[:36] or "blueprint"
    target = output_dir / f"{safe_stem}_{uuid.uuid4().hex[:8]}.png"
    im.save(target, "PNG", optimize=True)
    return {
        "uri": str(target),
        "width": 1254,
        "height": 1254,
        "category": cat,
        **meta,
    }


def build_assembly_plan(
    category: str,
    cards: list[dict[str, Any]],
    special_modifications: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Compute ordered references, 2->1 structural fusion requirement, and prompt scaffolds."""
    cat = normalize_category(category)
    mods = merged_special_modifications(cat, special_modifications)

    by_axis: dict[str, list[dict[str, Any]]] = {}
    for card in cards:
        axis = normalize_axis(card.get("axis"))
        by_axis.setdefault(axis, []).append(card)

    def _with_uri(axis_name: str) -> list[dict[str, Any]]:
        return [c for c in by_axis.get(axis_name, []) if str(c.get("uri") or "").strip()]

    fused_cards = _with_uri("fused_structure")
    pose_cards = _with_uri("pose")
    geom_cards = _with_uri("geometry")
    identity_cards = _with_uri("identity")
    modifier_cards = _with_uri("modifier")
    extra_cards = [
        c
        for axis_name, items in by_axis.items()
        if axis_name not in CANONICAL_AXES
        for c in items
        if str(c.get("uri") or "").strip()
    ]

    has_geometry = bool(geom_cards)
    has_pose = bool(pose_cards)
    has_fused = bool(fused_cards)
    requires_structural_fusion = has_geometry and has_pose and not has_fused

    ordered_cards: list[dict[str, Any]] = []
    if has_fused:
        ordered_cards.append(fused_cards[0])
    elif has_pose:
        ordered_cards.append(pose_cards[0])
    elif has_geometry:
        ordered_cards.append(geom_cards[0])

    ordered_cards.extend(identity_cards)
    ordered_cards.extend(modifier_cards)
    ordered_cards.extend(extra_cards)

    ordered_uris = [str(c.get("uri")).strip() for c in ordered_cards if str(c.get("uri") or "").strip()]
    warnings: list[str] = []
    if requires_structural_fusion:
        warnings.append(
            "Both Geometry (scale) and Pose (angle) cards exist without a Fused Structure card. "
            "Run 2->1 fusion (`geometry` + `pose` -> `fused_structure`) first so Pose does not override true proportions."
        )

    unwashed = [
        str(c.get("axis") or "")
        for c in ordered_cards
        if str(c.get("status") or "raw").lower() == "raw"
    ]
    if unwashed:
        warnings.append(f"Raw unwashed cards in assembly ({', '.join(unwashed)}); wash onto #FFFFFF cards for higher certainty.")

    fusion_prompt = ""
    if has_geometry and has_pose:
        fusion_prompt = (
            "Pure #FFFFFF studio single-subject matte cool-grey clay structural proxy.\n"
            "Take ONLY the camera angle, posture, and articulation from Image 1 (Pose Card), "
            "and strictly replace all scale, height-to-width proportions, and silhouette ratios with Image 2 (Geometry/Scale Card). "
            "Output one centered single subject (never keep multi-view layouts). "
            f"Category fusion rule: {mods.get('fusion_rule', '')}"
        ).strip()

    prompt_parts = [
        "Commercial studio photograph on #FFFFFF seamless background (or target scene per brief).",
        f"[Image 1 — Structure & Scale Lock]: Follow Image 1 strictly for posture, camera elevation, and physical proportions. {mods.get('anti_bleed_clause', '')}".strip(),
    ]
    if identity_cards:
        prompt_parts.append(
            f"[Identity / Surface Lock]: Preserve 1:1 surface details, markings, and features from the Identity card(s). Keep: {mods.get('preserve_details', '')}."
        )
    if modifier_cards:
        prompt_parts.append(
            "[Modifier Lock]: Apply every accessory/outfit/attachment detail accurately without altering structural scale."
        )
    if mods.get("avoid"):
        prompt_parts.append(f"[Avoid]: {mods['avoid']}.")

    return {
        "category": cat,
        "requires_structural_fusion": requires_structural_fusion,
        "ready": bool(ordered_uris) and not requires_structural_fusion,
        "ordered_reference_uris": ordered_uris,
        "ordered_reference_cards": [
            {
                "id": c.get("id"),
                "axis": c.get("axis"),
                "label": c.get("label"),
                "status": c.get("status"),
                "uri": c.get("uri"),
            }
            for c in ordered_cards
        ],
        "special_modifications": mods,
        "warnings": warnings,
        "fusion_prompt": fusion_prompt,
        "assembly_prompt_scaffold": "\n".join(prompt_parts),
    }


def serialize_dimension_card(row: AssetDimensionCard) -> dict[str, Any]:
    return {
        "id": row.id,
        "asset_id": row.asset_id,
        "axis": row.axis,
        "label": row.label,
        "status": row.status,
        "uri": row.uri,
        "source_uri": row.source_uri,
        "prompt_used": row.prompt_used,
        "metric_spec": dict(row.metric_spec or {}),
        "category_overrides": dict(row.category_overrides or {}),
        "sort_order": int(row.sort_order or 0),
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def serialize_reusable_asset(row: ReusableAsset) -> dict[str, Any]:
    cards = [serialize_dimension_card(c) for c in (row.cards or [])]
    merged_mods = merged_special_modifications(row.category, row.special_modifications)
    assembly = build_assembly_plan(row.category, cards, merged_mods)
    return {
        "id": row.id,
        "workspace_project_id": row.workspace_project_id,
        "scope": "project" if row.workspace_project_id else "shared",
        "name": row.name,
        "slug": row.slug,
        "category": row.category,
        "description": row.description,
        "metric_spec": dict(row.metric_spec or {}),
        "special_modifications": merged_mods,
        "special_modifications_overrides": dict(row.special_modifications or {}),
        "tags": list(row.tags or []),
        "cards": cards,
        "assembly": assembly,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def list_reusable_assets(
    db: Session,
    *,
    workspace_project_id: str | None = None,
    include_shared: bool = True,
    category: str | None = None,
    query: str | None = None,
) -> list[ReusableAsset]:
    stmt = select(ReusableAsset).order_by(ReusableAsset.updated_at.desc(), ReusableAsset.created_at.desc())
    clean_proj = (workspace_project_id or "").strip() or None
    if clean_proj:
        if include_shared:
            stmt = stmt.where(
                or_(
                    ReusableAsset.workspace_project_id == clean_proj,
                    ReusableAsset.workspace_project_id.is_(None),
                )
            )
        else:
            stmt = stmt.where(ReusableAsset.workspace_project_id == clean_proj)
    elif not include_shared:
        stmt = stmt.where(ReusableAsset.workspace_project_id.is_not(None))

    if category and category.strip():
        stmt = stmt.where(ReusableAsset.category == normalize_category(category))

    rows = list(db.scalars(stmt).all())
    clean_q = (query or "").strip().lower()
    if clean_q:
        rows = [
            row
            for row in rows
            if clean_q in (row.name or "").lower()
            or clean_q in (row.description or "").lower()
            or any(clean_q in str(t).lower() for t in (row.tags or []))
        ]
    return rows


def get_reusable_asset(db: Session, asset_id: str) -> ReusableAsset | None:
    clean = (asset_id or "").strip()
    if not clean:
        return None
    return db.get(ReusableAsset, clean)


def create_reusable_asset(db: Session, payload: dict[str, Any]) -> ReusableAsset:
    name = str(payload.get("name") or "").strip()
    if not name:
        raise ValueError("name is required")
    cat = normalize_category(payload.get("category"))
    profile = get_category_profile(cat)
    proj_id = (payload.get("workspace_project_id") or "").strip() or None
    metric_spec = dict(profile.get("default_metric_spec") or {})
    if isinstance(payload.get("metric_spec"), dict):
        metric_spec.update(payload["metric_spec"])
    mods = dict(payload.get("special_modifications") or {})
    tags = [str(t).strip() for t in (payload.get("tags") or []) if str(t).strip()][:20]

    row = ReusableAsset(
        workspace_project_id=proj_id,
        name=name[:160],
        slug=_slugify(payload.get("slug") or name),
        category=cat,
        description=str(payload.get("description") or "").strip(),
        metric_spec=metric_spec,
        special_modifications=mods,
        tags=tags,
    )
    db.add(row)
    db.flush()
    return row


def update_reusable_asset(db: Session, asset_id: str, updates: dict[str, Any]) -> ReusableAsset | None:
    row = get_reusable_asset(db, asset_id)
    if row is None:
        return None
    if "name" in updates and updates["name"] is not None:
        clean = str(updates["name"]).strip()
        if not clean:
            raise ValueError("name cannot be empty")
        row.name = clean[:160]
        row.slug = _slugify(clean)
    if "workspace_project_id" in updates:
        row.workspace_project_id = (updates["workspace_project_id"] or "").strip() or None
    if "category" in updates and updates["category"] is not None:
        row.category = normalize_category(updates["category"])
    if "description" in updates and updates["description"] is not None:
        row.description = str(updates["description"]).strip()
    if "metric_spec" in updates and isinstance(updates["metric_spec"], dict):
        row.metric_spec = dict(updates["metric_spec"])
    if "special_modifications" in updates and isinstance(updates["special_modifications"], dict):
        row.special_modifications = dict(updates["special_modifications"])
    if "tags" in updates and isinstance(updates["tags"], list):
        row.tags = [str(t).strip() for t in updates["tags"] if str(t).strip()][:20]
    row.updated_at = _utcnow()
    db.add(row)
    db.flush()
    return row


def delete_reusable_asset(db: Session, asset_id: str) -> bool:
    row = get_reusable_asset(db, asset_id)
    if row is None:
        return False
    asset_dir = get_settings().assets_dir / "dimension_cards" / row.id
    db.delete(row)
    db.flush()
    if asset_dir.exists() and asset_dir.is_dir():
        shutil.rmtree(asset_dir, ignore_errors=True)
    return True


def _persist_card_image(
    asset_id: str,
    axis: str,
    *,
    uri: str | None = None,
    local_path: str | None = None,
    data_uri: str | None = None,
    image_bytes: bytes | None = None,
    filename: str | None = None,
    root: Path | None = None,
) -> str:
    clean_uri = (uri or "").strip()
    if clean_uri and not (local_path or data_uri or image_bytes):
        return clean_uri

    raw: bytes
    if image_bytes:
        raw = image_bytes
    elif data_uri:
        match = _DATA_URI_RE.match(data_uri.strip())
        if not match:
            raise ValueError("Invalid data_uri image payload")
        raw = base64.b64decode(re.sub(r"\s+", "", match.group(2)))
    elif local_path:
        cand = Path(local_path.strip()).expanduser()
        bases = [cand] if cand.is_absolute() else [Path(root or Path.cwd()) / cand, Path.cwd() / cand]
        resolved = next((p.resolve() for p in bases if p.is_file()), None)
        if resolved is None:
            raise ValueError(f"Local image file not found: {local_path}")
        raw = resolved.read_bytes()
    else:
        return ""

    try:
        with Image.open(io.BytesIO(raw)) as img:
            img.verify()
        with Image.open(io.BytesIO(raw)) as img:
            fmt = (img.format or "PNG").upper()
    except Exception as exc:
        raise ValueError(f"Payload is not a valid image: {exc}") from exc

    ext = _IMAGE_FORMAT_TO_EXT.get(fmt, "png")
    stem = re.sub(r"[^a-zA-Z0-9_-]+", "_", Path(filename or axis).stem).strip("_")[:32] or axis
    target_dir = get_settings().assets_dir / "dimension_cards" / asset_id
    target_dir.mkdir(parents=True, exist_ok=True)
    target_path = target_dir / f"{axis}_{stem}_{uuid.uuid4().hex[:8]}.{ext}"
    target_path.write_bytes(raw)
    return str(target_path)


def upsert_dimension_card(
    db: Session,
    asset_id: str,
    payload: dict[str, Any],
    *,
    root: Path | None = None,
) -> AssetDimensionCard:
    asset = get_reusable_asset(db, asset_id)
    if asset is None:
        raise LookupError(f"Reusable asset '{asset_id}' not found")

    card_id = (payload.get("card_id") or payload.get("id") or "").strip() or None
    axis = normalize_axis(payload.get("axis"))
    status = normalize_status(payload.get("status") or "raw")
    label = str(payload.get("label") or "").strip()[:128]
    if not label:
        profile = get_category_profile(asset.category)
        slot_match = next((s for s in profile.get("default_slots", []) if s["axis"] == axis), None)
        label = slot_match["label_en"] if slot_match else axis.replace("_", " ").title()

    stored_uri = _persist_card_image(
        asset.id,
        axis,
        uri=payload.get("uri"),
        local_path=payload.get("local_path"),
        data_uri=payload.get("data_uri"),
        image_bytes=payload.get("image_bytes"),
        filename=payload.get("filename"),
        root=root,
    )

    existing: AssetDimensionCard | None = None
    if card_id:
        existing = db.get(AssetDimensionCard, card_id)
        if existing is not None and existing.asset_id != asset.id:
            existing = None
    elif axis in CANONICAL_AXES and not payload.get("allow_duplicate"):
        existing = db.scalar(
            select(AssetDimensionCard)
            .where(AssetDimensionCard.asset_id == asset.id, AssetDimensionCard.axis == axis)
            .limit(1)
        )

    if existing is None:
        sort_order = int(payload.get("sort_order") or (CANONICAL_AXES.index(axis) if axis in CANONICAL_AXES else len(asset.cards) + 5))
        card = AssetDimensionCard(
            asset_id=asset.id,
            axis=axis,
            label=label,
            status=status,
            uri=stored_uri,
            source_uri=str(payload.get("source_uri") or "").strip()[:1024],
            prompt_used=str(payload.get("prompt_used") or "").strip(),
            metric_spec=dict(payload.get("metric_spec") or {}),
            category_overrides=dict(payload.get("category_overrides") or {}),
            sort_order=sort_order,
        )
        db.add(card)
    else:
        existing.axis = axis
        existing.label = label
        existing.status = status
        if stored_uri:
            existing.uri = stored_uri
        if "source_uri" in payload and payload["source_uri"] is not None:
            existing.source_uri = str(payload["source_uri"]).strip()[:1024]
        if "prompt_used" in payload and payload["prompt_used"] is not None:
            existing.prompt_used = str(payload["prompt_used"]).strip()
        if isinstance(payload.get("metric_spec"), dict):
            existing.metric_spec = dict(payload["metric_spec"])
        if isinstance(payload.get("category_overrides"), dict):
            existing.category_overrides = dict(payload["category_overrides"])
        if "sort_order" in payload and payload["sort_order"] is not None:
            existing.sort_order = int(payload["sort_order"])
        existing.updated_at = _utcnow()
        card = existing
        db.add(card)

    asset.updated_at = _utcnow()
    db.add(asset)
    db.flush()
    db.refresh(asset)
    return card


def delete_dimension_card(db: Session, asset_id: str, card_id: str) -> bool:
    card = db.get(AssetDimensionCard, card_id)
    if card is None or card.asset_id != asset_id:
        return False
    asset = card.asset
    db.delete(card)
    if asset is not None:
        db.expire(asset, ["cards"])
    db.flush()
    return True


def generate_blueprint_card(
    db: Session,
    asset_id: str,
    *,
    metric_spec: dict[str, Any] | None = None,
    label: str = "",
) -> tuple[AssetDimensionCard, dict[str, Any]]:
    asset = get_reusable_asset(db, asset_id)
    if asset is None:
        raise LookupError(f"Reusable asset '{asset_id}' not found")
    combined_spec = {**dict(asset.metric_spec or {}), **dict(metric_spec or {})}
    out_dir = get_settings().assets_dir / "dimension_cards" / asset.id
    rendered = render_scale_blueprint(
        asset.category,
        combined_spec,
        output_dir=out_dir,
        filename_hint=f"{asset.slug or 'asset'}_geometry",
    )
    if metric_spec:
        asset.metric_spec = combined_spec
        db.add(asset)
    card = upsert_dimension_card(
        db,
        asset.id,
        {
            "axis": "geometry",
            "label": label or get_category_profile(asset.category)["default_slots"][1]["label_en"],
            "status": "blueprint",
            "uri": rendered["uri"],
            "metric_spec": rendered["applied_spec"],
        },
    )
    return card, rendered


_STARTER_ASSET_DEFINITIONS: tuple[dict[str, Any], ...] = (
    {
        "slug": "nordic-ceramic-mug-12oz",
        "name": "Nordic Ceramic Mug 12oz",
        "category": "product_object",
        "shared": False,
        "description": "Matte speckled stoneware mug (9.6cm tall × 8.2cm rim) for lifestyle and tabletop hand-scale consistency.",
        "tags": ["ceramic", "mug", "drinkware", "12oz"],
        "metric_spec": {
            "height_cm": 9.6,
            "diameter_cm": 8.2,
            "width_cm": 11.4,
            "depth_cm": 8.2,
            "handle_side": "right",
            "scale_anchor": "hand",
        },
        "special_modifications": {
            "wash_notes": "Wash into 1:1 #FFFFFF front + handle side + glaze macro close-up; preserve embossed bottom stamp.",
            "preserve_details": "Speckled glaze grain, 8.2cm tapered rim, single D-ring handle thickness",
        },
    },
    {
        "slug": "corgi-mascot-milo",
        "name": "Corgi Mascot · Milo",
        "category": "pet_character",
        "shared": False,
        "description": "Short-legged Pembroke Corgi brand companion (30cm shoulder) with locked white blaze and sable saddle patches.",
        "tags": ["pet", "corgi", "mascot", "campaign"],
        "metric_spec": {
            "shoulder_cm": 30.0,
            "body_length_cm": 56.0,
            "head_cm": 16.0,
            "leg_ratio": 0.42,
            "ear_style": "upright",
        },
        "special_modifications": {
            "fusion_rule": "Always fuse Breed Body Proxy (0.42 leg ratio) with Action Posture 2->1 before adding bandana or leash.",
            "preserve_details": "Asymmetric white muzzle blaze, upright tipped ears, fluffy tricolor ruff",
        },
    },
    {
        "slug": "folding-bike-x2-16in",
        "name": "16\" Folding Bike X2",
        "category": "vehicle_gear",
        "shared": False,
        "description": "Compact 16-inch urban commuter bicycle locking exact wheel circularity, wheelbase, and folding hinge frame geometry.",
        "tags": ["bike", "folding", "commuter", "gear"],
        "metric_spec": {
            "wheel_diameter_cm": 40.6,
            "wheelbase_cm": 92.0,
            "frame_height_cm": 46.0,
            "bar_height_cm": 96.0,
            "saddle_height_cm": 90.0,
        },
        "special_modifications": {
            "wash_notes": "Keep both 16-inch spoked wheels strictly circular and drivetrain side crisp on #FFFFFF.",
            "preserve_details": "Anodized latch hinge, top-tube stencil logo, tan-wall tire rims",
        },
    },
    {
        "slug": "studio-model-164cm",
        "name": "Studio Model · 164cm",
        "category": "human_apparel",
        "shared": True,
        "description": "Shared 164cm editorial studio model preset with 1cm=6.15px floor-anchored body 3-view blueprint for apparel consistency.",
        "tags": ["model", "164cm", "apparel", "shared"],
        "metric_spec": deepcopy(HUMAN_BODY_PRESETS["curvy_164"]),
        "special_modifications": {
            "fusion_rule": "Mandatory 2->1 fuse of Body Scale 3-View + Pose Mannequin before synthesizing Outfit Ghost-Mannequin + Face Card.",
            "anti_bleed_clause": "Natural skin warmth only; drape skirt/trouser pleats by fabric weight without grey clay bleed.",
        },
    },
)


def seed_starter_reusable_assets(
    db: Session,
    *,
    workspace_project_id: str | None = "example",
) -> list[ReusableAsset]:
    """Idempotently create starter Reusable Assets across categories with metric blueprints."""
    project_scope = (workspace_project_id or "example").strip() or "example"
    seeded: list[ReusableAsset] = []

    for item in _STARTER_ASSET_DEFINITIONS:
        scope = None if item["shared"] else project_scope
        stmt = select(ReusableAsset).where(ReusableAsset.slug == item["slug"])
        if scope is None:
            stmt = stmt.where(ReusableAsset.workspace_project_id.is_(None))
        else:
            stmt = stmt.where(ReusableAsset.workspace_project_id == scope)
        asset = db.scalar(stmt)
        if asset is None:
            asset = create_reusable_asset(
                db,
                {
                    "workspace_project_id": scope,
                    "name": item["name"],
                    "slug": item["slug"],
                    "category": item["category"],
                    "description": item["description"],
                    "metric_spec": deepcopy(item["metric_spec"]),
                    "special_modifications": deepcopy(item["special_modifications"]),
                    "tags": list(item["tags"]),
                },
            )
        has_geometry = any(c.axis == "geometry" and c.uri for c in (asset.cards or []))
        if not has_geometry:
            generate_blueprint_card(db, asset.id)
            db.refresh(asset)
        seeded.append(asset)

    db.flush()
    return seeded
