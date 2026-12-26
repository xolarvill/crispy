import { api } from "./data";
import type { Locale } from "./i18n";

export type InspirationMediaType = "image" | "video";

export type InspirationMediaItem = {
  media_type: InspirationMediaType;
  media_url: string;
  poster_url: string;
};

export type InspirationItem = {
  id: string;
  seed_key: string | null;
  is_default: boolean;
  is_customized: boolean;
  is_hidden: boolean;
  title: string;
  media_type: InspirationMediaType;
  media_url: string;
  poster_url: string;
  media_items?: InspirationMediaItem[];
  media_count?: number;
  prompt: string;
  category: string;
  tags: string[];
  credit_name: string;
  model: string;
  credit_url: string;
  notes: string;
  sort_order: number;
  created_at: string | null;
  updated_at: string | null;
};

export type InspirationDraft = {
  title: string;
  media_type: InspirationMediaType;
  media_url: string;
  poster_url: string;
  media_items: InspirationMediaItem[];
  prompt: string;
  category: string;
  tags: string[];
  credit_name: string;
  model: string;
  credit_url: string;
  notes: string;
};

export type InspirationListResponse = {
  items: InspirationItem[];
  categories: string[];
  total: number;
  has_customized_defaults: boolean;
};

export type InspirationUploadResult = {
  media_url: string;
  media_type: InspirationMediaType;
  filename: string;
  size_bytes: number;
};

export function resolveInspirationMediaUrl(uri: string | null | undefined): string {
  const cleaned = (uri || "").trim();
  if (!cleaned) return "";
  if (/^(https?:\/\/|data:|blob:|\/)/i.test(cleaned)) {
    return cleaned;
  }
  return `/api/media?path=${encodeURIComponent(cleaned)}`;
}

export function getItemMediaList(
  item: Pick<InspirationItem, "media_items" | "media_type" | "media_url" | "poster_url">,
): InspirationMediaItem[] {
  if (item.media_items && item.media_items.length > 0) {
    return item.media_items
      .filter((entry) => Boolean((entry.media_url || "").trim()))
      .map((entry) => ({
        media_type: entry.media_type === "video" ? "video" : "image",
        media_url: entry.media_url.trim(),
        poster_url: (entry.poster_url || "").trim(),
      }));
  }
  if ((item.media_url || "").trim()) {
    return [
      {
        media_type: item.media_type === "video" ? "video" : "image",
        media_url: item.media_url.trim(),
        poster_url: (item.poster_url || "").trim(),
      },
    ];
  }
  return [];
}

export function extractCategories(items: InspirationItem[]): string[] {
  const seen = new Set<string>();
  const categories: string[] = [];
  for (const item of items) {
    if (item.is_hidden) continue;
    const cat = item.category.trim();
    if (cat && !seen.has(cat)) {
      seen.add(cat);
      categories.push(cat);
    }
  }
  return categories;
}

export function extractTags(items: InspirationItem[]): { tag: string; count: number }[] {
  const counts = new Map<string, { tag: string; count: number }>();
  for (const item of items) {
    if (item.is_hidden) continue;
    for (const raw of item.tags) {
      const cleaned = raw.trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(key, { tag: cleaned, count: 1 });
      }
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

export function filterInspirations(
  items: InspirationItem[],
  {
    category,
    mediaType,
    query,
    tags = [],
  }: {
    category: string;
    mediaType: "all" | InspirationMediaType;
    query: string;
    tags?: string[];
  },
): InspirationItem[] {
  const q = query.trim().toLowerCase();
  const normalizedTags = tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean);
  return items.filter((item) => {
    if (item.is_hidden) return false;
    if (category !== "all" && item.category !== category) return false;
    if (mediaType !== "all") {
      const mediaList = getItemMediaList(item);
      const matchesType =
        mediaList.length > 0
          ? mediaList.some((entry) => entry.media_type === mediaType)
          : item.media_type === mediaType;
      if (!matchesType) return false;
    }
    if (normalizedTags.length > 0) {
      const itemTagSet = new Set(item.tags.map((tag) => tag.trim().toLowerCase()));
      if (!normalizedTags.every((tag) => itemTagSet.has(tag))) return false;
    }
    if (!q) return true;
    const haystack = [
      item.title,
      item.prompt,
      item.category,
      item.credit_name,
      item.model,
      item.notes,
      item.tags.join(" "),
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function demoDefaultInspirations(locale: Locale): InspirationItem[] {
  const zh = locale === "zh";
  return [
    {
      id: "demo-seed-product-hero",
      seed_key: "product_hero",
      is_default: true,
      is_customized: false,
      is_hidden: false,
      title: zh ? "商品主图 · 浅底目录照" : "Product hero · light catalog",
      media_type: "image",
      media_url: "/dress.jpg",
      poster_url: "",
      prompt: zh
        ? "为参考图中的木柄鞋刷拍一张方形商品目录照。刷柄从左下向右上延伸，镜头从略高于桌面的角度看过去，同时看清柄尾轮廓和刷毛长度。浅灰背景平整连续，一侧柔光勾出木纹，刷毛下方保留细窄接触阴影。整件商品入镜，四周留出裁切余量。照参考图保留形状、颜色和已有标记，画面只出现这一把鞋刷。"
        : "Shoot a square catalog photo of the wooden-handled shoe brush in the reference image. The handle runs from lower left to upper right, and the camera looks from slightly above the tabletop so both the handle end and bristle length read clearly. Keep the pale gray background flat and continuous, with soft light from one side picking out the wood grain and a narrow contact shadow under the bristles. Frame the whole product with crop margin on every side. Keep the shape, color and existing markings from the reference, and show only this one brush.",
      category: zh ? "商品主图" : "Product hero",
      tags: zh ? ["目录照", "浅灰底", "柔光", "电商主图"] : ["catalog", "soft light", "hero"],
      credit_name: zh ? "crispy 内置库" : "crispy starter set",
      model: "",
      credit_url: "",
      notes: zh
        ? "浅底目录照 · 完整识别商品结构与轮廓，适合首图与产品卡。"
        : "Light catalog shot · product fully legible for hero cards.",
      sort_order: 10,
      created_at: null,
      updated_at: null,
    },
    {
      id: "demo-seed-in-use",
      seed_key: "in_use",
      is_default: true,
      is_customized: false,
      is_hidden: false,
      title: zh ? "功能演示 · 动作近景" : "In use · action close-up",
      media_type: "image",
      media_url: "/silver.jpg",
      poster_url: "",
      prompt: zh
        ? "拍一张木柄鞋刷接触皮鞋的竖幅近景。鞋面占画面下半部，手从右侧握住刷柄，镜头与接触面近乎齐平。对焦在毛尖顺着皮革曲面轻微弯曲的位置，让侧光分开黑色刷毛与深色皮面。保留一段清晰的刷柄和鞋头轮廓，让读者能认出动作。依照产品参考图还原刷毛与柄身的连接方式，背景保持安静。"
        : "Shoot a vertical close-up of the wooden-handled shoe brush touching a leather shoe. The upper fills the lower half of the frame, a hand grips the handle from the right, and the camera sits nearly level with the contact surface. Focus where the bristle tips bend slightly along the leather's curve, and use side light to separate the black bristles from the dark leather. Keep a clear stretch of handle and toe outline so the action is readable. Reproduce the bristle-to-handle join from the product reference and keep the background quiet.",
      category: zh ? "场景演示" : "In use",
      tags: zh ? ["动作近景", "人手交互", "侧光", "竖幅"] : ["close-up", "action", "side light"],
      credit_name: zh ? "crispy 内置库" : "crispy starter set",
      model: "",
      credit_url: "",
      notes: zh
        ? "动作近景 · 看清产品如何工作与接触面细节。"
        : "Action close-up · show how the product works.",
      sort_order: 20,
      created_at: null,
      updated_at: null,
    },
    {
      id: "demo-seed-material-close-up",
      seed_key: "material_close_up",
      is_default: true,
      is_customized: false,
      is_hidden: false,
      title: zh ? "材质特写 · 局部摄影" : "Material close-up · detail shot",
      media_type: "image",
      media_url: "/robe.jpg",
      poster_url: "",
      prompt: zh
        ? "为一只素色陶杯拍材质细节图。让杯口弧线穿过画面上半部，正面留出一片连续釉面，焦点放在杯沿与杯壁交界处。从侧后方打一道宽柔光，用高光向暗部的过渡表现曲率。杯外背景取釉色的低对比邻近色。按照参考图呈现真实纹理、色泽和边缘厚度，只突出能够从原物辨认的工艺细节。"
        : "Shoot a material detail of a plain ceramic cup. Let the rim arc cross the upper half of the frame and leave a continuous field of glaze across the front, with focus on where the lip meets the wall. Place a broad, soft light from behind and to the side, using the highlight-to-shadow transition to describe the curvature. Choose a low-contrast neighboring tone of the glaze for the background beyond the cup. Show real texture, color and rim thickness from the reference, emphasizing only the craft details that can be recognized from the object itself.",
      category: zh ? "材质细节" : "Material detail",
      tags: zh ? ["微距", "釉面质感", "工艺细节", "低对比"] : ["texture", "craft", "macro"],
      credit_name: zh ? "crispy 内置库" : "crispy starter set",
      model: "",
      credit_url: "",
      notes: zh
        ? "局部摄影 · 呈现触感、光线过渡与工艺细节。"
        : "Detail photography · texture and craft transition.",
      sort_order: 30,
      created_at: null,
      updated_at: null,
    },
    {
      id: "demo-seed-in-context",
      seed_key: "in_context",
      is_default: true,
      is_customized: false,
      is_hidden: false,
      title: zh ? "使用场景 · 生活方式摄影" : "In context · lifestyle",
      media_type: "image",
      media_url: "/dress.jpg",
      poster_url: "",
      prompt: zh
        ? "拍一张玄关里的帆布托特包。包放在矮凳边沿，一只手正提起其中一侧提带；另一侧自然垂下。用与凳面接近的机位拍摄，让包底、提带和手之间的位置关系清晰。门外的晨光沿布面擦过，后景只保留虚焦的门框。以参考图为准还原织纹、包型与已有印花，让手提供尺度，画面里不加促销文字。"
        : "Shoot a canvas tote bag in an entryway. The bag rests on the edge of a low stool while one hand lifts one strap; the other strap hangs naturally. Set the camera close to the stool's surface so the relationship between bag base, strap and hand is clear. Morning light from the doorway grazes across the canvas, and the background keeps only an out-of-focus door frame. Match the weave, bag shape and existing print to the reference, let the hand provide scale, and add no promotional text to the frame.",
      category: zh ? "场景演示" : "In use",
      tags: zh ? ["生活方式", "自然晨光", "空间尺度", "家居场景"] : ["lifestyle", "morning light", "scale"],
      credit_name: zh ? "crispy 内置库" : "crispy starter set",
      model: "",
      credit_url: "",
      notes: zh
        ? "生活方式摄影 · 交代真实空间与比例尺度。"
        : "Lifestyle photography · space and scale.",
      sort_order: 40,
      created_at: null,
      updated_at: null,
    },
    {
      id: "demo-seed-social-cover",
      seed_key: "social_cover",
      is_default: true,
      is_customized: false,
      is_hidden: false,
      title: zh ? "社媒封面 · 留白构图" : "Social cover · headline space",
      media_type: "image",
      media_url: "/silver.jpg",
      poster_url: "",
      media_items: [
        { media_type: "image", media_url: "/silver.jpg", poster_url: "" },
        { media_type: "image", media_url: "/dress.jpg", poster_url: "" },
        { media_type: "image", media_url: "/robe.jpg", poster_url: "" },
      ],
      media_count: 3,
      prompt: zh
        ? "为咖啡新品制作一张 3:4 竖版封面底图。参考包装立在画面右下方，正面朝向镜头，标签保持可读。左上三分之一是受窗光照亮的平静墙面，供后期排两行深色标题。桌面与背景的交界线落在标题区下方，柔和阴影朝右延伸。保留品牌包装上的原有文字和配色，底图不另行生成标题或角标。"
        : "Make a 3:4 vertical cover base for a new coffee product. Stand the reference packaging at the lower right, facing the camera with its label legible. The upper-left third is a calm wall lit by window light, reserved for two lines of dark headline type later. The table-to-background boundary falls below the headline area, and a soft shadow reaches to the right. Keep the existing text and colors on the brand packaging, and generate no headline or corner badge in the base image.",
      category: zh ? "社媒封面" : "Social cover",
      tags: zh ? ["3:4 竖版", "标题留白", "小红书/社媒", "窗光"] : ["3:4 vertical", "headline room", "social"],
      credit_name: zh ? "crispy 内置库" : "crispy starter set",
      model: "",
      credit_url: "",
      notes: zh
        ? "竖版图文 · 为后期排版标题与角标预留干净空间。"
        : "Vertical image · room left clean for headline type.",
      sort_order: 50,
      created_at: null,
      updated_at: null,
    },
    {
      id: "demo-seed-narrative-illustration",
      seed_key: "narrative_illustration",
      is_default: true,
      is_customized: false,
      is_hidden: false,
      title: zh ? "叙事插画 · 木刻版画风" : "Narrative illustration · woodcut",
      media_type: "image",
      media_url: "/robe.jpg",
      poster_url: "",
      prompt: zh
        ? "画一幅雨后街角面馆的竖幅木刻版画。从街对面的屋檐下望去，门内的人俯身把一碗面端上桌。以大片墨黑压住近处屋檐，用短促的白色刻线勾出蒸汽、湿石板和水面倒影。只给店内灯光留一小块暖橙色，让视线沿倒影回到门口。画面边缘保留木板纹路，招牌只画轮廓。"
        : "Draw a vertical woodcut print of a noodle shop on a street corner after rain. Seen from under the eaves across the street, someone inside bends to set a bowl of noodles on a table. Hold the near eaves in a large mass of ink black, and use short white cut lines for steam, wet flagstones and water reflections. Leave only a small patch of warm orange for the shop light so the eye follows the reflection back to the door. Keep the wood grain at the edges and draw the sign in outline only.",
      category: zh ? "插画风格" : "Illustration",
      tags: zh ? ["木刻版画", "明暗对比", "局部暖色", "故事感"] : ["woodcut", "high contrast", "storytelling"],
      credit_name: zh ? "crispy 内置库" : "crispy starter set",
      model: "",
      credit_url: "",
      notes: zh
        ? "木刻版画 · 通过强明暗与单一暖色焦点建立叙事感。"
        : "Woodcut print · focus through light and dark.",
      sort_order: 60,
      created_at: null,
      updated_at: null,
    },
  ];
}

export function fetchInspirations(signal?: AbortSignal): Promise<InspirationListResponse> {
  return api<InspirationListResponse>("/inspirations", { signal });
}

export function createInspiration(draft: InspirationDraft): Promise<InspirationItem> {
  return api<InspirationItem>("/inspirations", {
    method: "POST",
    body: JSON.stringify(draft),
  });
}

export function updateInspiration(
  id: string,
  draft: Partial<InspirationDraft>,
): Promise<InspirationItem> {
  return api<InspirationItem>(`/inspirations/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(draft),
  });
}

export function deleteInspiration(
  id: string,
): Promise<{ deleted: boolean; soft_hidden: boolean; id: string }> {
  return api(`/inspirations/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function resetDefaultInspirations(): Promise<InspirationListResponse> {
  return api<InspirationListResponse>("/inspirations/reset-defaults", {
    method: "POST",
  });
}

export function uploadInspirationMedia(file: File): Promise<InspirationUploadResult> {
  const form = new FormData();
  form.append("file", file);
  return api<InspirationUploadResult>("/inspirations/upload", {
    method: "POST",
    body: form,
  });
}

export type InspirationBundleImportResult = {
  created: { id: string; title: string }[];
  updated: { id: string; title: string }[];
  skipped: { id: string; title: string; reason: string }[];
  errors: { index: number; title?: string; error: string }[];
  warnings: string[];
  summary: {
    total_in_bundle: number;
    created_count: number;
    updated_count: number;
    skipped_count: number;
    error_count: number;
    media_files_imported: number;
  };
};

export function inspirationExportUrl(category?: string): string {
  const params = new URLSearchParams();
  if (category && category !== "all") {
    params.set("category", category);
  }
  const qs = params.toString();
  return qs ? `/api/inspirations/export?${qs}` : "/api/inspirations/export";
}

export function importInspirationsBundle(
  file: File,
  conflictStrategy: "update_newer" | "skip" | "overwrite" = "update_newer",
): Promise<InspirationBundleImportResult> {
  const form = new FormData();
  form.append("file", file);
  return api<InspirationBundleImportResult>(
    `/inspirations/import-bundle?conflict_strategy=${encodeURIComponent(conflictStrategy)}`,
    {
      method: "POST",
      body: form,
    },
  );
}
