import { api, type Run, type RunMedia } from "./data";
import { pick, type Locale, type Localized } from "./i18n";
import type { BoardBriefItem, BoardScene } from "./boards";

export type HarnessTaskStatus =
  | "draft"
  | "ready"
  | "in_progress"
  | "needs_review"
  | "done";

export type TaskTemplateCard = {
  section: BoardBriefItem["section"];
  title: string;
  body: string;
  fields: { label: string; value: string }[];
  w: number;
  h: number;
};

export type TaskTemplate = {
  key: string;
  name_en: string;
  name_zh: string;
  description_en: string;
  description_zh: string;
  cards: TaskTemplateCard[];
};

export type TaskSummary = {
  id: string;
  task_code: string;
  title: string;
  name?: string;
  status: HarnessTaskStatus;
  raw_status?: string;
  task_mode: "harness" | "pipeline" | string;
  workspace_project_id: string | null;
  template_key: string;
  project_id: string;
  product_code: string;
  pipeline_mode: string;
  brief_summary: string;
  brief_card_count: number;
  board_id?: string | null;
  board_revision?: number;
  board_snapshot_uri?: string;
  media_count: number;
  media_previews: RunMedia[];
  agent_prompt: string;
  created_at: string | null;
  updated_at: string;
  demo_scene?: BoardScene;
};

export type TaskDetail = TaskSummary & {
  url: string;
  shop_project: Record<string, unknown>;
  board: {
    id: string | null;
    title: string;
    revision: number;
    snapshot_uri: string;
    goal: string;
    digest: string;
    brief_cards: {
      node_id: string;
      section: string;
      title: string;
      body: string;
      fields: { label: string; value: string }[];
    }[];
    output_specs?: {
      node_id: string;
      title: string;
      parent?: string | null;
      media_type?: "image" | "video";
      preset: string;
      aspect_ratio: string;
      width: number | null;
      height: number | null;
      dimensions: string;
      resolution: string;
      linked_targets: string[];
      linked_sources: string[];
    }[];
  };
  media: RunMedia[];
  pending_redraw_requests: unknown[];
};

export const HARNESS_STATUS_ORDER: HarnessTaskStatus[] = [
  "draft",
  "ready",
  "in_progress",
  "needs_review",
  "done",
];

const HARNESS_STATUS_LABELS: Record<HarnessTaskStatus, Localized> = {
  draft: { en: "Drafting", zh: "草稿整理中" },
  ready: { en: "Ready for Agent", zh: "待 Agent 接手" },
  in_progress: { en: "In Progress", zh: "创作中" },
  needs_review: { en: "Needs Review", zh: "待审核" },
  done: { en: "Done", zh: "已完成" },
};

export function normalizeTaskStatus(raw: string | null | undefined): HarnessTaskStatus {
  const value = (raw || "").trim().toLowerCase();
  if (
    value === "draft" ||
    value === "ready" ||
    value === "in_progress" ||
    value === "needs_review" ||
    value === "done"
  ) {
    return value;
  }
  if (value === "queued" || value === "running") return "in_progress";
  if (value === "waiting_review" || value === "failed" || value === "rejected")
    return "needs_review";
  if (value === "completed" || value === "approved") return "done";
  return "draft";
}

export function harnessStatusLabel(status: string | null | undefined, locale: Locale): string {
  const normalized = normalizeTaskStatus(status);
  return pick(HARNESS_STATUS_LABELS[normalized], locale);
}

export function harnessStatusTone(
  status: string | null | undefined,
): "idle" | "ready" | "running" | "review" | "done" {
  const normalized = normalizeTaskStatus(status);
  if (normalized === "ready") return "ready";
  if (normalized === "in_progress") return "running";
  if (normalized === "needs_review") return "review";
  if (normalized === "done") return "done";
  return "idle";
}

export function buildAgentHandoffPrompt(taskCode: string, title: string): string {
  const label = (title || taskCode).trim();
  return (
    `Work on Crispy task ${taskCode} ("${label}"). ` +
    `Call get_task("${taskCode}") via crispy-workbench MCP to read the brief cards, ` +
    `shop context, and canvas board, then start creating.`
  );
}

export function taskToRunCompat(task: TaskSummary): Run {
  return {
    id: task.id,
    name: task.title || task.task_code,
    product_code: task.task_code || task.product_code || task.id,
    status: task.raw_status || task.status,
    current_stage: null,
    pipeline_mode: task.pipeline_mode || "copy_image_only",
    updated_at: task.updated_at || new Date().toISOString(),
    project_id: task.workspace_project_id || task.project_id || "default",
    media_count: task.media_count,
    media_previews: task.media_previews,
  };
}

export function fetchTaskTemplates(): Promise<TaskTemplate[]> {
  return api<TaskTemplate[]>("/tasks/templates");
}

export function fetchTasks(params?: {
  workspace_project_id?: string;
  status?: string;
  query?: string;
  limit?: number;
}): Promise<TaskSummary[]> {
  const qs = new URLSearchParams();
  if (params?.workspace_project_id) {
    qs.set("workspace_project_id", params.workspace_project_id);
  }
  if (params?.status && params.status !== "all") {
    qs.set("status", params.status);
  }
  if (params?.query) {
    qs.set("query", params.query);
  }
  if (params?.limit) {
    qs.set("limit", String(params.limit));
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return api<TaskSummary[]>(`/tasks${suffix}`);
}

export function fetchTask(taskRef: string): Promise<TaskDetail> {
  return api<TaskDetail>(`/tasks/${encodeURIComponent(taskRef)}`);
}

export function createTask(payload: {
  title: string;
  template_key?: string;
  workspace_project_id?: string | null;
  goal?: string;
  status?: HarnessTaskStatus;
  inspiration_ids?: string[];
}): Promise<TaskDetail> {
  return api<TaskDetail>("/tasks", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateTask(
  taskRef: string,
  payload: {
    title?: string;
    status?: HarnessTaskStatus;
    workspace_project_id?: string | null;
  },
): Promise<TaskDetail> {
  return api<TaskDetail>(`/tasks/${encodeURIComponent(taskRef)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteTask(taskRef: string): Promise<{ ok: boolean; deleted: string }> {
  return api<{ ok: boolean; deleted: string }>(`/tasks/${encodeURIComponent(taskRef)}`, {
    method: "DELETE",
  });
}

export const DEFAULT_TASK_TEMPLATES: TaskTemplate[] = [
  {
    key: "blank",
    name_en: "Blank Canvas",
    name_zh: "空白画布",
    description_en: "Goal + Output Specs cards + open canvas for free visual direction.",
    description_zh: "目标卡 + 输出尺寸卡 + 自由画布，随时贴图、画框、补充卡片。",
    cards: [
      {
        section: "goal",
        title: "Idea & Goal",
        body: "",
        fields: [
          { label: "Objective", value: "" },
          { label: "Deliverable", value: "" },
        ],
        w: 400,
        h: 250,
      },
      {
        section: "deliverables",
        title: "Output Specs",
        body: "",
        fields: [
          { label: "Media", value: "Image" },
          { label: "Preset", value: "Shopify / Web Hero" },
          { label: "Aspect Ratio", value: "16:9" },
          { label: "Dimensions", value: "2048×1152 px" },
          { label: "Resolution", value: "2K" },
        ],
        w: 400,
        h: 420,
      },
    ],
  },
  {
    key: "social_post",
    name_en: "Social Post",
    name_zh: "社媒图文帖",
    description_en: "Goal, deliverables, channel/audience, and copy constraints.",
    description_zh: "包含目标、交付规格、渠道受众与文案约束卡片。",
    cards: [
      {
        section: "goal",
        title: "Idea & Goal",
        body: "",
        fields: [
          { label: "Campaign / Hook", value: "" },
          { label: "Offer / CTA", value: "" },
        ],
        w: 400,
        h: 250,
      },
      {
        section: "deliverables",
        title: "Deliverables & Format",
        body: "",
        fields: [
          { label: "Media", value: "Image" },
          { label: "Preset", value: "IG / Meta Post" },
          { label: "Aspect Ratio", value: "4:5" },
          { label: "Dimensions", value: "1080×1350 px" },
          { label: "Resolution", value: "1K" },
          { label: "Format", value: "Static post image + caption" },
          { label: "Variations", value: "3" },
        ],
        w: 400,
        h: 460,
      },
      {
        section: "channel",
        title: "Channel & Audience",
        body: "",
        fields: [
          { label: "Channel", value: "Instagram / Meta" },
          { label: "Audience", value: "" },
        ],
        w: 400,
        h: 250,
      },
      {
        section: "constraints",
        title: "Must-Haves & Avoid",
        body: "",
        fields: [
          { label: "Must include", value: "" },
          { label: "Avoid", value: "" },
        ],
        w: 400,
        h: 250,
      },
    ],
  },
  {
    key: "product_hero",
    name_en: "Product Hero",
    name_zh: "产品主视觉",
    description_en: "Hero shots for storefront, PDP, or marketplace listings.",
    description_zh: "适用于官网首图、详情页或平台主图的视觉规格卡。",
    cards: [
      {
        section: "goal",
        title: "Hero Shot Direction",
        body: "",
        fields: [
          { label: "Scene / Mood", value: "" },
          { label: "Lighting", value: "" },
        ],
        w: 400,
        h: 250,
      },
      {
        section: "deliverables",
        title: "Output Specs",
        body: "",
        fields: [
          { label: "Media", value: "Image" },
          { label: "Preset", value: "Product Square" },
          { label: "Aspect Ratio", value: "1:1" },
          { label: "Dimensions", value: "2048×2048 px" },
          { label: "Resolution", value: "2K" },
          { label: "Placement", value: "Storefront hero / PDP" },
          { label: "Count", value: "4" },
        ],
        w: 400,
        h: 460,
      },
      {
        section: "constraints",
        title: "Product Fidelity",
        body: "Keep logo, label typography, and packaging silhouette faithful to reference.",
        fields: [
          { label: "Preserve", value: "Brand mark & colorway" },
          { label: "Avoid", value: "" },
        ],
        w: 400,
        h: 270,
      },
    ],
  },
  {
    key: "carousel",
    name_en: "Carousel / Multi-Slide",
    name_zh: "多图轮播",
    description_en: "Narrative arc across slides with consistent visual style.",
    description_zh: "规划多页轮播叙事结构、每页重点与统一视觉风格。",
    cards: [
      {
        section: "goal",
        title: "Carousel Storyline",
        body: "",
        fields: [
          { label: "Slide 1 Hook", value: "" },
          { label: "Middle Proof", value: "" },
          { label: "Final CTA", value: "" },
        ],
        w: 400,
        h: 290,
      },
      {
        section: "deliverables",
        title: "Slide Specs",
        body: "",
        fields: [
          { label: "Media", value: "Image" },
          { label: "Preset", value: "IG / Meta Post" },
          { label: "Aspect Ratio", value: "4:5" },
          { label: "Dimensions", value: "1080×1350 px" },
          { label: "Resolution", value: "1K" },
          { label: "Slides", value: "5 slides" },
          { label: "Safe Margins", value: "Keep text clear of edges" },
        ],
        w: 400,
        h: 460,
      },
      {
        section: "copy",
        title: "On-Image Copy Points",
        body: "",
        fields: [
          { label: "Tone", value: "" },
          { label: "Language", value: "en-US" },
        ],
        w: 400,
        h: 250,
      },
    ],
  },
  {
    key: "short_video",
    name_en: "Short Video / Reel",
    name_zh: "短视频 / Reel",
    description_en: "Hook, pacing, visual beats, and caption/audio notes.",
    description_zh: "覆盖前三秒钩子、镜头节奏、画幅与字幕要求。",
    cards: [
      {
        section: "goal",
        title: "Video Concept & Hook",
        body: "",
        fields: [
          { label: "First 3s Hook", value: "" },
          { label: "Core Proof", value: "" },
          { label: "CTA", value: "" },
        ],
        w: 400,
        h: 290,
      },
      {
        section: "deliverables",
        title: "Format & Pacing",
        body: "",
        fields: [
          { label: "Media", value: "Video" },
          { label: "Preset", value: "TikTok / Reel / Story" },
          { label: "Aspect Ratio", value: "9:16" },
          { label: "Dimensions", value: "1080×1920 px" },
          { label: "Resolution", value: "1080p" },
          { label: "Channel", value: "TikTok / Reels / Shorts" },
          { label: "Duration", value: "15s" },
        ],
        w: 400,
        h: 460,
      },
      {
        section: "constraints",
        title: "Visual & Audio Rules",
        body: "",
        fields: [
          { label: "Captions", value: "Burned-in concise subtitles" },
          { label: "Avoid", value: "" },
        ],
        w: 400,
        h: 250,
      },
    ],
  },
];

export function buildDemoSceneFromTemplate(
  templateKey: string,
  title: string,
): BoardScene {
  const tpl =
    DEFAULT_TASK_TEMPLATES.find((t) => t.key === templateKey) ??
    DEFAULT_TASK_TEMPLATES[0];
  let cursorY = 40;
  const items: BoardBriefItem[] = tpl.cards.map((card, index) => {
    const node: BoardBriefItem = {
      type: "brief",
      id: `br_demo_${index + 1}`,
      x: 40,
      y: cursorY,
      w: card.w,
      h: card.h,
      section: card.section,
      title: card.title,
      body: index === 0 && !card.body ? title : card.body,
      fields: card.fields.map((f) => ({ ...f })),
      created_by: "human",
    };
    cursorY += card.h + 24;
    return node;
  });
  return {
    version: 1,
    goal: title,
    items,
    links: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  };
}

export function demoTasks(locale: Locale): TaskSummary[] {
  const txt = (en: string, zh: string) => pick({ en, zh }, locale);
  const title1 = txt("Summer Linen Capsule Launch", "夏日亚麻胶囊系列上新");
  const title2 = txt("Citrus Serum Storefront Hero", "柑橘精华官网首图");
  const title3 = txt("5-Slide Routine Carousel", "5 页护肤流程轮播图");
  return [
    {
      id: "TSK-001",
      task_code: "TSK-001",
      title: title1,
      name: title1,
      status: "needs_review",
      raw_status: "needs_review",
      task_mode: "harness",
      workspace_project_id: "example",
      template_key: "social_post",
      project_id: "example",
      product_code: "TSK-001",
      pipeline_mode: "copy_image_only",
      brief_summary: txt(
        "Warm golden-hour editorial lookbook, 3 static 4:5 variations + caption.",
        "暖调黄金时段质感大片，产出 3 张 4:5 图文方案。",
      ),
      brief_card_count: 4,
      media_count: 1,
      media_previews: [
        { uri: "/demo/linen-dress.svg", kind: "image", source: "generated" },
      ],
      agent_prompt: buildAgentHandoffPrompt("TSK-001", title1),
      created_at: "2026-12-02T09:00:00Z",
      updated_at: "2026-12-03T11:20:00Z",
      demo_scene: buildDemoSceneFromTemplate("social_post", title1),
    },
    {
      id: "TSK-002",
      task_code: "TSK-002",
      title: title2,
      name: title2,
      status: "ready",
      raw_status: "ready",
      task_mode: "harness",
      workspace_project_id: "example",
      template_key: "product_hero",
      project_id: "example",
      product_code: "TSK-002",
      pipeline_mode: "copy_image_only",
      brief_summary: txt(
        "Keep glass dropper proportions accurate; wet travertine stone backdrop.",
        "保持滴管瓶比例准确，搭配湿润洞石自然光背景。",
      ),
      brief_card_count: 3,
      media_count: 1,
      media_previews: [
        { uri: "/demo/citrus-serum.svg", kind: "image", source: "input" },
      ],
      agent_prompt: buildAgentHandoffPrompt("TSK-002", title2),
      created_at: "2026-12-03T08:15:00Z",
      updated_at: "2026-12-03T10:05:00Z",
      demo_scene: buildDemoSceneFromTemplate("product_hero", title2),
    },
    {
      id: "TSK-003",
      task_code: "TSK-003",
      title: title3,
      name: title3,
      status: "draft",
      raw_status: "draft",
      task_mode: "harness",
      workspace_project_id: "example",
      template_key: "carousel",
      project_id: "example",
      product_code: "TSK-003",
      pipeline_mode: "copy_image_only",
      brief_summary: txt(
        "Morning vs evening routine breakdown across 5 consistent slides.",
        "拆解早晚护肤步骤，保持 5 页风格一致。",
      ),
      brief_card_count: 2,
      media_count: 0,
      media_previews: [],
      agent_prompt: buildAgentHandoffPrompt("TSK-003", title3),
      created_at: "2026-12-03T12:00:00Z",
      updated_at: "2026-12-03T12:00:00Z",
      demo_scene: buildDemoSceneFromTemplate("carousel", title3),
    },
  ];
}
