import { useEffect, useState, type FormEvent } from "react";
import {
  Check,
  Copy,
  KeyRound,
  LoaderCircle,
  Pencil,
  PlugZap,
  Plus,
  Power,
  RefreshCw,
  Sliders,
  Sparkles,
  Star,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "./components/ui/button";
import { Breadcrumb, Field, IconButton } from "./components/console-controls";
import { AnimatedSelection, PolishedSurface } from "./components/polish";
import * as Tooltip from "@radix-ui/react-tooltip";
import { useI18n } from "./i18n";
import {
  createMediaModel,
  deleteMediaModel,
  demoMediaModels,
  demoRoutingPolicy,
  fetchMediaModels,
  fetchMediaRoutingPolicy,
  protocolLabels,
  quickPresets,
  testMediaModel,
  updateMediaModel,
  updateMediaRoutingPolicy,
  type EffectiveMediaRoute,
  type MediaModality,
  type MediaModelProfile,
  type MediaModelTestResult,
  type MediaProtocol,
  type MediaTier,
} from "./media-models";

type FormState = {
  id: string | null;
  name: string;
  tier: MediaTier;
  protocol: MediaProtocol;
  provider_name: string;
  model_name: string;
  api_base_url: string;
  api_key: string;
  api_key_env: string;
  clear_api_key: boolean;
  default_size: string;
  supports_reference_images: boolean;
  enabled: boolean;
  is_default: boolean;
};

const emptyForm: FormState = {
  id: null,
  name: "",
  tier: "builtin",
  protocol: "openai_images",
  provider_name: "openai",
  model_name: "",
  api_base_url: "",
  api_key: "",
  api_key_env: "",
  clear_api_key: false,
  default_size: "1:1",
  supports_reference_images: true,
  enabled: true,
  is_default: false,
};

function profileToForm(profile: MediaModelProfile): FormState {
  return {
    id: profile.id,
    name: profile.name,
    tier: profile.tier,
    protocol: profile.protocol,
    provider_name: profile.provider_name,
    model_name: profile.model_name,
    api_base_url: profile.api_base_url || "",
    api_key: "",
    api_key_env: profile.api_key_env || "",
    clear_api_key: false,
    default_size: profile.default_size || "1:1",
    supports_reference_images: profile.supports_reference_images,
    enabled: profile.enabled,
    is_default: profile.is_default,
  };
}

export default function MediaModelsPage({
  demo,
  notify,
}: {
  demo: boolean;
  notify: (text: string) => void;
}) {
  const { t, locale } = useI18n();
  const [modality, setModality] = useState<MediaModality>("image");
  const [models, setModels] = useState<MediaModelProfile[]>(() =>
    demo ? demoMediaModels : [],
  );
  const [policy, setPolicy] = useState<EffectiveMediaRoute | null>(() =>
    demo ? demoRoutingPolicy(demoMediaModels) : null,
  );
  const [loading, setLoading] = useState(!demo);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [form, setForm] = useState<FormState | null>(null);
  const [editingSecretStatus, setEditingSecretStatus] =
    useState<MediaModelProfile["secret_status"] | null>(null);
  const [testResults, setTestResults] = useState<
    Record<string, MediaModelTestResult | "testing">
  >({});
  const [showMcpGuide, setShowMcpGuide] = useState(false);

  useEffect(() => {
    if (demo) {
      setModels(demoMediaModels);
      setPolicy(demoRoutingPolicy(demoMediaModels));
      setLoading(false);
      return;
    }
    if (modality === "video") {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError("");
    Promise.all([fetchMediaModels("image"), fetchMediaRoutingPolicy("image")])
      .then(([list, route]) => {
        if (cancelled) return;
        setModels(list);
        setPolicy(route);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [demo, modality, revision]);

  const enabledModels = models.filter((m) => m.enabled);

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        "crispy-workbench": {
          command: "uv",
          args: [
            "run",
            "python",
            "-m",
            "app.mcp.workbench",
            "--actor",
            "antigravity",
          ],
        },
      },
    },
    null,
    2,
  );

  async function savePolicy(patch: Record<string, unknown>) {
    if (demo) {
      setPolicy((prev) =>
        prev
          ? {
              ...prev,
              ...patch,
              effective_mode:
                patch.routing_mode === "locked_profile"
                  ? "locked_profile"
                  : patch.routing_mode === "auto"
                    ? "auto"
                    : prev.effective_mode,
            }
          : prev,
      );
      notify(t("Updated in demo mode", "已在演示模式更新"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const updated = await updateMediaRoutingPolicy({
        modality: "image",
        ...patch,
      });
      setPolicy(updated);
      notify(t("Routing policy saved", "路由策略已保存"));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submitForm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!form) return;
    if (!form.name.trim() || !form.model_name.trim()) {
      setError(t("Name and model ID are required", "请填写名称和模型 ID"));
      return;
    }
    if (demo) {
      notify(t("Saved in demo mode", "演示模式下已模拟保存"));
      setForm(null);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const basePayload: Record<string, unknown> = {
        name: form.name.trim(),
        tier: form.tier,
        protocol: form.protocol,
        provider_name: form.provider_name.trim() || "openai",
        model_name: form.model_name.trim(),
        api_base_url: form.api_base_url.trim() || null,
        api_key_env: form.api_key_env.trim() || null,
        default_size: form.default_size.trim() || null,
        supports_reference_images: form.supports_reference_images,
        enabled: form.enabled,
        is_default: form.is_default,
      };
      if (form.api_key.trim()) {
        basePayload.api_key = form.api_key.trim();
      }
      if (form.id) {
        if (form.clear_api_key) basePayload.clear_api_key = true;
        await updateMediaModel(form.id, basePayload);
        notify(t("Model updated", "模型已更新"));
      } else {
        await createMediaModel({ modality: "image", ...basePayload });
        notify(t("Model added", "模型已添加"));
      }
      setForm(null);
      setEditingSecretStatus(null);
      setRevision((r) => r + 1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleTest(profile: MediaModelProfile) {
    if (demo) {
      setTestResults((prev) => ({
        ...prev,
        [profile.id]: {
          ok: true,
          status_code: 200,
          latency_ms: 42,
          detail: t("Demo mode · connection simulated", "演示模式 · 模拟连通成功"),
          model_found: true,
        },
      }));
      return;
    }
    setTestResults((prev) => ({ ...prev, [profile.id]: "testing" }));
    try {
      const result = await testMediaModel(profile.id, false);
      setTestResults((prev) => ({ ...prev, [profile.id]: result }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [profile.id]: {
          ok: false,
          status_code: null,
          latency_ms: 0,
          detail: (err as Error).message,
          model_found: null,
        },
      }));
    }
  }

  async function handleSetDefault(profile: MediaModelProfile) {
    if (demo) {
      setModels((prev) =>
        prev.map((m) => ({ ...m, is_default: m.id === profile.id })),
      );
      return;
    }
    setBusy(true);
    try {
      await updateMediaModel(profile.id, { is_default: true, enabled: true });
      notify(t(`Default set to ${profile.name}`, `已设为默认模型：${profile.name}`));
      setRevision((r) => r + 1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleEnabled(profile: MediaModelProfile) {
    if (demo) {
      setModels((prev) =>
        prev.map((m) =>
          m.id === profile.id ? { ...m, enabled: !m.enabled } : m,
        ),
      );
      return;
    }
    setBusy(true);
    try {
      await updateMediaModel(profile.id, { enabled: !profile.enabled });
      setRevision((r) => r + 1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(profile: MediaModelProfile) {
    if (demo) {
      setModels((prev) => prev.filter((m) => m.id !== profile.id));
      return;
    }
    setBusy(true);
    try {
      await deleteMediaModel(profile.id);
      notify(t("Model deleted", "模型已删除"));
      setRevision((r) => r + 1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function applyPreset(presetId: string) {
    const preset = quickPresets.find((p) => p.id === presetId);
    if (!preset || !form) return;
    setForm({
      ...form,
      name: form.name || (locale === "zh" ? preset.label.zh : preset.label.en),
      tier: preset.tier,
      protocol: preset.protocol,
      provider_name: preset.provider_name,
      model_name: preset.model_name,
      api_base_url: preset.api_base_url,
      api_key_env: preset.api_key_env,
      default_size: preset.default_size,
    });
  }

  return (
    <>
      <Breadcrumb items={[{ label: t("Media models", "媒体模型") }]} />
      <div className="resource-header">
        <div className="resource-name">
          <p className="page-title">{t("Media models", "媒体模型")}</p>
        </div>
        {modality === "image" && (
          <div className="resource-actions">
            <IconButton
              icon={RefreshCw}
              label={t("Refresh models", "刷新模型")}
              disabled={loading || busy}
              onClick={() => setRevision((r) => r + 1)}
            />
            <Button
              disabled={busy}
              onClick={() => {
                setEditingSecretStatus(null);
                setForm({ ...emptyForm, is_default: models.length === 0 });
              }}
            >
              <Plus size={14} />
              {t("Add image model", "添加生图模型")}
            </Button>
          </div>
        )}
      </div>

      <div
        className="resource-tabs"
        role="group"
        aria-label={t("Modality", "媒体类型")}
      >
        <AnimatedSelection active={modality}>
          {(
            [
              ["image", t("Image", "生图")],
              ["video", t("Video", "视频")],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              data-selection-id={id}
              aria-pressed={modality === id}
              className={modality === id ? "active" : ""}
              onClick={() => setModality(id)}
            >
              {label}
            </button>
          ))}
        </AnimatedSelection>
      </div>

      {error && (
        <div className="media-alert" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setError("")} aria-label={t("Dismiss", "关闭")}>
            <X size={14} />
          </button>
        </div>
      )}

      {modality === "video" ? (
        <section className="surface media-empty-panel">
          <Sliders size={22} />
          <p>{t("Video model routing is reserved for the next release.", "视频模型路由已预留结构，将在下一阶段接入。")}</p>
          <span className="muted">
            {t(
              "Text reasoning stays inside your coding/marketing agent; Crispy focuses on image & video generation.",
              "文本推理直接由各 Agent 自身完成；Crispy 专注生图与后续视频生成接入。",
            )}
          </span>
        </section>
      ) : (
        <div className="media-models-stack">
          {policy && (
            <PolishedSurface className="surface media-policy-card">
              <div className="section-toolbar">
                <div>
                  <p>{t("3-Tier image generation routing", "三级生图路由与降级策略")}</p>
                  <span className="muted">
                    {t(
                      "Harness native (Antigravity / Codex) → External gateway (CC Switch / Magpie) → Built-in OpenAI/Gemini adapter",
                      "Harness 原生生图 → 外部网关 / 管理器（CC Switch / Magpie）→ 内置 OpenAI/Gemini 接入器",
                    )}
                  </span>
                </div>
                <Button
                  variant="outline"
                  onClick={() => setShowMcpGuide((v) => !v)}
                >
                  <Terminal size={14} />
                  {t("Workbench MCP", "工作台 MCP 接入")}
                </Button>
              </div>

              <div className="media-policy-controls">
                <Field label={t("Routing mode", "路由模式")}>
                  <select
                    value={policy.routing_mode}
                    disabled={busy}
                    onChange={(e) => {
                      const nextMode = e.target.value;
                      if (nextMode === "locked_profile") {
                        const fallbackId =
                          policy.locked_profile?.id ||
                          policy.backend_selected_profile?.id ||
                          enabledModels[0]?.id;
                        if (!fallbackId) {
                          setError(
                            t(
                              "Add and enable at least one model before locking.",
                              "请先添加并启用至少一个模型再锁定。",
                            ),
                          );
                          return;
                        }
                        void savePolicy({
                          routing_mode: "locked_profile",
                          locked_profile_id: fallbackId,
                        });
                      } else {
                        void savePolicy({
                          routing_mode: "auto",
                          clear_locked_profile: true,
                        });
                      }
                    }}
                  >
                    <option value="auto">
                      {t("Auto 3-tier fallback (recommended)", "自动三级降级（推荐）")}
                    </option>
                    <option value="locked_profile" disabled={!enabledModels.length}>
                      {t("Lock to specific model / gateway", "锁定指定自定义模型 / 网关")}
                    </option>
                  </select>
                </Field>

                {policy.routing_mode === "locked_profile" && (
                  <Field label={t("Locked model", "锁定模型")}>
                    <select
                      value={policy.locked_profile?.id || ""}
                      disabled={busy}
                      onChange={(e) =>
                        void savePolicy({
                          routing_mode: "locked_profile",
                          locked_profile_id: e.target.value,
                        })
                      }
                    >
                      {enabledModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.model_name})
                        </option>
                      ))}
                    </select>
                  </Field>
                )}

                {policy.routing_mode === "auto" && (
                  <div className="field">
                    <label>{t("Fallback preferences", "降级偏好")}</label>
                    <div className="media-policy-toggles">
                      <label>
                        <input
                          type="checkbox"
                          checked={policy.prefer_harness_native}
                          disabled={busy}
                          onChange={(e) =>
                            void savePolicy({
                              prefer_harness_native: e.target.checked,
                            })
                          }
                        />
                        {t(
                          "Tier 1: Prefer Harness native image generation when collaborating via MCP",
                          "优先层：MCP 协作时优先使用 Harness 原生生图",
                        )}
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          checked={policy.prefer_external_gateway}
                          disabled={busy}
                          onChange={(e) =>
                            void savePolicy({
                              prefer_external_gateway: e.target.checked,
                            })
                          }
                        />
                        {t(
                          "Tier 2: Prefer external gateway (CC Switch / proxy) before built-in fallback",
                          "中间层：内置兜底前优先使用外部网关 / 管理器",
                        )}
                      </label>
                    </div>
                  </div>
                )}
              </div>

              <div className="media-tiers-row">
                <div className={`media-tier-pill ${policy.tiers.harness_native.enabled ? "active" : "muted"}`}>
                  <strong>{t("Tier 1 · Harness native", "优先层 · Harness 原生")}</strong>
                  <span>
                    {policy.tiers.harness_native.enabled
                      ? t("Ready via Workbench MCP", "通过工作台 MCP 协作接入")
                      : t("Bypassed (locked model)", "已绕过（当前锁定了模型）")}
                  </span>
                </div>
                <div className={`media-tier-pill ${policy.tiers.external_gateway.ready ? "active" : ""}`}>
                  <strong>{t("Tier 2 · External gateway", "中间层 · 外部网关")}</strong>
                  <span>
                    {policy.tiers.external_gateway.ready
                      ? policy.tiers.external_gateway.profile_name
                      : policy.tiers.external_gateway.configured
                        ? t("Key missing", "缺少密钥")
                        : t("Not configured", "未配置")}
                  </span>
                </div>
                <div className={`media-tier-pill ${policy.tiers.builtin.ready ? "active" : ""}`}>
                  <strong>{t("Tier 3 · Built-in adapter", "兜底层 · 内置通用接入")}</strong>
                  <span>
                    {policy.tiers.builtin.ready
                      ? policy.tiers.builtin.profile_name
                      : policy.tiers.builtin.configured
                        ? t("Key missing", "缺少密钥")
                        : t("Not configured", "未配置")}
                  </span>
                </div>
              </div>

              {showMcpGuide && (
                <div className="media-mcp-guide">
                  <div className="media-mcp-guide-head">
                    <span>
                      {t(
                        "Configure once in Antigravity / Codex / Claude Code so agents can inspect this policy, pin generated images to boards, and claim redraws:",
                        "在 Antigravity / Codex / Claude Code 中配置一次，即可跨任务读取策略、直接把生成的图贴到白板，并认领重绘请求：",
                      )}
                    </span>
                    <Button
                      variant="outline"
                      onClick={() =>
                        void navigator.clipboard.writeText(mcpSnippet).then(
                          () => notify(t("MCP config copied", "已复制 MCP 配置")),
                          () => notify(t("Copy failed", "复制失败")),
                        )
                      }
                    >
                      <Copy size={13} />
                      {t("Copy JSON", "复制配置")}
                    </Button>
                  </div>
                  <pre>{mcpSnippet}</pre>
                </div>
              )}
            </PolishedSurface>
          )}

          {form && (
            <form className="surface media-model-form" onSubmit={submitForm}>
              <div className="section-toolbar">
                <p>
                  {form.id
                    ? t("Edit image model", "编辑生图模型")
                    : t("New image model", "添加生图模型")}
                </p>
                <IconButton
                  icon={X}
                  label={t("Close form", "关闭表单")}
                  onClick={() => {
                    setForm(null);
                    setEditingSecretStatus(null);
                  }}
                />
              </div>

              {!form.id && (
                <div className="media-presets-row">
                  <span className="muted">{t("Quick fill:", "快速模板：")}</span>
                  {quickPresets.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="media-preset-chip"
                      onClick={() => applyPreset(preset.id)}
                    >
                      <Sparkles size={12} />
                      {locale === "zh" ? preset.label.zh : preset.label.en}
                    </button>
                  ))}
                </div>
              )}

              <div className="media-form-grid">
                <Field label={t("Display name", "名称")}>
                  <input
                    required
                    value={form.name}
                    placeholder={t("e.g. CC Switch GPT-Image", "例如 CC Switch 生图")}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </Field>
                <Field label={t("Routing tier", "所属层级")}>
                  <select
                    value={form.tier}
                    onChange={(e) =>
                      setForm({ ...form, tier: e.target.value as MediaTier })
                    }
                  >
                    <option value="builtin">
                      {t("Built-in adapter (Tier 3)", "内置通用接入器（兜底层）")}
                    </option>
                    <option value="external_gateway">
                      {t("External gateway / manager (Tier 2)", "外部网关 / 管理器（中间层）")}
                    </option>
                  </select>
                </Field>
                <Field label={t("Protocol", "接口协议")}>
                  <select
                    value={form.protocol}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        protocol: e.target.value as MediaProtocol,
                      })
                    }
                  >
                    {(Object.keys(protocolLabels) as MediaProtocol[]).map((proto) => (
                      <option key={proto} value={proto}>
                        {locale === "zh"
                          ? protocolLabels[proto].zh
                          : protocolLabels[proto].en}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t("Model ID", "模型 ID")}>
                  <input
                    required
                    value={form.model_name}
                    placeholder="gpt-image-1 / gemini-2.5-flash-image"
                    onChange={(e) =>
                      setForm({ ...form, model_name: e.target.value })
                    }
                  />
                </Field>
                <Field label={t("API Base URL", "接口地址 (Base URL)")}>
                  <input
                    value={form.api_base_url}
                    placeholder={
                      form.protocol === "gemini_native"
                        ? "https://generativelanguage.googleapis.com/v1beta"
                        : "https://api.openai.com/v1"
                    }
                    onChange={(e) =>
                      setForm({ ...form, api_base_url: e.target.value })
                    }
                  />
                </Field>
                <Field label={t("Provider label", "服务商标识")}>
                  <input
                    value={form.provider_name}
                    placeholder="openai / google / cc-switch"
                    onChange={(e) =>
                      setForm({ ...form, provider_name: e.target.value })
                    }
                  />
                </Field>
                <Field label={t("API Key (stored locally, gitignored)", "API Key（仅存本地受控文件，不进 Git）")}>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={form.api_key}
                    placeholder={
                      editingSecretStatus?.source === "local_secret" &&
                      editingSecretStatus.masked &&
                      !form.clear_api_key
                        ? t(
                            `Saved (${editingSecretStatus.masked}) — enter to replace`,
                            `已保存 (${editingSecretStatus.masked}) — 输入新值可覆盖`,
                          )
                        : t("Paste API key or leave blank to use env var", "填写 API Key，或留空改用下方环境变量")
                    }
                    onChange={(e) =>
                      setForm({
                        ...form,
                        api_key: e.target.value,
                        clear_api_key: false,
                      })
                    }
                  />
                </Field>
                <Field label={t("Or env var (CRISPY_API_KEY_*)", "或引用环境变量（CRISPY_API_KEY_*）")}>
                  <input
                    value={form.api_key_env}
                    placeholder="CRISPY_API_KEY_OPENAI"
                    onChange={(e) =>
                      setForm({ ...form, api_key_env: e.target.value })
                    }
                  />
                </Field>
                <Field label={t("Default aspect / size", "默认尺寸 / 比例")}>
                  <input
                    value={form.default_size}
                    placeholder="1:1 / 3:4 / 1024x1024"
                    onChange={(e) =>
                      setForm({ ...form, default_size: e.target.value })
                    }
                  />
                </Field>
              </div>

              <div className="media-form-checks">
                <label>
                  <input
                    type="checkbox"
                    checked={form.supports_reference_images}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        supports_reference_images: e.target.checked,
                      })
                    }
                  />
                  {t("Supports reference images / redraw input", "支持参考图 / 垫图重绘")}
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={form.is_default}
                    onChange={(e) =>
                      setForm({ ...form, is_default: e.target.checked })
                    }
                  />
                  {t("Set as global default image model", "设为全局默认生图模型")}
                </label>
                {form.id && editingSecretStatus?.source === "local_secret" && (
                  <label>
                    <input
                      type="checkbox"
                      checked={form.clear_api_key}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          clear_api_key: e.target.checked,
                          api_key: "",
                        })
                      }
                    />
                    {t("Clear saved local API key", "清除已保存的本地密钥")}
                  </label>
                )}
              </div>

              <div className="media-form-actions">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setForm(null);
                    setEditingSecretStatus(null);
                  }}
                >
                  {t("Cancel", "取消")}
                </Button>
                <Button type="submit" disabled={busy}>
                  {busy ? (
                    <LoaderCircle size={14} className="spin" />
                  ) : (
                    <Check size={14} />
                  )}
                  {form.id ? t("Save changes", "保存修改") : t("Create model", "创建模型")}
                </Button>
              </div>
            </form>
          )}

          <section className="surface channel-surface">
            <div className="section-toolbar">
              <p>
                {t("Configured image models", "已配置生图模型")}{" "}
                <span className="muted">{models.length}</span>
              </p>
            </div>
            {loading ? (
              <div className="media-empty-panel">
                <LoaderCircle size={20} className="spin" />
                <span>{t("Loading models", "正在加载模型")}</span>
              </div>
            ) : !models.length ? (
              <div className="media-empty-panel">
                <Sparkles size={22} />
                <p>{t("No custom image models yet", "尚未配置自定义生图模型")}</p>
                <span className="muted">
                  {t(
                    "Add an OpenAI, Gemini, or CC Switch profile as Tier 2/3 fallback, or collaborate directly from Antigravity/Codex via Workbench MCP.",
                    "可添加 OpenAI、Gemini 或 CC Switch 模型作为兜底/网关，也可以直接通过工作台 MCP 由外部 Harness 生图上板。",
                  )}
                </span>
              </div>
            ) : (
              <div className="table-scroll">
                <table className="accounts-table media-models-table">
                  <thead>
                    <tr>
                      <th>{t("Model", "模型")}</th>
                      <th>{t("Tier & protocol", "层级与协议")}</th>
                      <th>{t("Credentials", "凭证状态")}</th>
                      <th>
                        <span className="sr-only">{t("Actions", "操作")}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {models.map((m) => {
                      const testState = testResults[m.id];
                      return (
                        <tr
                          key={m.id}
                          className={!m.enabled ? "is-disabled" : ""}
                        >
                          <td>
                            <div className="media-model-cell">
                              <div className="media-model-title-row">
                                <strong>{m.name}</strong>
                                {m.is_default && (
                                  <span className="media-badge primary">
                                    <Star size={11} fill="currentColor" />
                                    {t("Default", "默认")}
                                  </span>
                                )}
                              </div>
                              <div className="media-model-subline">
                                <code>{m.model_name}</code>
                                <span>
                                  {m.api_base_url ||
                                    t("Default endpoint", "默认端点")}
                                </span>
                              </div>
                              {testState && (
                                <div
                                  className={`media-test-result ${
                                    testState === "testing"
                                      ? "testing"
                                      : testState.ok
                                        ? "ok"
                                        : "fail"
                                  }`}
                                >
                                  {testState === "testing" ? (
                                    <>
                                      <LoaderCircle
                                        size={12}
                                        className="spin"
                                      />
                                      <span>
                                        {t(
                                          "Testing connection…",
                                          "正在测试连通性…",
                                        )}
                                      </span>
                                    </>
                                  ) : (
                                    <span>
                                      {testState.ok ? "✓ " : "✕ "}
                                      {testState.detail} ({testState.latency_ms}{" "}
                                      ms)
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </td>
                          <td>
                            <div className="media-tier-cell">
                              <span className="media-badge">
                                {m.tier === "external_gateway"
                                  ? t("Tier 2 · Gateway", "中间层 · 网关")
                                  : t("Tier 3 · Built-in", "兜底层 · 内置")}
                              </span>
                              <span className="muted">
                                {locale === "zh"
                                  ? protocolLabels[m.protocol]?.zh || m.protocol
                                  : protocolLabels[m.protocol]?.en || m.protocol}
                              </span>
                            </div>
                          </td>
                          <td>
                            <span
                              className={`credential-state ${
                                m.secret_status.configured ? "ready" : "missing"
                              }`}
                            >
                              <span />
                              <KeyRound size={11} />
                              {m.secret_status.configured
                                ? m.secret_status.source === "local_secret"
                                  ? t(
                                      `Local key (${m.secret_status.masked})`,
                                      `本地密钥 (${m.secret_status.masked})`,
                                    )
                                  : `${m.api_key_env} (${m.secret_status.masked})`
                                : m.api_key_env
                                  ? t(
                                      `Missing env ${m.api_key_env}`,
                                      `缺少环境变量 ${m.api_key_env}`,
                                    )
                                  : t("No key configured", "未配置密钥")}
                            </span>
                          </td>
                          <td>
                            <div className="row-actions media-row-actions">
                              <IconButton
                                icon={PlugZap}
                                label={t("Test connection", "测试连通性")}
                                disabled={busy || testState === "testing"}
                                onClick={() => void handleTest(m)}
                              />
                              {m.is_default ? (
                                <Tooltip.Root>
                                  <Tooltip.Trigger asChild>
                                    <Button
                                      size="icon"
                                      variant="ghost"
                                      className="media-default-star"
                                      disabled
                                      aria-label={t(
                                        "Current default model",
                                        "当前默认模型",
                                      )}
                                    >
                                      <Star size={16} fill="currentColor" />
                                    </Button>
                                  </Tooltip.Trigger>
                                  <Tooltip.Portal>
                                    <Tooltip.Content
                                      className="tooltip"
                                      sideOffset={6}
                                    >
                                      {t("Current default model", "当前默认模型")}
                                      <Tooltip.Arrow />
                                    </Tooltip.Content>
                                  </Tooltip.Portal>
                                </Tooltip.Root>
                              ) : (
                                <IconButton
                                  icon={Star}
                                  label={t("Set as default", "设为默认")}
                                  disabled={busy}
                                  onClick={() => void handleSetDefault(m)}
                                />
                              )}
                              <IconButton
                                icon={Power}
                                label={
                                  m.enabled
                                    ? t("Disable model", "停用模型")
                                    : t("Enable model", "启用模型")
                                }
                                disabled={busy}
                                onClick={() => void handleToggleEnabled(m)}
                              />
                              <IconButton
                                icon={Pencil}
                                label={t("Edit model", "编辑模型")}
                                disabled={busy}
                                onClick={() => {
                                  setEditingSecretStatus(m.secret_status);
                                  setForm(profileToForm(m));
                                }}
                              />
                              <IconButton
                                icon={Trash2}
                                label={t("Delete model", "删除模型")}
                                disabled={busy}
                                onClick={() => void handleDelete(m)}
                              />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </>
  );
}
