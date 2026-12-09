import type { BoardBriefField } from "./boards";

export type OutputMediaType = "image" | "video";
export type ImageResolutionTier = "1K" | "2K" | "4K";
export type VideoResolutionTier = "720p" | "1080p" | "4K";
export type ResolutionTier = ImageResolutionTier | VideoResolutionTier;

export type AspectRatioKey =
  | "1:1"
  | "4:5"
  | "3:4"
  | "16:9"
  | "9:16"
  | "3:2"
  | "21:9"
  | "custom";

export type OutputChannelPreset = {
  key: string;
  mediaType: OutputMediaType;
  labelEn: string;
  labelZh: string;
  ratio: AspectRatioKey;
  resolution: ResolutionTier;
  width: number;
  height: number;
};

export type OutputSpecState = {
  mediaType: OutputMediaType;
  preset: string;
  ratio: AspectRatioKey;
  resolution: ResolutionTier;
  width: number;
  height: number;
};

export const OUTPUT_ASPECT_RATIOS: AspectRatioKey[] = [
  "1:1",
  "4:5",
  "3:4",
  "16:9",
  "9:16",
  "3:2",
  "21:9",
  "custom",
];

export const IMAGE_RESOLUTION_TIERS: ImageResolutionTier[] = ["1K", "2K", "4K"];
export const VIDEO_RESOLUTION_TIERS: VideoResolutionTier[] = ["720p", "1080p", "4K"];

export const IMAGE_RATIO_DIMENSIONS: Record<
  Exclude<AspectRatioKey, "custom">,
  Record<ImageResolutionTier, [number, number]>
> = {
  "1:1": {
    "1K": [1024, 1024],
    "2K": [2048, 2048],
    "4K": [4096, 4096],
  },
  "4:5": {
    "1K": [1080, 1350],
    "2K": [1600, 2000],
    "4K": [3200, 4000],
  },
  "3:4": {
    "1K": [960, 1280],
    "2K": [1536, 2048],
    "4K": [3072, 4096],
  },
  "16:9": {
    "1K": [1280, 720],
    "2K": [2048, 1152],
    "4K": [3840, 2160],
  },
  "9:16": {
    "1K": [720, 1280],
    "2K": [1152, 2048],
    "4K": [2160, 3840],
  },
  "3:2": {
    "1K": [1200, 800],
    "2K": [2048, 1365],
    "4K": [4096, 2731],
  },
  "21:9": {
    "1K": [1344, 576],
    "2K": [2560, 1080],
    "4K": [3840, 1646],
  },
};

export const VIDEO_RATIO_DIMENSIONS: Record<
  Exclude<AspectRatioKey, "custom">,
  Record<VideoResolutionTier, [number, number]>
> = {
  "16:9": {
    "720p": [1280, 720],
    "1080p": [1920, 1080],
    "4K": [3840, 2160],
  },
  "9:16": {
    "720p": [720, 1280],
    "1080p": [1080, 1920],
    "4K": [2160, 3840],
  },
  "1:1": {
    "720p": [720, 720],
    "1080p": [1080, 1080],
    "4K": [2160, 2160],
  },
  "4:5": {
    "720p": [720, 900],
    "1080p": [1080, 1350],
    "4K": [2160, 2700],
  },
  "3:4": {
    "720p": [720, 960],
    "1080p": [1080, 1440],
    "4K": [2160, 2880],
  },
  "3:2": {
    "720p": [1080, 720],
    "1080p": [1620, 1080],
    "4K": [3240, 2160],
  },
  "21:9": {
    "720p": [1680, 720],
    "1080p": [2520, 1080],
    "4K": [3840, 1646],
  },
};

export const OUTPUT_CHANNEL_PRESETS: OutputChannelPreset[] = [
  {
    key: "shopify_hero",
    mediaType: "image",
    labelEn: "Shopify / Web Hero",
    labelZh: "官网 / Banner 横幅",
    ratio: "16:9",
    resolution: "2K",
    width: 2048,
    height: 1152,
  },
  {
    key: "ig_post",
    mediaType: "image",
    labelEn: "IG / Meta Post",
    labelZh: "IG / 社媒竖图",
    ratio: "4:5",
    resolution: "1K",
    width: 1080,
    height: 1350,
  },
  {
    key: "product_square",
    mediaType: "image",
    labelEn: "Product Square",
    labelZh: "电商方图 1:1",
    ratio: "1:1",
    resolution: "2K",
    width: 2048,
    height: 2048,
  },
  {
    key: "editorial_xhs",
    mediaType: "image",
    labelEn: "Editorial / XHS",
    labelZh: "小红书 / 杂志 3:4",
    ratio: "3:4",
    resolution: "2K",
    width: 1536,
    height: 2048,
  },
  {
    key: "wide_banner",
    mediaType: "image",
    labelEn: "Wide Web Banner",
    labelZh: "超宽通栏 Banner",
    ratio: "21:9",
    resolution: "2K",
    width: 2560,
    height: 1080,
  },
  {
    key: "landscape_photo",
    mediaType: "image",
    labelEn: "Landscape Photo",
    labelZh: "经典横幅 3:2",
    ratio: "3:2",
    resolution: "2K",
    width: 2048,
    height: 1365,
  },
  {
    key: "reel_story",
    mediaType: "video",
    labelEn: "TikTok / Reel / Story",
    labelZh: "短视频 / 竖屏全幅",
    ratio: "9:16",
    resolution: "1080p",
    width: 1080,
    height: 1920,
  },
  {
    key: "youtube_video",
    mediaType: "video",
    labelEn: "YouTube / Landscape Video",
    labelZh: "横屏视频 16:9",
    ratio: "16:9",
    resolution: "1080p",
    width: 1920,
    height: 1080,
  },
];

const PRESET_LABEL_MAP = new Map<string, OutputChannelPreset>();
for (const preset of OUTPUT_CHANNEL_PRESETS) {
  PRESET_LABEL_MAP.set(preset.key.toLowerCase(), preset);
  PRESET_LABEL_MAP.set(preset.labelEn.toLowerCase(), preset);
  PRESET_LABEL_MAP.set(preset.labelZh.toLowerCase(), preset);
}

const STANDARD_RATIO_VALUES: Record<Exclude<AspectRatioKey, "custom">, number> = {
  "1:1": 1,
  "4:5": 4 / 5,
  "3:4": 3 / 4,
  "16:9": 16 / 9,
  "9:16": 9 / 16,
  "3:2": 3 / 2,
  "21:9": 21 / 9,
};

const IMAGE_LONG_EDGE: Record<ImageResolutionTier, number> = {
  "1K": 1024,
  "2K": 2048,
  "4K": 3840,
};

const VIDEO_SHORT_EDGE: Record<VideoResolutionTier, number> = {
  "720p": 720,
  "1080p": 1080,
  "4K": 2160,
};

const MEDIA_LABELS = new Set(["media", "media type", "媒体类型", "类型"]);
const PRESET_LABELS = new Set(["preset", "channel preset", "场景预设"]);
const RATIO_LABELS = new Set(["aspect ratio", "ratio", "尺寸比例"]);
const DIMENSION_LABELS = new Set(["dimensions", "pixel size", "size", "尺寸", "像素尺寸"]);
const RESOLUTION_LABELS = new Set(["resolution", "分辨率"]);

export function clampPixel(value: number): number {
  if (!Number.isFinite(value)) return 1024;
  return Math.max(64, Math.min(8192, Math.round(value)));
}

export function resolutionTiersForMedia(mediaType: OutputMediaType): ResolutionTier[] {
  return mediaType === "video" ? VIDEO_RESOLUTION_TIERS : IMAGE_RESOLUTION_TIERS;
}

export function coerceResolutionForMedia(
  tier: ResolutionTier,
  mediaType: OutputMediaType,
): ResolutionTier {
  if (mediaType === "video") {
    if (tier === "1K" || tier === "720p") return "720p";
    if (tier === "4K") return "4K";
    return "1080p";
  }
  if (tier === "720p" || tier === "1K") return "1K";
  if (tier === "4K") return "4K";
  return "2K";
}

export function dimensionsForRatioAndTier(
  ratio: Exclude<AspectRatioKey, "custom">,
  tier: ResolutionTier,
  mediaType: OutputMediaType = "image",
): { width: number; height: number } {
  const coerced = coerceResolutionForMedia(tier, mediaType);
  if (mediaType === "video") {
    const [width, height] = VIDEO_RATIO_DIMENSIONS[ratio][coerced as VideoResolutionTier];
    return { width, height };
  }
  const [width, height] = IMAGE_RATIO_DIMENSIONS[ratio][coerced as ImageResolutionTier];
  return { width, height };
}

export function scaleDimensionsToTier(
  width: number,
  height: number,
  tier: ResolutionTier,
  mediaType: OutputMediaType = "image",
): { width: number; height: number } {
  const safeW = clampPixel(width);
  const safeH = clampPixel(height);
  const coerced = coerceResolutionForMedia(tier, mediaType);
  if (mediaType === "video") {
    const shortEdge = Math.min(safeW, safeH);
    const targetShortEdge = VIDEO_SHORT_EDGE[coerced as VideoResolutionTier];
    if (shortEdge <= 0) return { width: targetShortEdge, height: targetShortEdge };
    const factor = targetShortEdge / shortEdge;
    return {
      width: clampPixel(safeW * factor),
      height: clampPixel(safeH * factor),
    };
  }
  const longEdge = Math.max(safeW, safeH);
  const targetLongEdge = IMAGE_LONG_EDGE[coerced as ImageResolutionTier];
  if (longEdge <= 0) return { width: targetLongEdge, height: targetLongEdge };
  const factor = targetLongEdge / longEdge;
  return {
    width: clampPixel(safeW * factor),
    height: clampPixel(safeH * factor),
  };
}

export function detectAspectRatio(width: number, height: number): AspectRatioKey {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return "custom";
  }
  const actual = width / height;
  for (const [key, expected] of Object.entries(STANDARD_RATIO_VALUES) as [
    Exclude<AspectRatioKey, "custom">,
    number,
  ][]) {
    if (Math.abs(actual - expected) / expected <= 0.015) {
      return key;
    }
  }
  return "custom";
}

export function findPresetMatch(
  spec: Pick<OutputSpecState, "mediaType" | "ratio" | "resolution" | "width" | "height">,
): string {
  const match = OUTPUT_CHANNEL_PRESETS.find(
    (preset) =>
      preset.mediaType === spec.mediaType &&
      preset.ratio === spec.ratio &&
      preset.resolution === spec.resolution &&
      preset.width === spec.width &&
      preset.height === spec.height,
  );
  return match ? match.key : "custom";
}

function normalizeMediaType(raw: string): OutputMediaType | null {
  const lower = raw.trim().toLowerCase();
  if (!lower) return null;
  if (lower.includes("video") || lower.includes("视频")) return "video";
  if (lower.includes("image") || lower.includes("图片") || lower.includes("图文")) return "image";
  return null;
}

function normalizeResolution(raw: string): ResolutionTier | null {
  const upper = raw.trim().toUpperCase();
  if (!upper) return null;
  if (upper.includes("720P")) return "720p";
  if (upper.includes("1080P")) return "1080p";
  if (upper.includes("4K")) return "4K";
  if (upper.includes("2K")) return "2K";
  if (upper.includes("1K")) return "1K";
  return null;
}

function normalizeRatio(raw: string): AspectRatioKey | null {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;
  if (cleaned === "custom" || cleaned === "自定义") return "custom";
  for (const ratio of OUTPUT_ASPECT_RATIOS) {
    if (ratio !== "custom" && cleaned.includes(ratio)) return ratio;
  }
  return null;
}

function parseDimensionsText(raw: string): { width: number; height: number } | null {
  const match = /(\d{2,5})\s*[×xX*]\s*(\d{2,5})/.exec(raw);
  if (!match) return null;
  return {
    width: clampPixel(Number(match[1])),
    height: clampPixel(Number(match[2])),
  };
}

function inferTierFromDimensions(
  width: number,
  height: number,
  mediaType: OutputMediaType,
): ResolutionTier {
  if (mediaType === "video") {
    const shortEdge = Math.min(width, height);
    if (shortEdge >= 1800) return "4K";
    if (shortEdge >= 950) return "1080p";
    return "720p";
  }
  const longEdge = Math.max(width, height);
  if (longEdge >= 2800) return "4K";
  if (longEdge >= 1500) return "2K";
  return "1K";
}

export function parseOutputSpecFromFields(fields: BoardBriefField[]): {
  spec: OutputSpecState;
  extraFields: BoardBriefField[];
} {
  let mediaRaw = "";
  let presetRaw = "";
  let ratioRaw = "";
  let dimensionsRaw = "";
  let resolutionRaw = "";
  const extraFields: BoardBriefField[] = [];

  for (const field of fields) {
    const labelKey = field.label.trim().toLowerCase();
    if (MEDIA_LABELS.has(labelKey)) {
      if (!mediaRaw) mediaRaw = field.value.trim();
    } else if (PRESET_LABELS.has(labelKey)) {
      if (!presetRaw) presetRaw = field.value.trim();
    } else if (RATIO_LABELS.has(labelKey)) {
      if (!ratioRaw) ratioRaw = field.value.trim();
    } else if (DIMENSION_LABELS.has(labelKey)) {
      if (!dimensionsRaw) dimensionsRaw = field.value.trim();
    } else if (RESOLUTION_LABELS.has(labelKey)) {
      if (!resolutionRaw) resolutionRaw = field.value.trim();
    } else {
      extraFields.push(field);
    }
  }

  const matchedPreset = PRESET_LABEL_MAP.get(presetRaw.toLowerCase());
  const parsedRatio = normalizeRatio(ratioRaw);
  const parsedDims = parseDimensionsText(dimensionsRaw);
  const parsedTier = normalizeResolution(resolutionRaw);

  const mediaType: OutputMediaType =
    normalizeMediaType(mediaRaw) ??
    (parsedTier === "720p" || parsedTier === "1080p"
      ? "video"
      : matchedPreset?.mediaType ?? "image");

  let ratio: AspectRatioKey;
  let resolution: ResolutionTier;
  let width: number;
  let height: number;

  if (parsedDims) {
    width = parsedDims.width;
    height = parsedDims.height;
    ratio = parsedRatio ?? detectAspectRatio(width, height);
    resolution = parsedTier
      ? coerceResolutionForMedia(parsedTier, mediaType)
      : inferTierFromDimensions(width, height, mediaType);
  } else if (parsedRatio && parsedRatio !== "custom") {
    ratio = parsedRatio;
    const rawTier =
      parsedTier ??
      matchedPreset?.resolution ??
      (mediaType === "video" ? "1080p" : ratio === "4:5" ? "1K" : "2K");
    resolution = coerceResolutionForMedia(rawTier, mediaType);
    ({ width, height } = dimensionsForRatioAndTier(ratio, resolution, mediaType));
  } else if (matchedPreset && matchedPreset.ratio !== "custom") {
    ratio = matchedPreset.ratio;
    resolution = coerceResolutionForMedia(parsedTier ?? matchedPreset.resolution, mediaType);
    ({ width, height } = dimensionsForRatioAndTier(ratio, resolution, mediaType));
  } else {
    ratio = parsedRatio ?? "16:9";
    resolution = coerceResolutionForMedia(
      parsedTier ?? (mediaType === "video" ? "1080p" : "2K"),
      mediaType,
    );
    ({ width, height } = dimensionsForRatioAndTier(
      ratio === "custom" ? "16:9" : ratio,
      resolution,
      mediaType,
    ));
  }

  const preset = findPresetMatch({ mediaType, ratio, resolution, width, height });
  return {
    spec: { mediaType, preset, ratio, resolution, width, height },
    extraFields,
  };
}

export function mergeOutputSpecIntoFields(
  spec: OutputSpecState,
  extraFields: BoardBriefField[],
): BoardBriefField[] {
  const matched = OUTPUT_CHANNEL_PRESETS.find((item) => item.key === spec.preset);
  const canonical: BoardBriefField[] = [
    { label: "Media", value: spec.mediaType === "video" ? "Video" : "Image" },
  ];
  if (matched) {
    canonical.push({ label: "Preset", value: matched.labelEn });
  }
  canonical.push(
    { label: "Aspect Ratio", value: spec.ratio === "custom" ? "Custom" : spec.ratio },
    { label: "Dimensions", value: `${spec.width}×${spec.height} px` },
    { label: "Resolution", value: spec.resolution },
  );
  return [...canonical, ...extraFields];
}

export function formatOutputSpecSummary(spec: OutputSpecState): string {
  const ratioLabel = spec.ratio === "custom" ? "Custom" : spec.ratio;
  return `${ratioLabel} · ${spec.width}×${spec.height} · ${spec.resolution}`;
}
