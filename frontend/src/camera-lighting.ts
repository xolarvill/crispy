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
};

export const LENS_OPTIONS: OptionItem<LensKey>[] = [
  {
    key: "24mm_phone",
    shortEn: "24mm Phone",
    shortZh: "24mm 手机前置",
    promptEn: "front-facing smartphone camera feel (24mm wide perspective)",
    promptZh: "手机前置直出质感（24mm 广角视角）",
  },
  {
    key: "35mm",
    shortEn: "35mm",
    shortZh: "35mm",
    promptEn: "35mm lens with natural depth-of-field falloff",
    promptZh: "35mm 景深衰减",
  },
  {
    key: "50mm",
    shortEn: "50mm",
    shortZh: "50mm",
    promptEn: "50mm prime lens with creamy subject separation",
    promptZh: "50mm 定焦柔和景深虚化",
  },
  {
    key: "85mm",
    shortEn: "85mm",
    shortZh: "85mm",
    promptEn: "85mm compressed perspective with crisp optical focus",
    promptZh: "85mm 中长焦空间压缩与清晰聚焦",
  },
  {
    key: "macro",
    shortEn: "Macro",
    shortZh: "微距",
    promptEn: "close-focus macro optics highlighting fine surface craft",
    promptZh: "微距特写呈现材质细节",
  },
];

export const ANGLE_OPTIONS: OptionItem<AngleKey>[] = [
  {
    key: "eye_level",
    shortEn: "Eye",
    shortZh: "平视",
    promptEn: "eye-level framing",
    promptZh: "平视自然构图",
  },
  {
    key: "three_quarter",
    shortEn: "3/4",
    shortZh: "3/4",
    promptEn: "three-quarter editorial angle",
    promptZh: "3/4 立体视角",
  },
  {
    key: "low_angle",
    shortEn: "Low",
    shortZh: "仰拍",
    promptEn: "subtle low-angle hero framing",
    promptZh: "微仰拍突出主体张力",
  },
  {
    key: "high_flatlay",
    shortEn: "High",
    shortZh: "俯拍",
    promptEn: "elevated high-angle tabletop framing",
    promptZh: "高角度俯拍陈列感",
  },
  {
    key: "handheld",
    shortEn: "Handheld",
    shortZh: "手持",
    promptEn: "candid handheld framing",
    promptZh: "真实手持即兴视角",
  },
];

export type LightDirectionItem = OptionItem<LightDirectionKey> & {
  angleDeg: number;
  cx: number;
  cy: number;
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
    angleDeg: 0,
    ...dialPoint(0),
  },
  {
    key: "front_left",
    shortEn: "Front-L",
    shortZh: "前左光",
    promptEn: "single-side 45° front-left key light",
    promptZh: "左前 45° 单侧主光",
    angleDeg: -45,
    ...dialPoint(-45),
  },
  {
    key: "side_left",
    shortEn: "Left",
    shortZh: "左侧光",
    promptEn: "left side directional light",
    promptZh: "左侧方向光",
    angleDeg: -90,
    ...dialPoint(-90),
  },
  {
    key: "back_left",
    shortEn: "Back-L",
    shortZh: "左逆光",
    promptEn: "back-left three-quarter rim light",
    promptZh: "左后轮廓逆光",
    angleDeg: -135,
    ...dialPoint(-135),
  },
  {
    key: "rim_back",
    shortEn: "Rim",
    shortZh: "正逆光",
    promptEn: "backlit rim separation",
    promptZh: "正后方轮廓逆光",
    angleDeg: 180,
    ...dialPoint(180),
  },
  {
    key: "back_right",
    shortEn: "Back-R",
    shortZh: "右逆光",
    promptEn: "back-right rim kicker",
    promptZh: "右后轮廓补光",
    angleDeg: 135,
    ...dialPoint(135),
  },
  {
    key: "side_right",
    shortEn: "Right",
    shortZh: "右侧光",
    promptEn: "right side directional light",
    promptZh: "右侧方向光",
    angleDeg: 90,
    ...dialPoint(90),
  },
  {
    key: "front_right",
    shortEn: "Front-R",
    shortZh: "前右光",
    promptEn: "front-right 45° key light",
    promptZh: "右前 45° 主光",
    angleDeg: 45,
    ...dialPoint(45),
  },
];

export function secondaryLightDirection(primary: LightDirectionKey): LightDirectionItem {
  const idx = LIGHT_DIRECTIONS.findIndex((item) => item.key === primary);
  const nextIdx = idx >= 0 ? (idx + 3) % LIGHT_DIRECTIONS.length : 4;
  return LIGHT_DIRECTIONS[nextIdx];
}

export const LIGHT_QUALITY_OPTIONS: OptionItem<LightQualityKey>[] = [
  {
    key: "soft_window",
    shortEn: "Soft window",
    shortZh: "单侧柔窗光",
    promptEn: "soft diffused window light",
    promptZh: "单侧柔窗光",
  },
  {
    key: "dusk_practical",
    shortEn: "Dusk + lamp",
    shortZh: "黄昏+暖灯",
    promptEn: "dusk blue-grey window light layered with 3200K warm bedside practical lamp",
    promptZh: "黄昏蓝灰窗光叠加 3200K 暖黄床头灯",
  },
  {
    key: "ambient_raw",
    shortEn: "Raw ambient",
    shortZh: "原生环境光",
    promptEn: "unpolished natural indoor ambient light",
    promptZh: "未修饰的原生室内环境光",
  },
  {
    key: "softbox_rim",
    shortEn: "Studio softbox",
    shortZh: "棚拍柔光箱",
    promptEn: "calibrated studio softbox with crisp rim separation",
    promptZh: "商业棚拍主柔光箱配轮廓分离光",
  },
  {
    key: "hard_sun",
    shortEn: "Warm sunlight",
    shortZh: "自然晴日",
    promptEn: "clean directional natural sunlight with soft shadow edges",
    promptZh: "自然通透日光带清晰柔和投影",
  },
];

export const COLOR_TEMP_OPTIONS: OptionItem<ColorTempKey>[] = [
  {
    key: "cool_neutral_5200k",
    shortEn: "5200K Cool",
    shortZh: "略冷 5200K",
    promptEn: "neutral slightly cool white balance (~5200K)",
    promptZh: "中性略冷白平衡（约 5200K）",
  },
  {
    key: "dual_cool_3200k",
    shortEn: "Blue + 3200K",
    shortZh: "冷灰+3200K",
    promptEn: "cool twilight grey-blue contrast against 3200K amber warmth",
    promptZh: "冷灰蓝暮色与 3200K 暖黄双色温层次",
  },
  {
    key: "daylight_5600k",
    shortEn: "5600K True",
    shortZh: "标准 5600K",
    promptEn: "color-accurate 5600K daylight balance",
    promptZh: "准确还原 5600K 日光白平衡",
  },
  {
    key: "warm_golden_4200k",
    shortEn: "4200K Warm",
    shortZh: "暖调 4200K",
    promptEn: "warm golden-hour 4200K balance",
    promptZh: "温柔暖金 4200K 色温",
  },
  {
    key: "auto_natural",
    shortEn: "Auto WB",
    shortZh: "直出白平衡",
    promptEn: "authentic smartphone auto white balance",
    promptZh: "真实直出自动白平衡",
  },
];

export const TEXTURE_OPTIONS: OptionItem<TextureCueKey>[] = [
  {
    key: "shadow_detail",
    shortEn: "Shadow detail",
    shortZh: "暗部保留细节",
    promptEn: "rich shadow detail preserved",
    promptZh: "暗部保留细节",
  },
  {
    key: "subtle_grain",
    shortEn: "Film grain",
    shortZh: "轻微高感颗粒",
    promptEn: "subtle high-ISO organic film grain",
    promptZh: "轻微高感颗粒",
  },
  {
    key: "bokeh_orbs",
    shortEn: "Bokeh orbs",
    shortZh: "背景散景光斑",
    promptEn: "soft background bokeh light orbs",
    promptZh: "背景散景光斑",
  },
  {
    key: "breeze_strands",
    shortEn: "Breeze hair",
    shortZh: "晚风微动碎发",
    promptEn: "two loose cheek hair strands lifted by evening breeze",
    promptZh: "晚风带起颊边两缕碎发",
  },
  {
    key: "phone_720p_pores",
    shortEn: "720p pores",
    shortZh: "720p微毛孔",
    promptEn: "subtle 720p compression texture with visible nose-wing micro-pores",
    promptZh: "720p 轻微压缩感与鼻翼可见微毛孔",
  },
  {
    key: "handheld_drift",
    shortEn: "Breath drift",
    shortZh: "轻微手持漂移",
    promptEn: "subtle handheld breathing drift",
    promptZh: "轻微手持呼吸漂移",
  },
  {
    key: "crisp_material",
    shortEn: "Crisp texture",
    shortZh: "材质纹理清晰",
    promptEn: "tactile fabric/material micro-texture without oversharpening",
    promptZh: "真实材质肌理清晰不过度锐化",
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
