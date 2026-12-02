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

export type MediaGenerationRequest = {
  id: string;
  run_id: string;
  board_id: string | null;
  modality: MediaModality;
  request_kind: "redraw" | "generate";
  status: "pending" | "claimed" | "completed" | "cancelled" | "failed";
  source_asset_uri: string | null;
  source_asset_id: string | null;
  prompt: string;
  reference_uris: string[];
  size: string | null;
  preferred_actor: string | null;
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
  const tier = prov.generation_tier || "unknown";
  const actor = prov.generator_actor || "";
  const model = prov.model_profile_name || prov.model_name || "";
  if (tier === "harness_native") {
    return zh
      ? `Harness 原生 · ${actor || "Agent"}${model ? ` (${model})` : ""}`
      : `Harness native · ${actor || "Agent"}${model ? ` (${model})` : ""}`;
  }
  if (tier === "external_gateway") {
    return zh
      ? `外部网关 · ${model || actor || "Gateway"}`
      : `External gateway · ${model || actor || "Gateway"}`;
  }
  if (tier === "builtin") {
    return zh
      ? `内置模型 · ${model || actor || "Built-in"}`
      : `Built-in · ${model || actor || "Built-in"}`;
  }
  return model || actor || "";
}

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
