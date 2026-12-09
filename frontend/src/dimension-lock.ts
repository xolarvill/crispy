import { api } from "./data";
import type { BoardBriefField } from "./boards";

export type AssetCategory =
  | "product_object"
  | "human_apparel"
  | "pet_character"
  | "vehicle_gear"
  | "custom";

export type DimensionCardStatus = "raw" | "blueprint" | "washed" | "locked";

export type DimensionSlot = {
  axis: string;
  label: string;
  status: DimensionCardStatus;
  uri: string;
};

export type AssetLockState = {
  category: AssetCategory;
  assetId: string;
  assetName: string;
  metricSpec: string;
  specialModification: string;
  slots: DimensionSlot[];
};

export type AssetDimensionCardRecord = {
  id: string;
  asset_id: string;
  axis: string;
  label: string;
  status: DimensionCardStatus;
  uri: string;
  source_uri: string;
  prompt_used: string;
  metric_spec: Record<string, unknown>;
  category_overrides: Record<string, unknown>;
  sort_order: number;
  created_at: string | null;
  updated_at: string | null;
};

export type AssemblyPlanRecord = {
  category: AssetCategory;
  requires_structural_fusion: boolean;
  ready: boolean;
  ordered_reference_uris: string[];
  ordered_reference_cards: {
    id?: string;
    axis: string;
    label: string;
    status: string;
    uri: string;
  }[];
  special_modifications: Record<string, string>;
  warnings: string[];
  fusion_prompt: string;
  assembly_prompt_scaffold: string;
};

export type ReusableAssetRecord = {
  id: string;
  workspace_project_id: string | null;
  scope: "project" | "shared";
  name: string;
  slug: string;
  category: AssetCategory;
  description: string;
  metric_spec: Record<string, unknown>;
  special_modifications: Record<string, string>;
  special_modifications_overrides: Record<string, string>;
  tags: string[];
  cards: AssetDimensionCardRecord[];
  assembly: AssemblyPlanRecord;
  created_at: string | null;
  updated_at: string | null;
};

export type CategoryProfileSlot = {
  axis: string;
  label_en: string;
  label_zh: string;
  description_en: string;
  description_zh: string;
};

export type CategoryProfileRecord = {
  key: AssetCategory;
  label_en: string;
  label_zh: string;
  description_en: string;
  description_zh: string;
  blueprint_kind: string;
  default_slots: CategoryProfileSlot[];
  default_metric_spec: Record<string, unknown>;
  special_modifications: Record<string, string>;
};

export const ASSET_CATEGORY_PROFILES: Record<AssetCategory, CategoryProfileRecord> = {
  product_object: {
    key: "product_object",
    label_en: "Product / Object",
    label_zh: "商品 / 器物",
    description_en: "Mugs, bottles, hardware, or packaging locking metric proportions, logo typography, and angle.",
    description_zh: "杯具、瓶罐、硬件或包装：锁定真实厘米比例、Logo 字形与摆放机位。",
    blueprint_kind: "object_metric",
    default_slots: [
      {
        axis: "identity",
        label_en: "Surface & Detail Sheet",
        label_zh: "外观与细节标准卡",
        description_en: "#FFFFFF multi-angle sheet locking logo, glaze, and surface texture.",
        description_zh: "纯白底多视角标准卡，锁死 Logo、材质釉面与配色。",
      },
      {
        axis: "geometry",
        label_en: "Metric Scale Proxy",
        label_zh: "尺寸比例白模卡",
        description_en: "Exact cm silhouette with optional 18cm hand or scale bar.",
        description_zh: "精确厘米比例轮廓白模（可选 18cm 参考手或标尺）。",
      },
      {
        axis: "pose",
        label_en: "Angle / Grip Proxy",
        label_zh: "机位与握姿白模",
        description_en: "Neutral clay proxy of camera angle, tilt, or hand grip.",
        description_zh: "机位角度、倾斜或握持姿态的中性灰白模。",
      },
      {
        axis: "modifier",
        label_en: "Accessory / Packaging",
        label_zh: "配件 / 包装卡",
        description_en: "Optional lid, coaster, box, or attachment on #FFFFFF.",
        description_zh: "可选杯盖、杯垫、礼盒等白底组件卡。",
      },
    ],
    default_metric_spec: {
      shape: "mug",
      height_cm: 9.5,
      width_cm: 8.2,
      depth_cm: 8.2,
      handle_side: "right",
      scale_anchor: "hand",
    },
    special_modifications: {
      preserve_details: "Logo typography, silhouette curvature, rim/handle proportions, surface finish",
      avoid: "Warped labels, invented text, wrong hand-to-object scale",
      wash_notes: "Wash into 1:1 #FFFFFF front/side/logo macro sheet with zero props.",
      anti_bleed_clause: "Card 1 is strictly a geometric volume proxy; render true ceramic/metal/glass texture with zero clay bleed.",
    },
  },
  human_apparel: {
    key: "human_apparel",
    label_en: "Human / Apparel",
    label_zh: "人物 / 服装",
    description_en: "Models and outfits decoupling face, ghost-mannequin outfit, body scale, and pose.",
    description_zh: "模特与穿搭：解耦锁死人脸、正反透明人服装、身高体型与动作姿态。",
    blueprint_kind: "human_mannequin",
    default_slots: [
      {
        axis: "identity",
        label_en: "Face Identity Card",
        label_zh: "人脸标准卡",
        description_en: "2:3 #FFFFFF studio headshot in plain white tee.",
        description_zh: "2:3 纯白底平光素白T正脸卡。",
      },
      {
        axis: "geometry",
        label_en: "Body Scale 3-View",
        label_zh: "身材白模三视图",
        description_en: "1:1 #FFFFFF front/side/back mannequin locked to 1cm=6.15px.",
        description_zh: "1:1 纯白底冷灰雕塑三视图（统一脚底标尺）。",
      },
      {
        axis: "pose",
        label_en: "Pose Mannequin",
        label_zh: "姿态白模卡",
        description_en: "2:3 #FFFFFF single-figure pose and camera angle clay.",
        description_zh: "2:3 纯白底单人冷灰雕塑姿态卡。",
      },
      {
        axis: "modifier",
        label_en: "Outfit Ghost-Mannequin",
        label_zh: "服装资产标准卡",
        description_en: "1:1 #FFFFFF front/back invisible mannequin + shoe/accessory strip.",
        description_zh: "1:1 纯白底正反透明人穿搭 + 右侧鞋包配饰特写。",
      },
    ],
    default_metric_spec: { preset: "curvy_164", height_cm: 164 },
    special_modifications: {
      preserve_details: "Head-to-body ratio, garment prints, shoes, jewelry, facial bone structure",
      avoid: "Stretched height, swapped shoes/bags, grey mannequin bleed, clinging fabric",
      wash_notes: "Use 2:3 white-tee face card + 1:1 3-zone ghost-mannequin outfit card.",
      anti_bleed_clause: "Card 1 is strictly structural; render natural skin and natural fabric drape without clay residue.",
    },
  },
  pet_character: {
    key: "pet_character",
    label_en: "Pet / Character",
    label_zh: "宠物 / IP 角色",
    description_en: "Pets, mascots, and characters locking breed proportions, coat markings, and poses.",
    description_zh: "宠物与 IP 角色：锁定品种体态比例、毛色斑纹与活泼姿态。",
    blueprint_kind: "pet_proportion",
    default_slots: [
      {
        axis: "identity",
        label_en: "Face & Coat Sheet",
        label_zh: "面部与毛色斑纹卡",
        description_en: "#FFFFFF front/side coat markings, ears, and face sheet.",
        description_zh: "纯白底正侧面斑纹、耳型与毛色标准卡。",
      },
      {
        axis: "geometry",
        label_en: "Breed / Body Proxy",
        label_zh: "品种体型白模卡",
        description_en: "Leg-to-torso, ear, and snout ratio proxy.",
        description_zh: "锁定腿身比、耳型与吻部比例的白模卡。",
      },
      {
        axis: "pose",
        label_en: "Action / Posture Proxy",
        label_zh: "动态姿态白模卡",
        description_en: "Sitting, leaping, or head-tilt clay posture.",
        description_zh: "坐姿、跳跃或歪头动作白模卡。",
      },
      {
        axis: "modifier",
        label_en: "Collar / Harness / Prop",
        label_zh: "项圈 / 道具卡",
        description_en: "Collar, bandana, harness, or toy on #FFFFFF.",
        description_zh: "白底项圈、胸背带或玩具组件卡。",
      },
    ],
    default_metric_spec: { shoulder_cm: 30, body_length_cm: 56, leg_ratio: 0.42, ear_style: "upright" },
    special_modifications: {
      preserve_details: "Breed leg-to-body ratio, ear geometry, coat pattern patches, collar hardware",
      avoid: "Morphing breed proportions, disappearing markings",
      wash_notes: "Isolate coat markings & ear stance on #FFFFFF; fuse breed+pose 2->1 if needed.",
      anti_bleed_clause: "Render natural fur fibers and coat sheen with zero grey clay residue.",
    },
  },
  vehicle_gear: {
    key: "vehicle_gear",
    label_en: "Vehicle / Gear",
    label_zh: "骑行 / 户外装备",
    description_en: "Bicycles, strollers, and gear locking wheel circularity, frame geometry, and decals.",
    description_zh: "自行车与硬核装备：锁定轮径圆度、车架几何与涂装贴花。",
    blueprint_kind: "vehicle_geometry",
    default_slots: [
      {
        axis: "identity",
        label_en: "Frame & Decal Sheet",
        label_zh: "涂装与细节卡",
        description_en: "#FFFFFF drive-side profile, colorway, and decal close-ups.",
        description_zh: "纯白底传动侧涂装与标贴细节标准卡。",
      },
      {
        axis: "geometry",
        label_en: "Wheel & Frame Blueprint",
        label_zh: "轮径与车架几何卡",
        description_en: "Wheel diameter, wheelbase, and frame triangle blueprint.",
        description_zh: "精确锁定轮径、轴距与车架几何的白模卡。",
      },
      {
        axis: "pose",
        label_en: "Camera / Placement Proxy",
        label_zh: "机位与停放姿态卡",
        description_en: "Lean angle, wheel turn, or folded state proxy.",
        description_zh: "车把转向、靠墙倾角或折叠状态白模卡。",
      },
      {
        axis: "modifier",
        label_en: "Rack / Bag / Accessory",
        label_zh: "车包 / 货架 / 配件卡",
        description_en: "Pannier bag, bottle cage, or basket on #FFFFFF.",
        description_zh: "白底车包、水壶架或车筐配件卡。",
      },
    ],
    default_metric_spec: { wheel_diameter_cm: 50.8, wheelbase_cm: 100, frame_height_cm: 52 },
    special_modifications: {
      preserve_details: "Wheel-to-frame size ratio, circular rims, drivetrain side, brand decals",
      avoid: "Oval wheels, melted spokes, swapped wheel size, mirrored drivetrain",
      wash_notes: "Isolate drive-side profile + decal macros on #FFFFFF.",
      anti_bleed_clause: "Render crisp metal/carbon paint, taut spokes, and rubber tires with zero clay bleed.",
    },
  },
  custom: {
    key: "custom",
    label_en: "Custom Asset",
    label_zh: "自定义资产",
    description_en: "Bespoke Dimension Cards with custom axes and modification clauses.",
    description_zh: "面向特殊品类的自由维度卡与专项约束规则。",
    blueprint_kind: "object_metric",
    default_slots: [
      {
        axis: "identity",
        label_en: "Identity / Surface Card",
        label_zh: "外观标准卡",
        description_en: "Clean #FFFFFF reference sheet.",
        description_zh: "纯白底多视角外观卡。",
      },
      {
        axis: "geometry",
        label_en: "Scale / Geometry Card",
        label_zh: "尺度几何白模卡",
        description_en: "True proportions silhouette.",
        description_zh: "锁定物理比例的几何白模卡。",
      },
      {
        axis: "pose",
        label_en: "Pose / Angle Card",
        label_zh: "姿态 / 机位白模卡",
        description_en: "Camera angle or articulation proxy.",
        description_zh: "机位角度或姿态白模卡。",
      },
      {
        axis: "modifier",
        label_en: "Modifier Card",
        label_zh: "组件 / 配件卡",
        description_en: "Swappable attachments or finishes.",
        description_zh: "可替换配件或外观组件卡。",
      },
    ],
    default_metric_spec: { shape: "box", height_cm: 15, width_cm: 12, scale_anchor: "bar" },
    special_modifications: {
      preserve_details: "Primary proportions, key markings, surface finish",
      avoid: "Dimension drift, hallucinated text, clay bleed",
      wash_notes: "Wash each dimension onto a clean #FFFFFF card.",
      anti_bleed_clause: "Use Card 1 purely for geometry/angle; render authentic surface materials.",
    },
  },
};

export function normalizeAssetCategory(raw: string | null | undefined): AssetCategory {
  const clean = (raw || "product_object").trim().toLowerCase();
  if (clean in ASSET_CATEGORY_PROFILES) {
    return clean as AssetCategory;
  }
  return "custom";
}

export function normalizeCardStatus(raw: string | null | undefined): DimensionCardStatus {
  const clean = (raw || "raw").trim().toLowerCase();
  if (clean === "blueprint" || clean === "washed" || clean === "locked") {
    return clean;
  }
  return "raw";
}

export function defaultSlotsForCategory(category: AssetCategory, zh = false): DimensionSlot[] {
  const profile = ASSET_CATEGORY_PROFILES[category] ?? ASSET_CATEGORY_PROFILES.product_object;
  return profile.default_slots.map((slot) => ({
    axis: slot.axis,
    label: zh ? slot.label_zh : slot.label_en,
    status: "raw",
    uri: "",
  }));
}

function parseSlotValue(raw: string): { status: DimensionCardStatus; uri: string; label: string } {
  const text = (raw || "").trim();
  if (text.includes("|")) {
    const parts = text.split("|");
    const status = normalizeCardStatus(parts[0]);
    const uri = (parts[1] || "").trim();
    const label = parts.slice(2).join("|").trim();
    return { status, uri, label };
  }
  return { status: "raw", uri: text, label: "" };
}

export function parseAssetLockFromFields(
  fields: BoardBriefField[],
  zh = false,
): { state: AssetLockState; extraFields: BoardBriefField[] } {
  let category: AssetCategory = "product_object";
  let assetId = "";
  let assetName = "";
  let metricSpec = "";
  let specialModification = "";
  const slots: DimensionSlot[] = [];
  const extraFields: BoardBriefField[] = [];

  for (const field of fields) {
    const rawLabel = field.label.trim();
    const lower = rawLabel.toLowerCase();
    const val = field.value.trim();

    if (lower === "category" || lower === "品类") {
      category = normalizeAssetCategory(val);
    } else if (lower === "asset id" || lower === "asset_id" || lower === "资产id") {
      assetId = val;
    } else if (lower === "asset name" || lower === "asset" || lower === "资产名称") {
      assetName = val;
    } else if (lower === "metric spec" || lower === "dimensions" || lower === "尺寸参数") {
      metricSpec = val;
    } else if (
      lower === "special modification" ||
      lower === "special modifications" ||
      lower === "专项约束"
    ) {
      specialModification = val;
    } else if (lower.startsWith("slot:") || lower.startsWith("维度:")) {
      const axis = rawLabel.split(":", 2)[1].trim().toLowerCase() || "custom";
      const parsed = parseSlotValue(val);
      const profileSlot = ASSET_CATEGORY_PROFILES[category]?.default_slots.find(
        (item) => item.axis === axis,
      );
      slots.push({
        axis,
        label:
          parsed.label ||
          (profileSlot ? (zh ? profileSlot.label_zh : profileSlot.label_en) : axis),
        status: parsed.status,
        uri: parsed.uri,
      });
    } else {
      extraFields.push(field);
    }
  }

  return {
    state: {
      category,
      assetId,
      assetName,
      metricSpec,
      specialModification,
      slots: slots.length ? slots : defaultSlotsForCategory(category, zh),
    },
    extraFields,
  };
}

export function mergeAssetLockIntoFields(
  state: AssetLockState,
  extraFields: BoardBriefField[] = [],
): BoardBriefField[] {
  const canonical: BoardBriefField[] = [
    { label: "Category", value: state.category },
    { label: "Asset ID", value: state.assetId.slice(0, 120) },
    { label: "Asset Name", value: state.assetName.slice(0, 160) },
    { label: "Metric Spec", value: state.metricSpec.slice(0, 480) },
    { label: "Special Modification", value: state.specialModification.slice(0, 480) },
  ];

  const remainingBudget = Math.max(0, 20 - canonical.length - extraFields.length);
  const slotFields: BoardBriefField[] = state.slots
    .slice(0, remainingBudget)
    .map((slot) => ({
      label: `Slot: ${slot.axis.slice(0, 48)}`,
      value: `${slot.status} | ${slot.uri} | ${slot.label}`.slice(0, 500),
    }));

  return [...canonical, ...slotFields, ...extraFields];
}

export function computeAssemblyStatus(state: AssetLockState): {
  requiresFusion: boolean;
  ready: boolean;
  orderedSlots: DimensionSlot[];
} {
  const withUri = (axis: string) =>
    state.slots.filter((s) => s.axis === axis && s.uri.trim());

  const fused = withUri("fused_structure");
  const pose = withUri("pose");
  const geometry = withUri("geometry");
  const identity = withUri("identity");
  const modifier = withUri("modifier");
  const canonicalAxes = new Set(["fused_structure", "pose", "geometry", "identity", "modifier"]);
  const extras = state.slots.filter((s) => !canonicalAxes.has(s.axis) && s.uri.trim());

  const requiresFusion = geometry.length > 0 && pose.length > 0 && fused.length === 0;
  const orderedSlots: DimensionSlot[] = [];
  if (fused.length > 0) {
    orderedSlots.push(fused[0]);
  } else if (pose.length > 0) {
    orderedSlots.push(pose[0]);
  } else if (geometry.length > 0) {
    orderedSlots.push(geometry[0]);
  }
  orderedSlots.push(...identity, ...modifier, ...extras);

  return {
    requiresFusion,
    ready: orderedSlots.length > 0 && !requiresFusion,
    orderedSlots,
  };
}

export function formatAssetLockSummary(state: AssetLockState, zh = false): string {
  const { requiresFusion, orderedSlots } = computeAssemblyStatus(state);
  const filled = state.slots.filter((s) => s.uri.trim()).length;
  if (requiresFusion) {
    return zh ? `${filled} 卡 · 需 2→1 融合` : `${filled} cards · 2→1 fuse`;
  }
  if (orderedSlots.length > 0) {
    return zh ? `${orderedSlots.length} 卡就绪` : `${orderedSlots.length} locked`;
  }
  return zh ? "待配卡" : "0 cards";
}

export function compactMetricSpecText(spec: Record<string, unknown>): string {
  return Object.entries(spec || {})
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(", ")
    .slice(0, 480);
}

export function compactSpecialModText(mods: Record<string, string>): string {
  return ["preserve_details", "avoid", "wash_notes"]
    .map((key) => {
      const val = (mods?.[key] || "").trim();
      return val ? `${key}: ${val}` : "";
    })
    .filter(Boolean)
    .join(" | ")
    .slice(0, 480);
}

export async function fetchAssetCategories(): Promise<{ categories: CategoryProfileRecord[] }> {
  return api<{ categories: CategoryProfileRecord[] }>("/reusable-assets/categories");
}

export async function fetchReusableAssets(params?: {
  workspace_project_id?: string;
  include_shared?: boolean;
  category?: string;
  q?: string;
}): Promise<{ assets: ReusableAssetRecord[]; categories: CategoryProfileRecord[] }> {
  const query = new URLSearchParams();
  if (params?.workspace_project_id) query.set("workspace_project_id", params.workspace_project_id);
  if (params?.include_shared !== undefined) query.set("include_shared", String(params.include_shared));
  if (params?.category) query.set("category", params.category);
  if (params?.q) query.set("q", params.q);
  const qs = query.toString();
  return api<{ assets: ReusableAssetRecord[]; categories: CategoryProfileRecord[] }>(
    `/reusable-assets${qs ? `?${qs}` : ""}`,
  );
}

export async function createReusableAsset(payload: {
  workspace_project_id?: string | null;
  name: string;
  category: AssetCategory;
  description?: string;
  metric_spec?: Record<string, unknown>;
  special_modifications?: Record<string, string>;
  tags?: string[];
}): Promise<ReusableAssetRecord> {
  return api<ReusableAssetRecord>("/reusable-assets", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateReusableAsset(
  assetId: string,
  payload: Partial<{
    workspace_project_id: string | null;
    name: string;
    category: AssetCategory;
    description: string;
    metric_spec: Record<string, unknown>;
    special_modifications: Record<string, string>;
    tags: string[];
  }>,
): Promise<ReusableAssetRecord> {
  return api<ReusableAssetRecord>(`/reusable-assets/${encodeURIComponent(assetId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deleteReusableAsset(assetId: string): Promise<{ ok: boolean; deleted: string }> {
  return api<{ ok: boolean; deleted: string }>(`/reusable-assets/${encodeURIComponent(assetId)}`, {
    method: "DELETE",
  });
}

export async function saveDimensionCard(
  assetId: string,
  payload: {
    card_id?: string;
    axis: string;
    label?: string;
    status?: DimensionCardStatus;
    uri?: string;
    local_path?: string;
    data_uri?: string;
    source_uri?: string;
    prompt_used?: string;
    metric_spec?: Record<string, unknown>;
    allow_duplicate?: boolean;
  },
): Promise<{ card: AssetDimensionCardRecord; asset: ReusableAssetRecord | null }> {
  return api<{ card: AssetDimensionCardRecord; asset: ReusableAssetRecord | null }>(
    `/reusable-assets/${encodeURIComponent(assetId)}/cards`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export async function uploadDimensionCard(
  assetId: string,
  formData: FormData,
): Promise<{ card: AssetDimensionCardRecord; asset: ReusableAssetRecord | null }> {
  return api<{ card: AssetDimensionCardRecord; asset: ReusableAssetRecord | null }>(
    `/reusable-assets/${encodeURIComponent(assetId)}/cards/upload`,
    {
      method: "POST",
      body: formData,
    },
  );
}

export async function deleteDimensionCard(
  assetId: string,
  cardId: string,
): Promise<{ ok: boolean; deleted: string; asset: ReusableAssetRecord | null }> {
  return api<{ ok: boolean; deleted: string; asset: ReusableAssetRecord | null }>(
    `/reusable-assets/${encodeURIComponent(assetId)}/cards/${encodeURIComponent(cardId)}`,
    { method: "DELETE" },
  );
}

export async function generateAssetBlueprint(
  assetId: string,
  payload?: { metric_spec?: Record<string, unknown>; label?: string },
): Promise<{
  card: AssetDimensionCardRecord;
  rendered: Record<string, unknown>;
  asset: ReusableAssetRecord | null;
}> {
  return api<{
    card: AssetDimensionCardRecord;
    rendered: Record<string, unknown>;
    asset: ReusableAssetRecord | null;
  }>(`/reusable-assets/${encodeURIComponent(assetId)}/blueprint`, {
    method: "POST",
    body: JSON.stringify(payload ?? {}),
  });
}

export async function attachAssetToTask(
  assetId: string,
  taskRef: string,
  payload?: { board_id?: string | null; pin_images?: boolean; actor?: string },
): Promise<{
  ok: boolean;
  run_id: string;
  task_code: string;
  board_id: string | null;
  revision: number;
  brief_node_id: string | null;
  pinned: Record<string, unknown>[];
  assembly: AssemblyPlanRecord;
}> {
  return api(
    `/reusable-assets/${encodeURIComponent(assetId)}/attach-to-task/${encodeURIComponent(taskRef)}`,
    {
      method: "POST",
      body: JSON.stringify(payload ?? {}),
    },
  );
}

export async function seedStarterReusableAssets(
  workspaceProjectId?: string,
): Promise<{ assets: ReusableAssetRecord[] }> {
  return api<{ assets: ReusableAssetRecord[] }>("/reusable-assets/seed-examples", {
    method: "POST",
    body: JSON.stringify({ workspace_project_id: workspaceProjectId || "example" }),
  });
}
