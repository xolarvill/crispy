import type { BoardBriefField } from "./boards";

export type CameraLightingPresetKey =
  | "cinematic_editorial"
  | "moody_ambient"
  | "raw_candid_ugc"
  | "studio_product_hero"
  | "sunlit_lifestyle"
  | "custom";

export type LensKey = "24mm_phone" | "35mm" | "50mm" | "85mm" | "macro";
export type AngleKey =
  | "eye_level"
  | "three_quarter"
  | "low_angle"
  | "high_flatlay"
  | "handheld";
export type LightDirectionKey =
  | "front"
  | "front_left"
  | "side_left"
  | "back_left"
  | "rim_back"
  | "back_right"
  | "side_right"
  | "front_right";
export type LightQualityKey =
  | "soft_window"
  | "dusk_practical"
  | "ambient_raw"
  | "softbox_rim"
  | "hard_sun";
export type ColorTempKey =
  | "cool_neutral_5200k"
  | "dual_cool_3200k"
  | "daylight_5600k"
  | "warm_golden_4200k"
  | "auto_natural";
export type TextureCueKey =
  | "shadow_detail"
  | "subtle_grain"
  | "bokeh_orbs"
  | "breeze_strands"
  | "phone_720p_pores"
  | "handheld_drift"
  | "crisp_material";
export type AvoidCueKey =
  | "no_hdr_sharpen"
  | "no_plastic_skin"
  | "no_neon_oversat"
  | "no_flat_flash"
  | "no_color_cast";

export type CameraLightingState = {
  preset: CameraLightingPresetKey;
  lens: LensKey;
  angle: AngleKey;
  lightDirection: LightDirectionKey;
  secondaryLight: boolean;
  lightQuality: LightQualityKey;
  colorTemp: ColorTempKey;
  textures: TextureCueKey[];
  avoids: AvoidCueKey[];
};

export type OptionItem<K extends string> = {
  key: K;
  shortEn: string;
  shortZh: string;
  promptEn: string;
  promptZh: string;
  visualTipEn?: string;
  visualTipZh?: string;
};

export type LensOptionItem = OptionItem<LensKey> & {
  fovScale: number;
  bgBlur: number;
};

export const LENS_OPTIONS: LensOptionItem[] = [
  {
    key: "24mm_phone",
    shortEn: "24mm Phone",
    shortZh: "24mm 手机前置",
    promptEn: "front-facing smartphone camera feel (24mm wide perspective)",
    promptZh: "手机前置直出质感（24mm 广角视角）",
    visualTipEn: "Wide context, deeper focus, slight near-perspective exaggeration.",
    visualTipZh: "视野开阔、景深较深，近大远小的手机直出透视感。",
    fovScale: 0.78,
    bgBlur: 0.5,
  },
  {
    key: "35mm",
    shortEn: "35mm",
    shortZh: "35mm",
    promptEn: "35mm lens with natural depth-of-field falloff",
    promptZh: "35mm 景深衰减",
    visualTipEn: "Balanced story framing with gentle background falloff.",
    visualTipZh: "环境与主体兼顾，自然电影感景深过渡。",
    fovScale: 0.92,
    bgBlur: 1.5,
  },
  {
    key: "50mm",
    shortEn: "50mm",
    shortZh: "50mm",
    promptEn: "50mm prime lens with creamy subject separation",
    promptZh: "50mm 定焦柔和景深虚化",
    visualTipEn: "Human-eye perspective with clean, creamy subject separation.",
    visualTipZh: "接近人眼透视，主体突出、背景柔和虚化。",
    fovScale: 1.05,
    bgBlur: 3,
  },
  {
    key: "85mm",
    shortEn: "85mm",
    shortZh: "85mm",
    promptEn: "85mm compressed perspective with crisp optical focus",
    promptZh: "85mm 中长焦空间压缩与清晰聚焦",
    visualTipEn: "Strong background compression and tight portrait/hero focus.",
    visualTipZh: "明显压缩空间、背景柔散，适合人像与商业主图。",
    fovScale: 1.22,
    bgBlur: 5.5,
  },
  {
    key: "macro",
    shortEn: "Macro",
    shortZh: "微距",
    promptEn: "close-focus macro optics highlighting fine surface craft",
    promptZh: "微距特写呈现材质细节",
    visualTipEn: "Razor-thin focus plane isolating micro-texture and craft.",
    visualTipZh: "极浅景深放大材质肌理、反光与工艺细节。",
    fovScale: 1.48,
    bgBlur: 7,
  },
];

export type AngleOptionItem = OptionItem<AngleKey> & {
  horizonY: number;
  subjectOffsetY: number;
  tiltDeg: number;
};

export const ANGLE_OPTIONS: AngleOptionItem[] = [
  {
    key: "eye_level",
    shortEn: "Eye",
    shortZh: "平视",
    promptEn: "eye-level framing",
    promptZh: "平视自然构图",
    visualTipEn: "Neutral horizon for honest, relatable product or portrait presence.",
    visualTipZh: "地平线居中，呈现平实自然的亲近视角。",
    horizonY: 96,
    subjectOffsetY: 0,
    tiltDeg: 0,
  },
  {
    key: "three_quarter",
    shortEn: "3/4",
    shortZh: "3/4",
    promptEn: "three-quarter editorial angle",
    promptZh: "3/4 立体视角",
    visualTipEn: "Shows front and side planes together for sculpted depth.",
    visualTipZh: "兼顾正面与侧面结构，立体感与杂志感最强。",
    horizonY: 90,
    subjectOffsetY: -2,
    tiltDeg: 0,
  },
  {
    key: "low_angle",
    shortEn: "Low",
    shortZh: "仰拍",
    promptEn: "subtle low-angle hero framing",
    promptZh: "微仰拍突出主体张力",
    visualTipEn: "Low horizon makes the subject feel taller and monumental.",
    visualTipZh: "压低地平线，增强主体的力量感与主角张力。",
    horizonY: 112,
    subjectOffsetY: -8,
    tiltDeg: 0,
  },
  {
    key: "high_flatlay",
    shortEn: "High",
    shortZh: "俯拍",
    promptEn: "elevated high-angle tabletop framing",
    promptZh: "高角度俯拍陈列感",
    visualTipEn: "Elevated horizon exposes tabletop layout and shadow shape.",
    visualTipZh: "抬高机位交代桌面陈列关系与完整投影轮廓。",
    horizonY: 66,
    subjectOffsetY: 10,
    tiltDeg: 0,
  },
  {
    key: "handheld",
    shortEn: "Handheld",
    shortZh: "手持",
    promptEn: "candid handheld framing",
    promptZh: "真实手持即兴视角",
    visualTipEn: "Subtle Dutch tilt conveys spontaneous, lived-in UGC energy.",
    visualTipZh: "轻微倾斜与呼吸感，强化真实随手拍氛围。",
    horizonY: 94,
    subjectOffsetY: 2,
    tiltDeg: -3.2,
  },
];

export type LightDirectionItem = OptionItem<LightDirectionKey> & {
  angleDeg: number;
  cx: number;
  cy: number;
  keyVec: [number, number];
  shadowVec: [number, number];
  isBacklit?: boolean;
};

const DIAL_CENTER = 54;
const DIAL_RADIUS = 36;

function dialPoint(angleDeg: number): { cx: number; cy: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    cx: Number((DIAL_CENTER + DIAL_RADIUS * Math.sin(rad)).toFixed(1)),
    cy: Number((DIAL_CENTER + DIAL_RADIUS * Math.cos(rad)).toFixed(1)),
  };
}

export const LIGHT_DIRECTIONS: LightDirectionItem[] = [
  {
    key: "front",
    shortEn: "Front",
    shortZh: "正面光",
    promptEn: "front-facing ambient fill",
    promptZh: "正面自然来光",
    visualTipEn: "Even front illumination minimizes harsh shadow textures.",
    visualTipZh: "正面均匀受光，弱化阴影与纹理起伏。",
    angleDeg: 0,
    keyVec: [0, -0.35],
    shadowVec: [0, 0.25],
    ...dialPoint(0),
  },
  {
    key: "front_left",
    shortEn: "Front-L",
    shortZh: "前左光",
    promptEn: "single-side 45° front-left key light",
    promptZh: "左前 45° 单侧主光",
    visualTipEn: "Classic Rembrandt-style modeling: bright left face, sculpted right shadow.",
    visualTipZh: "经典伦勃朗式 45° 塑形：左侧提亮、右侧形成立体暗面。",
    angleDeg: -45,
    keyVec: [-0.55, -0.4],
    shadowVec: [0.85, 0.2],
    ...dialPoint(-45),
  },
  {
    key: "side_left",
    shortEn: "Left",
    shortZh: "左侧光",
    promptEn: "left side directional light",
    promptZh: "左侧方向光",
    visualTipEn: "High-contrast split lighting carves texture across the surface.",
    visualTipZh: "强明暗对比的侧向分割光，最容易凸显表面肌理。",
    angleDeg: -90,
    keyVec: [-0.88, -0.15],
    shadowVec: [1.15, 0.08],
    ...dialPoint(-90),
  },
  {
    key: "back_left",
    shortEn: "Back-L",
    shortZh: "左逆光",
    promptEn: "back-left three-quarter rim light",
    promptZh: "左后轮廓逆光",
    visualTipEn: "Carves a luminous left-back rim while keeping the front moody.",
    visualTipZh: "从左后方勾亮边缘轮廓，正面保留戏剧性暗部。",
    angleDeg: -135,
    keyVec: [-0.72, -0.68],
    shadowVec: [0.65, 0.52],
    isBacklit: true,
    ...dialPoint(-135),
  },
  {
    key: "rim_back",
    shortEn: "Rim",
    shortZh: "正逆光",
    promptEn: "backlit rim separation",
    promptZh: "正后方轮廓逆光",
    visualTipEn: "Halo rim separates the silhouette cleanly against a darker backdrop.",
    visualTipZh: "正后方勾出亮边轮廓，主体从暗背景中浮现。",
    angleDeg: 180,
    keyVec: [0, -0.82],
    shadowVec: [0, 0.68],
    isBacklit: true,
    ...dialPoint(180),
  },
  {
    key: "back_right",
    shortEn: "Back-R",
    shortZh: "右逆光",
    promptEn: "back-right rim kicker",
    promptZh: "右后轮廓补光",
    visualTipEn: "Kicks a crisp highlight along the right shoulder and edge.",
    visualTipZh: "右后方斜射轮廓光，提亮右侧边缘层次。",
    angleDeg: 135,
    keyVec: [0.72, -0.68],
    shadowVec: [-0.65, 0.52],
    isBacklit: true,
    ...dialPoint(135),
  },
  {
    key: "side_right",
    shortEn: "Right",
    shortZh: "右侧光",
    promptEn: "right side directional light",
    promptZh: "右侧方向光",
    visualTipEn: "Dramatic right-side key throwing long shadows to the left.",
    visualTipZh: "右侧方向光塑形，在左侧拉出清晰长投影。",
    angleDeg: 90,
    keyVec: [0.88, -0.15],
    shadowVec: [-1.15, 0.08],
    ...dialPoint(90),
  },
  {
    key: "front_right",
    shortEn: "Front-R",
    shortZh: "前右光",
    promptEn: "front-right 45° key light",
    promptZh: "右前 45° 主光",
    visualTipEn: "Balanced 45° right key for flattering commercial dimensionality.",
    visualTipZh: "右前 45° 主光，商业感与立体过渡自然柔和。",
    angleDeg: 45,
    keyVec: [0.55, -0.4],
    shadowVec: [-0.85, 0.2],
    ...dialPoint(45),
  },
];

export function secondaryLightDirection(primary: LightDirectionKey): LightDirectionItem {
  const idx = LIGHT_DIRECTIONS.findIndex((item) => item.key === primary);
  const nextIdx = idx >= 0 ? (idx + 3) % LIGHT_DIRECTIONS.length : 4;
  return LIGHT_DIRECTIONS[nextIdx];
}

export type LightQualityOptionItem = OptionItem<LightQualityKey> & {
  shadowBlur: number;
  contrast: number;
};

export const LIGHT_QUALITY_OPTIONS: LightQualityOptionItem[] = [
  {
    key: "soft_window",
    shortEn: "Soft window",
    shortZh: "单侧柔窗光",
    promptEn: "soft diffused window light",
    promptZh: "单侧柔窗光",
    visualTipEn: "Broad diffused falloff with feathered, gentle shadow edges.",
    visualTipZh: "大面积漫射光包裹主体，阴影边缘逐渐淡开。",
    shadowBlur: 10,
    contrast: 0.72,
  },
  {
    key: "dusk_practical",
    shortEn: "Dusk + lamp",
    shortZh: "黄昏+暖灯",
    promptEn: "dusk blue-grey window light layered with 3200K warm bedside practical lamp",
    promptZh: "黄昏蓝灰窗光叠加 3200K 暖黄床头灯",
    visualTipEn: "Cool twilight shadows balanced by a glowing warm practical lamp.",
    visualTipZh: "冷灰蓝环境暗部碰撞 3200K 暖灯点光源氛围。",
    shadowBlur: 8,
    contrast: 0.9,
  },
  {
    key: "ambient_raw",
    shortEn: "Raw ambient",
    shortZh: "原生环境光",
    promptEn: "unpolished natural indoor ambient light",
    promptZh: "未修饰的原生室内环境光",
    visualTipEn: "Flatter, unpolished indoor bounce with authentic everyday realism.",
    visualTipZh: "低反差自然室内漫反射，无明显布光痕迹。",
    shadowBlur: 14,
    contrast: 0.48,
  },
  {
    key: "softbox_rim",
    shortEn: "Studio softbox",
    shortZh: "棚拍柔光箱",
    promptEn: "calibrated studio softbox with crisp rim separation",
    promptZh: "商业棚拍主柔光箱配轮廓分离光",
    visualTipEn: "Clean rectangular specular highlight paired with crisp edge separation.",
    visualTipZh: "规整柔光箱高光与锐利轮廓分离，商业质感强。",
    shadowBlur: 6,
    contrast: 0.92,
  },
  {
    key: "hard_sun",
    shortEn: "Warm sunlight",
    shortZh: "自然晴日",
    promptEn: "clean directional natural sunlight with soft shadow edges",
    promptZh: "自然通透日光带清晰柔和投影",
    visualTipEn: "Directional sun beam with bright specular crest and crisp cast shadow.",
    visualTipZh: "清晰直射光束与鲜明投影边缘，明暗通透。",
    shadowBlur: 2.5,
    contrast: 1.0,
  },
];

export type ColorTempOptionItem = OptionItem<ColorTempKey> & {
  kelvinLabel: string;
  keyColor: string;
  ambientColor: string;
  backdropTop: string;
  backdropBottom: string;
};

export const COLOR_TEMP_OPTIONS: ColorTempOptionItem[] = [
  {
    key: "cool_neutral_5200k",
    shortEn: "5200K Cool",
    shortZh: "略冷 5200K",
    promptEn: "neutral slightly cool white balance (~5200K)",
    promptZh: "中性略冷白平衡（约 5200K）",
    visualTipEn: "Clean, slightly cool editorial neutral tone.",
    visualTipZh: "清冷克制的中性编辑色调。",
    kelvinLabel: "5200K",
    keyColor: "#e6f0ff",
    ambientColor: "#64748b",
    backdropTop: "#1f2937",
    backdropBottom: "#0f172a",
  },
  {
    key: "dual_cool_3200k",
    shortEn: "Blue + 3200K",
    shortZh: "冷灰+3200K",
    promptEn: "cool twilight grey-blue contrast against 3200K amber warmth",
    promptZh: "冷灰蓝暮色与 3200K 暖黄双色温层次",
    visualTipEn: "Cinematic cold-blue ambient vs. warm amber key contrast.",
    visualTipZh: "冷灰蓝背景与 3200K 琥珀暖光的电影级双色温对撞。",
    kelvinLabel: "3200K/6500K",
    keyColor: "#fbbf24",
    ambientColor: "#3b82f6",
    backdropTop: "#1e293b",
    backdropBottom: "#0b1324",
  },
  {
    key: "daylight_5600k",
    shortEn: "5600K True",
    shortZh: "标准 5600K",
    promptEn: "color-accurate 5600K daylight balance",
    promptZh: "准确还原 5600K 日光白平衡",
    visualTipEn: "True-to-life commercial white balance for accurate product colors.",
    visualTipZh: "标准日光白平衡，准确还原商品固有色。",
    kelvinLabel: "5600K",
    keyColor: "#fffdf7",
    ambientColor: "#94a3b8",
    backdropTop: "#2b2f36",
    backdropBottom: "#17191d",
  },
  {
    key: "warm_golden_4200k",
    shortEn: "4200K Warm",
    shortZh: "暖调 4200K",
    promptEn: "warm golden-hour 4200K balance",
    promptZh: "温柔暖金 4200K 色温",
    visualTipEn: "Soft golden-hour warmth across highlights and skin tones.",
    visualTipZh: "柔和暖金高光，自带日落生活方式温度。",
    kelvinLabel: "4200K",
    keyColor: "#fde68a",
    ambientColor: "#b45309",
    backdropTop: "#2d2219",
    backdropBottom: "#17110d",
  },
  {
    key: "auto_natural",
    shortEn: "Auto WB",
    shortZh: "直出白平衡",
    promptEn: "authentic smartphone auto white balance",
    promptZh: "真实直出自动白平衡",
    visualTipEn: "Slightly imperfect auto WB for candid, unedited believability.",
    visualTipZh: "带轻微环境色倾向的自动白平衡，真实不刻意。",
    kelvinLabel: "AUTO",
    keyColor: "#f5f5f4",
    ambientColor: "#78716c",
    backdropTop: "#292524",
    backdropBottom: "#161412",
  },
];

export const TEXTURE_OPTIONS: OptionItem<TextureCueKey>[] = [
  {
    key: "shadow_detail",
    shortEn: "Shadow detail",
    shortZh: "暗部保留细节",
    promptEn: "rich shadow detail preserved",
    promptZh: "暗部保留细节",
    visualTipEn: "Lifts deep blacks so fabric folds and edges remain legible.",
    visualTipZh: "适度抬升死黑暗部，保留轮廓与织物细节。",
  },
  {
    key: "subtle_grain",
    shortEn: "Film grain",
    shortZh: "轻微高感颗粒",
    promptEn: "subtle high-ISO organic film grain",
    promptZh: "轻微高感颗粒",
    visualTipEn: "Adds fine analog luminance grain to break digital smoothness.",
    visualTipZh: "叠加细微胶片颗粒，打破 AI 塑料光滑感。",
  },
  {
    key: "bokeh_orbs",
    shortEn: "Bokeh orbs",
    shortZh: "背景散景光斑",
    promptEn: "soft background bokeh light orbs",
    promptZh: "背景散景光斑",
    visualTipEn: "Soft circular out-of-focus specular discs behind the subject.",
    visualTipZh: "背景形成柔和圆形虚化光斑，增加纵深氛围。",
  },
  {
    key: "breeze_strands",
    shortEn: "Breeze hair",
    shortZh: "晚风微动碎发",
    promptEn: "two loose cheek hair strands lifted by evening breeze",
    promptZh: "晚风带起颊边两缕碎发",
    visualTipEn: "Organic micro-motion cues that make portraits feel alive.",
    visualTipZh: "细微空气流动感，让画面更具抓拍生命力。",
  },
  {
    key: "phone_720p_pores",
    shortEn: "720p pores",
    shortZh: "720p微毛孔",
    promptEn: "subtle 720p compression texture with visible nose-wing micro-pores",
    promptZh: "720p 轻微压缩感与鼻翼可见微毛孔",
    visualTipEn: "Authentic low-polish skin micro-texture without beauty filters.",
    visualTipZh: "保留自然毛孔与轻微压缩纹理，去磨皮去 AI 味。",
  },
  {
    key: "handheld_drift",
    shortEn: "Breath drift",
    shortZh: "轻微手持漂移",
    promptEn: "subtle handheld breathing drift",
    promptZh: "轻微手持呼吸漂移",
    visualTipEn: "Subtle framing imperfection suited for real UGC video hooks.",
    visualTipZh: "轻微呼吸抖动感，适合真实口播/UGC 画面。",
  },
  {
    key: "crisp_material",
    shortEn: "Crisp texture",
    shortZh: "材质纹理清晰",
    promptEn: "tactile fabric/material micro-texture without oversharpening",
    promptZh: "真实材质肌理清晰不过度锐化",
    visualTipEn: "Highlights tactile micro-relief and surface specular sheen.",
    visualTipZh: "强化表面高光与微观质感，清晰但不过度锐化。",
  },
];

export const AVOID_OPTIONS: OptionItem<AvoidCueKey>[] = [
  {
    key: "no_hdr_sharpen",
    shortEn: "No HDR sharpen",
    shortZh: "禁HDR锐化",
    promptEn: "no HDR sharpening or artificial clarity",
    promptZh: "禁 HDR 锐化",
  },
  {
    key: "no_plastic_skin",
    shortEn: "No plastic skin",
    shortZh: "禁磨皮塑料感",
    promptEn: "no airbrushed plastic skin",
    promptZh: "禁磨皮塑料感",
  },
  {
    key: "no_neon_oversat",
    shortEn: "No oversat",
    shortZh: "禁过饱和霓虹",
    promptEn: "no oversaturated neon color grading",
    promptZh: "禁过饱和霓虹调色",
  },
  {
    key: "no_flat_flash",
    shortEn: "No flat flash",
    shortZh: "禁平直正闪",
    promptEn: "no flat frontal flash",
    promptZh: "禁平直正闪",
  },
  {
    key: "no_color_cast",
    shortEn: "No color cast",
    shortZh: "禁偏色",
    promptEn: "no unnatural color cast on product surfaces",
    promptZh: "禁商品表面偏色",
  },
];

export type CameraLightingPreset = {
  key: Exclude<CameraLightingPresetKey, "custom">;
  labelEn: string;
  labelZh: string;
  state: Omit<CameraLightingState, "preset">;
};

export const CAMERA_LIGHTING_PRESETS: CameraLightingPreset[] = [
  {
    key: "cinematic_editorial",
    labelEn: "Editorial / Cinematic (High-end film)",
    labelZh: "高级感 / 电影级画质",
    state: {
      lens: "35mm",
      angle: "three_quarter",
      lightDirection: "front_left",
      secondaryLight: false,
      lightQuality: "soft_window",
      colorTemp: "cool_neutral_5200k",
      textures: ["shadow_detail", "subtle_grain"],
      avoids: ["no_plastic_skin", "no_neon_oversat", "no_flat_flash"],
    },
  },
  {
    key: "moody_ambient",
    labelEn: "Moody Ambient / Dusk Poetic",
    labelZh: "氛围感十足 / 唯美动人",
    state: {
      lens: "50mm",
      angle: "eye_level",
      lightDirection: "side_left",
      secondaryLight: true,
      lightQuality: "dusk_practical",
      colorTemp: "dual_cool_3200k",
      textures: ["breeze_strands", "bokeh_orbs"],
      avoids: ["no_flat_flash", "no_hdr_sharpen"],
    },
  },
  {
    key: "raw_candid_ugc",
    labelEn: "Raw Candid / Anti-AI Realism (vs 8K)",
    labelZh: "超写实 8K / 真实直出感",
    state: {
      lens: "24mm_phone",
      angle: "handheld",
      lightDirection: "front",
      secondaryLight: false,
      lightQuality: "ambient_raw",
      colorTemp: "auto_natural",
      textures: ["phone_720p_pores", "handheld_drift"],
      avoids: ["no_hdr_sharpen", "no_plastic_skin"],
    },
  },
  {
    key: "studio_product_hero",
    labelEn: "Studio Product Hero",
    labelZh: "商业棚拍 / 质感商品",
    state: {
      lens: "85mm",
      angle: "three_quarter",
      lightDirection: "front_left",
      secondaryLight: true,
      lightQuality: "softbox_rim",
      colorTemp: "daylight_5600k",
      textures: ["crisp_material", "shadow_detail"],
      avoids: ["no_color_cast", "no_hdr_sharpen"],
    },
  },
  {
    key: "sunlit_lifestyle",
    labelEn: "Sunlit Lifestyle",
    labelZh: "自然日光 / 生活方式",
    state: {
      lens: "50mm",
      angle: "eye_level",
      lightDirection: "front_right",
      secondaryLight: false,
      lightQuality: "hard_sun",
      colorTemp: "warm_golden_4200k",
      textures: ["shadow_detail", "subtle_grain"],
      avoids: ["no_neon_oversat", "no_plastic_skin"],
    },
  },
];

export function defaultCameraLightingState(
  presetKey: Exclude<CameraLightingPresetKey, "custom"> = "cinematic_editorial",
): CameraLightingState {
  const preset =
    CAMERA_LIGHTING_PRESETS.find((item) => item.key === presetKey) ??
    CAMERA_LIGHTING_PRESETS[0];
  return {
    preset: preset.key,
    ...preset.state,
    textures: [...preset.state.textures],
    avoids: [...preset.state.avoids],
  };
}

function sameSet<T extends string>(a: readonly T[], b: readonly T[]): boolean {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  return a.every((item) => setB.has(item));
}

export function findCameraLightingPresetMatch(
  state: Omit<CameraLightingState, "preset">,
): CameraLightingPresetKey {
  for (const preset of CAMERA_LIGHTING_PRESETS) {
    const p = preset.state;
    if (
      p.lens === state.lens &&
      p.angle === state.angle &&
      p.lightDirection === state.lightDirection &&
      p.secondaryLight === state.secondaryLight &&
      p.lightQuality === state.lightQuality &&
      p.colorTemp === state.colorTemp &&
      sameSet(p.textures, state.textures) &&
      sameSet(p.avoids, state.avoids)
    ) {
      return preset.key;
    }
  }
  return "custom";
}

function findOption<K extends string>(list: OptionItem<K>[], key: K): OptionItem<K> {
  return list.find((item) => item.key === key) ?? list[0];
}

export function compileCameraLightingPrompt(state: CameraLightingState, zh: boolean): string {
  const lens = findOption(LENS_OPTIONS, state.lens);
  const angle = findOption(ANGLE_OPTIONS, state.angle);
  const dir = findOption(LIGHT_DIRECTIONS, state.lightDirection);
  const quality = findOption(LIGHT_QUALITY_OPTIONS, state.lightQuality);
  const temp = findOption(COLOR_TEMP_OPTIONS, state.colorTemp);

  const clauses: string[] = [
    zh ? lens.promptZh : lens.promptEn,
    zh ? angle.promptZh : angle.promptEn,
    zh ? `${dir.promptZh}${quality.promptZh}` : `${quality.promptEn} from ${dir.promptEn}`,
  ];

  if (state.secondaryLight) {
    const fill = secondaryLightDirection(state.lightDirection);
    clauses.push(
      zh
        ? `辅以${fill.shortZh}轮廓补光`
        : `paired with subtle ${fill.shortEn.toLowerCase()} rim/fill separation`,
    );
  }

  clauses.push(zh ? temp.promptZh : temp.promptEn);

  for (const texKey of state.textures) {
    const tex = TEXTURE_OPTIONS.find((item) => item.key === texKey);
    if (tex) clauses.push(zh ? tex.promptZh : tex.promptEn);
  }

  const avoidText = state.avoids
    .map((avoidKey) => AVOID_OPTIONS.find((item) => item.key === avoidKey))
    .filter((item): item is OptionItem<AvoidCueKey> => Boolean(item))
    .map((item) => (zh ? item.promptZh : item.promptEn));

  const main = clauses.join(zh ? "、" : ", ");
  if (!avoidText.length) return main;
  return zh
    ? `${main}；避坑：${avoidText.join("、")}`
    : `${main}; Avoid: ${avoidText.join(", ")}`;
}

export function formatCameraLightingSummary(state: CameraLightingState, zh: boolean): string {
  const lens = findOption(LENS_OPTIONS, state.lens);
  const quality = findOption(LIGHT_QUALITY_OPTIONS, state.lightQuality);
  const temp = findOption(COLOR_TEMP_OPTIONS, state.colorTemp);
  return zh
    ? `${lens.shortZh} · ${quality.shortZh} · ${temp.shortZh}`
    : `${lens.shortEn} · ${quality.shortEn} · ${temp.shortEn}`;
}

const MANAGED_CAMERA_LIGHTING_LABELS = new Set([
  "preset",
  "style preset",
  "look preset",
  "风格预设",
  "预设",
  "lens",
  "focal length",
  "optics",
  "镜头",
  "焦段",
  "angle",
  "camera angle",
  "framing",
  "机位",
  "视角",
  "light direction",
  "lighting direction",
  "key light",
  "布光方向",
  "主光方向",
  "secondary light",
  "fill light",
  "辅光",
  "light quality",
  "lighting",
  "lighting setup",
  "光质",
  "光线",
  "color temp",
  "white balance",
  "color temperature",
  "色温",
  "白平衡",
  "texture",
  "finish",
  "texture & detail",
  "质感",
  "质感细节",
  "avoid",
  "negatives",
  "forbidden",
  "禁忌",
  "禁用",
  "prompt guidance",
  "compiled prompt",
  "prompt",
  "提示词引导",
  "编译提示词",
]);

function matchOptionKey<K extends string>(
  raw: string,
  list: OptionItem<K>[],
  fallback: K,
): K {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return fallback;
  const exact = list.find(
    (item) =>
      item.key.toLowerCase() === cleaned ||
      item.shortEn.toLowerCase() === cleaned ||
      item.shortZh.toLowerCase() === cleaned,
  );
  if (exact) return exact.key;
  const partial = list.find(
    (item) =>
      cleaned.includes(item.key.toLowerCase()) ||
      cleaned.includes(item.shortEn.toLowerCase()) ||
      cleaned.includes(item.shortZh.toLowerCase()),
  );
  return partial ? partial.key : fallback;
}

function matchMultiKeys<K extends string>(raw: string, list: OptionItem<K>[]): K[] {
  const tokens = raw
    .split(/[,，、;；]+/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  const found: K[] = [];
  for (const token of tokens) {
    const matched = list.find(
      (item) =>
        item.key.toLowerCase() === token ||
        item.shortEn.toLowerCase() === token ||
        item.shortZh.toLowerCase() === token ||
        token.includes(item.key.toLowerCase()) ||
        token.includes(item.shortZh.toLowerCase()) ||
        token.includes(item.shortEn.toLowerCase()),
    );
    if (matched && !found.includes(matched.key)) {
      found.push(matched.key);
    }
  }
  return found;
}

export function parseCameraLightingFromFields(fields: BoardBriefField[]): {
  state: CameraLightingState;
  extraFields: BoardBriefField[];
} {
  const base = defaultCameraLightingState("cinematic_editorial");
  let presetRaw = "";
  let hasStructured = false;
  let hasTexturesField = false;
  let hasAvoidsField = false;
  const extraFields: BoardBriefField[] = [];

  for (const field of fields) {
    const label = field.label.trim().toLowerCase();
    const val = field.value.trim();
    if (!MANAGED_CAMERA_LIGHTING_LABELS.has(label)) {
      extraFields.push(field);
      continue;
    }
    if (!val) continue;

    if (["preset", "style preset", "look preset", "风格预设", "预设"].includes(label)) {
      presetRaw = val;
      const presetMatch = CAMERA_LIGHTING_PRESETS.find(
        (p) =>
          p.key === val ||
          p.labelEn.toLowerCase() === val.toLowerCase() ||
          p.labelZh.toLowerCase() === val.toLowerCase(),
      );
      if (presetMatch) {
        base.preset = presetMatch.key;
        base.lens = presetMatch.state.lens;
        base.angle = presetMatch.state.angle;
        base.lightDirection = presetMatch.state.lightDirection;
        base.secondaryLight = presetMatch.state.secondaryLight;
        base.lightQuality = presetMatch.state.lightQuality;
        base.colorTemp = presetMatch.state.colorTemp;
        base.textures = [...presetMatch.state.textures];
        base.avoids = [...presetMatch.state.avoids];
      }
      hasStructured = true;
    } else if (["lens", "focal length", "optics", "镜头", "焦段"].includes(label)) {
      base.lens = matchOptionKey(val, LENS_OPTIONS, base.lens);
      hasStructured = true;
    } else if (["angle", "camera angle", "framing", "机位", "视角"].includes(label)) {
      base.angle = matchOptionKey(val, ANGLE_OPTIONS, base.angle);
      hasStructured = true;
    } else if (
      ["light direction", "lighting direction", "key light", "布光方向", "主光方向"].includes(
        label,
      )
    ) {
      base.lightDirection = matchOptionKey(val, LIGHT_DIRECTIONS, base.lightDirection);
      hasStructured = true;
    } else if (["secondary light", "fill light", "辅光"].includes(label)) {
      base.secondaryLight = ["1", "true", "yes", "on", "是", "开启"].includes(val.toLowerCase());
      hasStructured = true;
    } else if (["light quality", "lighting", "lighting setup", "光质", "光线"].includes(label)) {
      base.lightQuality = matchOptionKey(val, LIGHT_QUALITY_OPTIONS, base.lightQuality);
      hasStructured = true;
    } else if (["color temp", "white balance", "color temperature", "色温", "白平衡"].includes(label)) {
      base.colorTemp = matchOptionKey(val, COLOR_TEMP_OPTIONS, base.colorTemp);
      hasStructured = true;
    } else if (["texture", "finish", "texture & detail", "质感", "质感细节"].includes(label)) {
      base.textures = matchMultiKeys(val, TEXTURE_OPTIONS);
      hasTexturesField = true;
      hasStructured = true;
    } else if (["avoid", "negatives", "forbidden", "禁忌", "禁用"].includes(label)) {
      base.avoids = matchMultiKeys(val, AVOID_OPTIONS);
      hasAvoidsField = true;
      hasStructured = true;
    }
  }

  if (hasStructured && !hasTexturesField && presetRaw === "custom") {
    base.textures = [];
  }
  if (hasStructured && !hasAvoidsField && presetRaw === "custom") {
    base.avoids = [];
  }

  base.preset = findCameraLightingPresetMatch(base);
  return { state: base, extraFields };
}

export function mergeCameraLightingIntoFields(
  state: CameraLightingState,
  extraFields: BoardBriefField[] = [],
  zh = false,
): BoardBriefField[] {
  const managed: BoardBriefField[] = [
    { label: "Preset", value: findCameraLightingPresetMatch(state) },
    { label: "Lens", value: state.lens },
    { label: "Angle", value: state.angle },
    { label: "Light Direction", value: state.lightDirection },
    { label: "Secondary Light", value: state.secondaryLight ? "true" : "false" },
    { label: "Light Quality", value: state.lightQuality },
    { label: "Color Temp", value: state.colorTemp },
    { label: "Texture", value: state.textures.join(", ") },
    { label: "Avoid", value: state.avoids.join(", ") },
    { label: "Prompt Guidance", value: compileCameraLightingPrompt(state, zh) },
  ];
  return [...managed, ...extraFields];
}
