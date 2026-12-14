import { api } from "./data";
import type { Locale } from "./i18n";

export type MediaModality = "image" | "video";
export type MediaTier = "external_gateway" | "builtin";
export type MediaProtocol =
  | "openai_images"
  | "openai_chat_image"
  | "gemini_native"
  | "async_openai_images";

export type SecretStatus = {
  configured: boolean;
  source: "local_secret" | "env" | "none";
  masked: string | null;
};

export type MediaModelProfile = {
  id: string;
  name: string;
  modality: MediaModality;
  tier: MediaTier;
  protocol: MediaProtocol;
  provider_name: string;
  model_name: string;
  api_base_url: string | null;
  api_key_env: string | null;
  secret_ref: string | null;
  secret_status: SecretStatus;
  supports_reference_images: boolean;
  default_size: string | null;
  extra: Record<string, unknown>;
  enabled: boolean;
  is_default: boolean;
  created_at: string | null;
  updated_at: string | null;
};

export type EffectiveMediaRoute = {
  modality: MediaModality;
  routing_mode: "auto" | "locked_profile";
  effective_mode: "auto" | "locked_profile";
  prefer_harness_native: boolean;
  prefer_external_gateway: boolean;
  locked_profile: MediaModelProfile | null;
  run_override_profile: MediaModelProfile | null;
  default_gateway_profile: MediaModelProfile | null;
  default_builtin_profile: MediaModelProfile | null;
  backend_selected_profile: MediaModelProfile | null;
  tiers: {
    harness_native: { enabled: boolean; available: boolean; mode: string };
    external_gateway: {
      enabled: boolean;
      configured: boolean;
      ready: boolean;
      profile_name: string | null;
    };
    builtin: {
      enabled: boolean;
      configured: boolean;
      ready: boolean;
      profile_name: string | null;
    };
  };
  agent_guidance: string;
};

export type MediaProvenance = {
  generation_tier?: "harness_native" | "external_gateway" | "builtin" | "unknown";
  generator_actor?: string;
  engine?: string | null;
  model_label?: string | null;
  modality?: string | null;
  mime_type?: string | null;
  recipe?: Record<string, unknown>;
  derived_from?: string[];
  model_profile_id?: string | null;
  model_profile_name?: string | null;
  provider_name?: string | null;
  provider_protocol?: string | null;
  model_name?: string | null;
  prompt?: string;
  reference_uris?: string[];
  source_asset_uri?: string | null;
  created_at?: string;
};

export type HandoffPacket = {
  task_code?: string;
  task_title?: string;
  request_id?: string;
  modality?: string;
  request_kind?: string;
  preferred_engine?: string | null;
  preferred_model?: string | null;
  size?: string | null;
  source_asset_uri?: string | null;
  reference_uris?: string[];
  prompt?: string;
  markdown?: string;
};

export type MediaGenerationRequest = {
  id: string;
  run_id: string;
  board_id: string | null;
  modality: string;
  request_kind: "redraw" | "generate";
  status: "pending" | "claimed" | "completed" | "cancelled" | "failed";
  source_asset_uri: string | null;
  source_asset_id: string | null;
  prompt: string;
  reference_uris: string[];
  size: string | null;
  preferred_actor: string | null;
  preferred_engine: string | null;
  preferred_model: string | null;
  handoff_packet: HandoffPacket;
  allow_any_actor: boolean;
  claimed_by: string | null;
  claimed_at: string | null;
  target_profile_id: string | null;
  result_asset_uri: string | null;
  result_asset_id: string | null;
  result_board_node_id: string | null;
  result_provenance: MediaProvenance;
  error_message: string | null;
  metadata: Record<string, unknown>;
  created_at: string | null;
  updated_at: string | null;
  completed_at: string | null;
};

export type AigcEnginePreference = {
  id: string;
  workspace_project_id: string | null;
  name: string;
  modality: string;
  channel: string;
  engine_hint: string;
  model_label: string;
  web_url: string;
  notes: string;
  source: "human" | "agent_advertised" | string;
  enabled: boolean;
  is_default: boolean;
  created_at: string | null;
  updated_at: string | null;
};

export type AigcModalityPreference = {
  id: string | null;
  workspace_project_id: string | null;
  modality: string;
  mode: "auto" | "preferred";
  preferred_engine: string | null;
  preferred_model: string | null;
  notes: string;
  updated_at: string | null;
};

export type ObservedModelEntry = {
  model_label: string;
  engine_label: string;
  modality: string;
  output_count: number;
  last_used_at: string | null;
};

export type FallbackLadderStep = {
  step: number;
  key: string;
  title: string;
  description: string;
};

export type AigcPreferencesOverview = {
  workspace_project_id: string | null;
  modality_defaults: AigcModalityPreference[];
  engines: AigcEnginePreference[];
  observed_models: ObservedModelEntry[];
  fallback_ladder: FallbackLadderStep[];
};

export type ModelTrustRow = {
  model_label: string;
  engine_label: string;
  modality: string;
  total_outputs: number;
  approved_count: number;
  needs_redraw_count: number;
  redraw_requests_count: number;
  approval_rate: number | null;
  last_used_at: string | null;
};

export type MediaModelTestResult = {
  ok: boolean;
  status_code: number | null;
  latency_ms: number;
  detail: string;
  model_found: boolean | null;
  sample_bytes?: number;
  sample_mime?: string;
};

export const protocolLabels: Record<MediaProtocol, { en: string; zh: string }> = {
  openai_images: {
    en: "OpenAI Images (/images/generations & edits)",
    zh: "OpenAI 生图接口 (/images/generations)",
  },
  openai_chat_image: {
    en: "OpenAI Chat Image (Relays / OpenRouter Gemini)",
    zh: "OpenAI Chat 多模态出图（中转 / OpenRouter Gemini）",
  },
  gemini_native: {
    en: "Google Gemini / Imagen Native",
    zh: "Google Gemini / Imagen 原生接口",
  },
  async_openai_images: {
    en: "Async Task Polling (APIMart / Aggregator)",
    zh: "异步提交轮询接口（APIMart / 聚合站）",
  },
};

export const quickPresets: {
  id: string;
  label: { en: string; zh: string };
  tier: MediaTier;
  protocol: MediaProtocol;
  provider_name: string;
  model_name: string;
  api_base_url: string;
  api_key_env: string;
  default_size: string;
}[] = [
  {
    id: "openai_gpt_image",
    label: { en: "OpenAI GPT-Image", zh: "OpenAI 官方生图" },
    tier: "builtin",
    protocol: "openai_images",
    provider_name: "openai",
    model_name: "gpt-image-1",
    api_base_url: "https://api.openai.com/v1",
    api_key_env: "CRISPY_API_KEY_OPENAI",
    default_size: "1:1",
  },
  {
    id: "gemini_native_flash",
    label: { en: "Gemini Native (Nano Banana)", zh: "Gemini 原生生图" },
    tier: "builtin",
    protocol: "gemini_native",
    provider_name: "google",
    model_name: "gemini-2.5-flash-image",
    api_base_url: "https://generativelanguage.googleapis.com/v1beta",
    api_key_env: "CRISPY_API_KEY_GEMINI",
    default_size: "1:1",
  },
  {
    id: "cc_switch_proxy",
    label: { en: "CC Switch / Local Gateway", zh: "CC Switch / 本地网关" },
    tier: "external_gateway",
    protocol: "openai_images",
    provider_name: "cc-switch",
    model_name: "gpt-image-1",
    api_base_url: "http://127.0.0.1:4000/v1",
    api_key_env: "",
    default_size: "1:1",
  },
  {
    id: "openrouter_gemini",
    label: { en: "OpenRouter / Relay Gemini Chat", zh: "OpenRouter / 中转 Gemini" },
    tier: "external_gateway",
    protocol: "openai_chat_image",
    provider_name: "openrouter",
    model_name: "google/gemini-2.5-flash-image",
    api_base_url: "https://openrouter.ai/api/v1",
    api_key_env: "",
    default_size: "1:1",
  },
];

export function formatProvenanceLabel(
  prov: MediaProvenance | null | undefined,
  locale: Locale,
): string {
  if (!prov) return "";
  const zh = locale === "zh";
  const model = prov.model_label || prov.model_profile_name || prov.model_name || "";
  const engine = prov.engine || prov.generator_actor || "";
  if (model && engine && model.toLowerCase() !== engine.toLowerCase()) {
    return `${model} · ${engine}`;
  }
  const tier = prov.generation_tier || "unknown";
  if (model) return model;
  if (tier === "harness_native") {
    return zh ? `Agent 原生 · ${engine || "Agent"}` : `Agent native · ${engine || "Agent"}`;
  }
  if (tier === "external_gateway") {
    return zh ? `外部工具 · ${engine || "External"}` : `External tool · ${engine || "External"}`;
  }
  if (tier === "builtin") {
    return zh ? `内置模型 · ${engine || "Built-in"}` : `Built-in · ${engine || "Built-in"}`;
  }
  return engine || "";
}

export const starterEnginePresets: {
  id: string;
  label: { en: string; zh: string };
  name: string;
  modality: string;
  channel: string;
  engine_hint: string;
  model_label: string;
  web_url: string;
  notes: { en: string; zh: string };
}[] = [
  {
    id: "nano_banana_pro",
    label: { en: "Nano Banana Pro (Agent)", zh: "Nano Banana Pro (Agent 原生)" },
    name: "Nano Banana Pro",
    modality: "image",
    channel: "agent_native",
    engine_hint: "antigravity-native",
    model_label: "Nano Banana Pro",
    web_url: "",
    notes: { en: "Fast product & lifestyle hero shots via attached agent", zh: "通过已连接 Agent 快速生成产品与生活方式主图" },
  },
  {
    id: "midjourney_web",
    label: { en: "Midjourney Web", zh: "Midjourney 网页版" },
    name: "Midjourney Web",
    modality: "image",
    channel: "web_manual",
    engine_hint: "human:midjourney-web",
    model_label: "Midjourney v7",
    web_url: "https://www.midjourney.com",
    notes: { en: "Editorial art direction & moodboards — copy handoff packet & drop result", zh: "杂志感视觉与情绪板——复制交接指令包生成后拖回结果" },
  },
  {
    id: "jimeng_seedance",
    label: { en: "Jimeng / Seedance 2", zh: "即梦 / Seedance 2" },
    name: "Jimeng / Seedance 2",
    modality: "video",
    channel: "web_manual",
    engine_hint: "human:jimeng-web",
    model_label: "Seedance 2",
    web_url: "https://jimeng.jianying.com",
    notes: { en: "Short e-commerce motion clips & product video", zh: "电商短视频与动态镜头生成" },
  },
  {
    id: "kling_video",
    label: { en: "Kling Video", zh: "可灵 Kling 视频" },
    name: "Kling Video",
    modality: "video",
    channel: "web_manual",
    engine_hint: "human:kling-web",
    model_label: "Kling 2.0",
    web_url: "https://klingai.com",
    notes: { en: "Camera control & human motion video clips", zh: "运镜控制与人物动态视频" },
  },
  {
    id: "suno_audio",
    label: { en: "Suno Audio", zh: "Suno 音频 / 配乐" },
    name: "Suno Audio",
    modality: "audio",
    channel: "web_manual",
    engine_hint: "human:suno-web",
    model_label: "Suno v4.5",
    web_url: "https://suno.com",
    notes: { en: "Brand jingles, background tracks & audio beds", zh: "品牌片头曲、背景音乐与音效" },
  },
  {
    id: "local_comfyui",
    label: { en: "Local ComfyUI", zh: "本地 ComfyUI 工作流" },
    name: "Local ComfyUI",
    modality: "image",
    channel: "local_workflow",
    engine_hint: "comfyui",
    model_label: "ComfyUI Workflow",
    web_url: "http://127.0.0.1:8188",
    notes: { en: "Repeatable ControlNet / Dimension Card local graph", zh: "可复现的 ControlNet / 维度卡本地工作流" },
  },
];

export function isHarnessNativeProvenance(prov: MediaProvenance | null | undefined): boolean {
  if (!prov) return false;
  if (prov.generation_tier === "harness_native") return true;
  return (
    prov.generation_tier === "external_gateway" &&
    !prov.model_profile_id &&
    Boolean(prov.generator_actor && !["builtin", "pipeline", "unknown"].includes(prov.generator_actor))
  );
}

export function fetchMediaModels(modality: MediaModality = "image", enabledOnly = false) {
  const qs = new URLSearchParams({ modality });
  if (enabledOnly) qs.set("enabled_only", "true");
  return api<MediaModelProfile[]>(`/media-models?${qs.toString()}`);
}

export function createMediaModel(payload: Record<string, unknown>) {
  return api<MediaModelProfile>("/media-models", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateMediaModel(profileId: string, payload: Record<string, unknown>) {
  return api<MediaModelProfile>(`/media-models/${encodeURIComponent(profileId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteMediaModel(profileId: string) {
  return api<{ ok: boolean; id: string }>(`/media-models/${encodeURIComponent(profileId)}`, {
    method: "DELETE",
  });
}

export function testMediaModel(profileId: string, runSample = false) {
  return api<MediaModelTestResult>(`/media-models/${encodeURIComponent(profileId)}/test`, {
    method: "POST",
    body: JSON.stringify({ run_sample: runSample }),
  });
}

export function fetchMediaRoutingPolicy(modality: MediaModality = "image") {
  return api<EffectiveMediaRoute>(`/media-routing-policy?modality=${encodeURIComponent(modality)}`);
}

export function updateMediaRoutingPolicy(payload: Record<string, unknown>) {
  return api<EffectiveMediaRoute>("/media-routing-policy", {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function fetchRunGenerationRequests(runId: string) {
  return api<MediaGenerationRequest[]>(`/runs/${encodeURIComponent(runId)}/generation-requests`);
}

export function createRunGenerationRequest(runId: string, payload: Record<string, unknown>) {
  return api<{ request: MediaGenerationRequest; generated: Record<string, unknown> | null }>(
    `/runs/${encodeURIComponent(runId)}/generation-requests`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export function reassignGenerationRequest(requestId: string, payload: Record<string, unknown>) {
  return api<{ request: MediaGenerationRequest; generated: Record<string, unknown> | null }>(
    `/generation-requests/${encodeURIComponent(requestId)}/reassign`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export function cancelGenerationRequest(requestId: string) {
  return api<MediaGenerationRequest>(`/generation-requests/${encodeURIComponent(requestId)}/cancel`, {
    method: "POST",
  });
}

export function fetchAigcPreferences(workspaceProjectId?: string, modality?: string) {
  const qs = new URLSearchParams();
  if (workspaceProjectId) qs.set("workspace_project_id", workspaceProjectId);
  if (modality && modality !== "all") qs.set("modality", modality);
  const query = qs.toString();
  return api<AigcPreferencesOverview>(`/aigc/preferences${query ? `?${query}` : ""}`);
}

export function createAigcEngine(payload: Record<string, unknown>) {
  return api<AigcEnginePreference>("/aigc/engines", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateAigcEngine(engineId: string, payload: Record<string, unknown>) {
  return api<AigcEnginePreference>(`/aigc/engines/${encodeURIComponent(engineId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteAigcEngine(engineId: string) {
  return api<{ ok: boolean; id: string }>(`/aigc/engines/${encodeURIComponent(engineId)}`, {
    method: "DELETE",
  });
}

export function updateModalityPreference(modality: string, payload: Record<string, unknown>) {
  return api<AigcModalityPreference>(`/aigc/modality-preferences/${encodeURIComponent(modality)}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function uploadRunArtifact(
  runId: string,
  file: File,
  options: {
    fulfills_request_id?: string | null;
    source_asset_uri?: string | null;
    modality?: string | null;
    engine?: string | null;
    model_label?: string | null;
    prompt?: string | null;
    caption?: string | null;
    role?: string | null;
    pin_to_board?: boolean;
  } = {},
) {
  const form = new FormData();
  form.append("file", file);
  if (options.fulfills_request_id) form.append("fulfills_request_id", options.fulfills_request_id);
  if (options.source_asset_uri) form.append("source_asset_uri", options.source_asset_uri);
  if (options.modality) form.append("modality", options.modality);
  if (options.engine) form.append("engine", options.engine);
  if (options.model_label) form.append("model_label", options.model_label);
  if (options.prompt) form.append("prompt", options.prompt);
  if (options.caption) form.append("caption", options.caption);
  if (options.role) form.append("role", options.role);
  form.append("pin_to_board", options.pin_to_board === false ? "false" : "true");
  return api<Record<string, unknown>>(`/runs/${encodeURIComponent(runId)}/artifacts/upload`, {
    method: "POST",
    body: form,
  });
}

export function recordArtifactTrustVote(
  runId: string,
  payload: {
    artifact_uri: string;
    verdict: "approved" | "needs_redraw";
    artifact_id?: string | null;
    note?: string;
  },
) {
  return api<Record<string, unknown>>(`/runs/${encodeURIComponent(runId)}/artifacts/trust`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchModelTrustScorecard(workspaceProjectId?: string, modality?: string) {
  const qs = new URLSearchParams();
  if (workspaceProjectId) qs.set("workspace_project_id", workspaceProjectId);
  if (modality && modality !== "all") qs.set("modality", modality);
  const query = qs.toString();
  return api<{ rows: ModelTrustRow[] }>(`/aigc/trust-scorecard${query ? `?${query}` : ""}`);
}

export const demoAigcPreferences: AigcPreferencesOverview = {
  workspace_project_id: "example",
  modality_defaults: [
    {
      id: null,
      workspace_project_id: "example",
      modality: "image",
      mode: "auto",
      preferred_engine: null,
      preferred_model: null,
      notes: "",
      updated_at: null,
    },
    {
      id: null,
      workspace_project_id: "example",
      modality: "video",
      mode: "preferred",
      preferred_engine: "human:jimeng-web",
      preferred_model: "Seedance 2",
      notes: "",
      updated_at: null,
    },
    {
      id: null,
      workspace_project_id: "example",
      modality: "audio",
      mode: "auto",
      preferred_engine: null,
      preferred_model: null,
      notes: "",
      updated_at: null,
    },
    {
      id: null,
      workspace_project_id: "example",
      modality: "3d",
      mode: "auto",
      preferred_engine: null,
      preferred_model: null,
      notes: "",
      updated_at: null,
    },
  ],
  engines: [
    {
      id: "demo-eng-nano",
      workspace_project_id: "example",
      name: "Nano Banana Pro",
      modality: "image",
      channel: "agent_native",
      engine_hint: "antigravity-native",
      model_label: "Nano Banana Pro",
      web_url: "",
      notes: "Attached agent native image generation",
      source: "agent_advertised",
      enabled: true,
      is_default: true,
      created_at: null,
      updated_at: null,
    },
    {
      id: "demo-eng-jimeng",
      workspace_project_id: "example",
      name: "Jimeng / Seedance 2",
      modality: "video",
      channel: "web_manual",
      engine_hint: "human:jimeng-web",
      model_label: "Seedance 2",
      web_url: "https://jimeng.jianying.com",
      notes: "Copy handoff packet & drop MP4 result back onto task",
      source: "human",
      enabled: true,
      is_default: true,
      created_at: null,
      updated_at: null,
    },
  ],
  observed_models: [
    {
      model_label: "Nano Banana Pro",
      engine_label: "antigravity-native",
      modality: "image",
      output_count: 6,
      last_used_at: null,
    },
  ],
  fallback_ladder: [],
};

export const demoTrustScorecard: ModelTrustRow[] = [
  {
    model_label: "Nano Banana Pro",
    engine_label: "antigravity-native",
    modality: "image",
    total_outputs: 6,
    approved_count: 5,
    needs_redraw_count: 1,
    redraw_requests_count: 1,
    approval_rate: 83,
    last_used_at: null,
  },
];

export const demoMediaModels: MediaModelProfile[] = [
  {
    id: "demo-gw-ccswitch",
    name: "CC Switch · GPT Image",
    modality: "image",
    tier: "external_gateway",
    protocol: "openai_images",
    provider_name: "cc-switch",
    model_name: "gpt-image-1",
    api_base_url: "http://127.0.0.1:4000/v1",
    api_key_env: null,
    secret_ref: "media_profile_demo_gw",
    secret_status: { configured: true, source: "local_secret", masked: "sk-c…89ab" },
    supports_reference_images: true,
    default_size: "1:1",
    extra: {},
    enabled: true,
    is_default: false,
    created_at: null,
    updated_at: null,
  },
  {
    id: "demo-builtin-gemini",
    name: "Gemini Native · Nano Banana",
    modality: "image",
    tier: "builtin",
    protocol: "gemini_native",
    provider_name: "google",
    model_name: "gemini-2.5-flash-image",
    api_base_url: "https://generativelanguage.googleapis.com/v1beta",
    api_key_env: "CRISPY_API_KEY_GEMINI",
    secret_ref: null,
    secret_status: { configured: true, source: "env", masked: "AIza…3k9Q" },
    supports_reference_images: true,
    default_size: "1:1",
    extra: {},
    enabled: true,
    is_default: true,
    created_at: null,
    updated_at: null,
  },
];

export function demoRoutingPolicy(models: MediaModelProfile[]): EffectiveMediaRoute {
  const gw = models.find((m) => m.enabled && m.tier === "external_gateway") ?? null;
  const bi = models.find((m) => m.enabled && m.tier === "builtin") ?? null;
  const def = models.find((m) => m.enabled && m.is_default) ?? gw ?? bi ?? null;
  return {
    modality: "image",
    routing_mode: "auto",
    effective_mode: "auto",
    prefer_harness_native: true,
    prefer_external_gateway: true,
    locked_profile: null,
    run_override_profile: null,
    default_gateway_profile: gw,
    default_builtin_profile: bi,
    backend_selected_profile: def,
    tiers: {
      harness_native: { enabled: true, available: true, mode: "mcp_collaborative" },
      external_gateway: {
        enabled: true,
        configured: Boolean(gw),
        ready: Boolean(gw?.secret_status.configured),
        profile_name: gw?.name ?? null,
      },
      builtin: {
        enabled: true,
        configured: Boolean(bi),
        ready: Boolean(bi?.secret_status.configured),
        profile_name: bi?.name ?? null,
      },
    },
    agent_guidance:
      "Auto 3-tier routing active: Harness native → External gateway → Built-in adapter.",
  };
}
