import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowUpRight,
  Check,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Star,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "./components/ui/button";
import { Breadcrumb, Field, IconButton } from "./components/console-controls";
import { AnimatedSelection, PolishedSurface } from "./components/polish";
import { useI18n } from "./i18n";
import {
  createAigcEngine,
  deleteAigcEngine,
  demoAigcPreferences,
  demoTrustScorecard,
  fetchAigcPreferences,
  fetchModelTrustScorecard,
  starterEnginePresets,
  updateAigcEngine,
  updateModalityPreference,
  type AigcEnginePreference,
  type AigcPreferencesOverview,
  type ModelTrustRow,
} from "./media-models";

type ToolFormState = {
  id: string | null;
  name: string;
  modality: string;
  customModality: string;
  channel: string;
  engine_hint: string;
  model_label: string;
  web_url: string;
  notes: string;
  is_default: boolean;
};

const emptyToolForm: ToolFormState = {
  id: null,
  name: "",
  modality: "image",
  customModality: "",
  channel: "web_manual",
  engine_hint: "",
  model_label: "",
  web_url: "",
  notes: "",
  is_default: false,
};

const MODALITY_TABS = ["all", "image", "video", "audio", "3d"] as const;

function engineToForm(engine: AigcEnginePreference): ToolFormState {
  const known = ["image", "video", "audio", "3d"].includes(engine.modality);
  return {
    id: engine.id,
    name: engine.name,
    modality: known ? engine.modality : "custom",
    customModality: known ? "" : engine.modality,
    channel: engine.channel || "web_manual",
    engine_hint: engine.engine_hint || "",
    model_label: engine.model_label || "",
    web_url: engine.web_url || "",
    notes: engine.notes || "",
    is_default: engine.is_default,
  };
}

export default function MediaModelsPage({
  demo,
  workspaceProjectId,
  notify,
}: {
  demo: boolean;
  workspaceProjectId?: string;
  notify: (text: string) => void;
}) {
  const { t, locale } = useI18n();
  const [modalityFilter, setModalityFilter] = useState<string>("all");
  const [overview, setOverview] = useState<AigcPreferencesOverview>(() =>
    demo
      ? demoAigcPreferences
      : {
          workspace_project_id: workspaceProjectId || null,
          modality_defaults: [],
          engines: [],
          observed_models: [],
          fallback_ladder: [],
        },
  );
  const [scorecard, setScorecard] = useState<ModelTrustRow[]>(() =>
    demo ? demoTrustScorecard : [],
  );
  const [loading, setLoading] = useState(!demo);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [form, setForm] = useState<ToolFormState | null>(null);
  const [customChoice, setCustomChoice] = useState<Record<string, string>>({});

  useEffect(() => {
    if (demo) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    Promise.all([
      fetchAigcPreferences(workspaceProjectId),
      fetchModelTrustScorecard(workspaceProjectId).catch(() => ({ rows: [] })),
    ])
      .then(([prefData, trustData]) => {
        if (cancelled) return;
        setOverview(prefData);
        setScorecard(trustData.rows || []);
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [demo, workspaceProjectId, revision]);

  function modalityLabel(mod: string): string {
    switch (mod) {
      case "all":
        return t("All", "全部");
      case "image":
        return t("Image", "图片");
      case "video":
        return t("Video", "视频");
      case "audio":
        return t("Audio", "音频");
      case "3d":
        return "3D";
      default:
        return mod.toUpperCase();
    }
  }

  function channelLabel(channel: string): string {
    switch (channel) {
      case "agent_native":
        return t("Agent Native", "Agent 原生");
      case "external_mcp":
        return t("External MCP / CLI", "外部 MCP / CLI");
      case "local_workflow":
        return t("Local Workflow", "本地工作流");
      case "web_manual":
        return t("Web App (Manual)", "网页工具（手动搬运）");
      default:
        return channel;
    }
  }

  const visibleEngines = overview.engines.filter(
    (e) => modalityFilter === "all" || e.modality === modalityFilter,
  );
  const visibleDefaults = overview.modality_defaults.filter(
    (d) => modalityFilter === "all" || d.modality === modalityFilter,
  );
  const visibleTrust = scorecard.filter(
    (row) => modalityFilter === "all" || row.modality === modalityFilter,
  );

  async function handleSaveTool(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form) return;
    const resolvedModality =
      form.modality === "custom"
        ? form.customModality.trim().toLowerCase() || "other"
        : form.modality;
    if (!form.name.trim()) {
      setError(t("Tool name is required", "请填写工具或模型名称"));
      return;
    }
    if (demo) {
      setForm(null);
      notify(t("Demo tool saved", "演示工具已保存"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const payload = {
        workspace_project_id: workspaceProjectId || null,
        name: form.name.trim(),
        modality: resolvedModality,
        channel: form.channel,
        engine_hint: form.engine_hint.trim(),
        model_label: form.model_label.trim() || form.name.trim(),
        web_url: form.web_url.trim(),
        notes: form.notes.trim(),
        is_default: form.is_default,
      };
      if (form.id) {
        await updateAigcEngine(form.id, payload);
        notify(t("Tool updated", "已更新工具偏好"));
      } else {
        await createAigcEngine(payload);
        notify(t("Tool added", "已添加工具偏好"));
      }
      setForm(null);
      setRevision((r) => r + 1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteTool(engine: AigcEnginePreference) {
    if (demo) {
      setOverview((prev) => ({
        ...prev,
        engines: prev.engines.filter((item) => item.id !== engine.id),
      }));
      return;
    }
    setBusy(true);
    try {
      await deleteAigcEngine(engine.id);
      notify(t("Tool removed", "已移除工具"));
      setRevision((r) => r + 1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSetDefault(engine: AigcEnginePreference) {
    if (demo) return;
    setBusy(true);
    try {
      await updateAigcEngine(engine.id, { is_default: true, enabled: true });
      await updateModalityPreference(engine.modality, {
        workspace_project_id: workspaceProjectId || null,
        mode: "preferred",
        preferred_engine: engine.engine_hint || engine.name,
        preferred_model: engine.model_label || engine.name,
      });
      notify(
        t(
          `Default ${engine.modality} tool set to ${engine.name}`,
          `已将 ${modalityLabel(engine.modality)} 默认首选设为 ${engine.name}`,
        ),
      );
      setRevision((r) => r + 1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleChangeModalityDefault(
    modality: string,
    value: string,
  ) {
    if (demo) return;
    setBusy(true);
    setError("");
    try {
      if (value === "__auto__") {
        await updateModalityPreference(modality, {
          workspace_project_id: workspaceProjectId || null,
          mode: "auto",
        });
        notify(
          t(
            `${modalityLabel(modality)} set to Auto`,
            `${modalityLabel(modality)} 已切换为自动选择`,
          ),
        );
      } else if (value.startsWith("engine:")) {
        const engId = value.slice(7);
        const eng = overview.engines.find((item) => item.id === engId);
        if (eng) {
          await updateModalityPreference(modality, {
            workspace_project_id: workspaceProjectId || null,
            mode: "preferred",
            preferred_engine: eng.engine_hint || eng.name,
            preferred_model: eng.model_label || eng.name,
          });
          notify(
            t(
              `${modalityLabel(modality)} prefers ${eng.name}`,
              `${modalityLabel(modality)} 首选 ${eng.name}`,
            ),
          );
        }
      } else if (value.startsWith("observed:")) {
        const modelLabel = value.slice(9);
        const obs = overview.observed_models.find(
          (item) => item.model_label === modelLabel && item.modality === modality,
        );
        await updateModalityPreference(modality, {
          workspace_project_id: workspaceProjectId || null,
          mode: "preferred",
          preferred_engine: obs?.engine_label || "",
          preferred_model: modelLabel,
        });
        notify(
          t(
            `${modalityLabel(modality)} prefers ${modelLabel}`,
            `${modalityLabel(modality)} 首选 ${modelLabel}`,
          ),
        );
      }
      setRevision((r) => r + 1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveCustomModalityModel(modality: string) {
    const label = (customChoice[modality] || "").trim();
    if (!label || demo) return;
    setBusy(true);
    try {
      await updateModalityPreference(modality, {
        workspace_project_id: workspaceProjectId || null,
        mode: "preferred",
        preferred_engine: "",
        preferred_model: label,
      });
      setCustomChoice((prev) => ({ ...prev, [modality]: "" }));
      notify(t(`Saved preferred model: ${label}`, `已保存首选模型：${label}`));
      setRevision((r) => r + 1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function applyPreset(presetId: string) {
    const preset = starterEnginePresets.find((p) => p.id === presetId);
    if (!preset) return;
    setForm({
      id: null,
      name: preset.name,
      modality: preset.modality,
      customModality: "",
      channel: preset.channel,
      engine_hint: preset.engine_hint,
      model_label: preset.model_label,
      web_url: preset.web_url,
      notes: locale === "zh" ? preset.notes.zh : preset.notes.en,
      is_default: false,
    });
  }

  return (
    <>
      <Breadcrumb items={[{ label: t("Models & Trust", "模型偏好与信任") }]} />
      <div className="resource-header">
        <div className="resource-name">
          <p className="page-title">{t("Models & Trust", "模型偏好与信任")}</p>
          <span className="muted">
            {t(
              "Choose your favorite tools without API keys or protocol setup — Crispy delegates execution to your agent or gives you a 1-click handoff packet.",
              "无需填 API Key 或协议参数，直接选择你信任的生成工具——由已连接的 Agent 执行，或一键复制交接指令包给网页端生成。",
            )}
          </span>
        </div>
        <div className="resource-actions">
          <IconButton
            icon={RefreshCw}
            label={t("Refresh", "刷新")}
            disabled={loading || busy}
            onClick={() => setRevision((r) => r + 1)}
          />
          <Button
            disabled={busy}
            onClick={() =>
              setForm({
                ...emptyToolForm,
                modality: modalityFilter === "all" ? "image" : modalityFilter,
              })
            }
          >
            <Plus size={14} />
            {t("Add tool", "添加常用工具")}
          </Button>
        </div>
      </div>

      <div
        className="resource-tabs"
        role="group"
        aria-label={t("Modality filter", "输出类型筛选")}
      >
        <AnimatedSelection active={modalityFilter}>
          {MODALITY_TABS.map((mod) => (
            <button
              key={mod}
              type="button"
              data-selection-id={mod}
              aria-pressed={modalityFilter === mod}
              className={modalityFilter === mod ? "active" : ""}
              onClick={() => setModalityFilter(mod)}
            >
              {modalityLabel(mod)}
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

      <div className="media-models-stack">
        {/* Card 1: 3-Step Execution-Agnostic Fallback + Per-Modality Defaults */}
        <PolishedSurface className="surface media-policy-card">
          <div className="section-toolbar">
            <div>
              <p>{t("How Crispy picks & runs a model", "Crispy 如何选择并完成生成")}</p>
              <span className="muted">
                {t(
                  "No matter how fast new AIGC models launch, Crispy keeps one timeless 3-step loop.",
                  "无论新模型迭代多快，Crispy 始终通过这三步完成交接与交付。",
                )}
              </span>
            </div>
          </div>

          <div className="aigc-ladder-grid">
            <div className="aigc-ladder-step">
              <span className="aigc-step-badge">1</span>
              <div>
                <strong>{t("Your Explicit Choice", "1. 你的明确指定")}</strong>
                <p className="muted">
                  {t(
                    "Pick a preferred tool per type or per request; your agent uses it if available.",
                    "为某类媒体或单次请求指定工具，Agent 会优先按你的选择执行。",
                  )}
                </p>
              </div>
            </div>
            <div className="aigc-ladder-step">
              <span className="aigc-step-badge">2</span>
              <div>
                <strong>{t("Auto (Agent + Playbook)", "2. Auto（Agent + 经验手册）")}</strong>
                <p className="muted">
                  {t(
                    "On Auto, the agent picks the best external tool using Markdown playbooks and this shop's trust scorecard.",
                    "设为 Auto 时，Agent 结合经验手册和本店实测信任榜自动挑模型。",
                  )}
                </p>
              </div>
            </div>
            <div className="aigc-ladder-step">
              <span className="aigc-step-badge">3</span>
              <div>
                <strong>{t("Handoff Packet & Drop Result", "3. 交接包 + 拖回成品")}</strong>
                <p className="muted">
                  {t(
                    "Using Midjourney, Jimeng, Kling, or Suno in a browser? Copy the Handoff Packet and drag the result back onto the task.",
                    "用网页版工具？一键复制交接指令包去生成，再把成品直接拖回任务。",
                  )}
                </p>
              </div>
            </div>
          </div>

          <div className="aigc-modality-defaults">
            {visibleDefaults.map((pref) => {
              const modEngines = overview.engines.filter(
                (e) => e.enabled && e.modality === pref.modality,
              );
              const modObserved = overview.observed_models.filter(
                (o) => o.modality === pref.modality,
              );
              const matchedEngine = modEngines.find(
                (e) =>
                  (e.model_label && e.model_label === pref.preferred_model) ||
                  e.name === pref.preferred_model,
              );
              const selectValue =
                pref.mode === "auto"
                  ? "__auto__"
                  : matchedEngine
                    ? `engine:${matchedEngine.id}`
                    : modObserved.some((o) => o.model_label === pref.preferred_model)
                      ? `observed:${pref.preferred_model}`
                      : "__custom__";

              return (
                <div key={pref.modality} className="aigc-modality-row">
                  <div className="aigc-modality-title">
                    <Sparkles size={14} />
                    <strong>{modalityLabel(pref.modality)}</strong>
                    <span className="media-badge">
                      {pref.mode === "auto"
                        ? t("Auto", "自动")
                        : pref.preferred_model || pref.preferred_engine}
                    </span>
                  </div>
                  <div className="aigc-modality-controls">
                    <select
                      aria-label={t(
                        `Default tool for ${pref.modality}`,
                        `${modalityLabel(pref.modality)} 默认工具`,
                      )}
                      value={selectValue}
                      disabled={busy}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val !== "__custom__") {
                          void handleChangeModalityDefault(pref.modality, val);
                        }
                      }}
                    >
                      <option value="__auto__">
                        {t("Auto (Agent decides)", "Auto（由 Agent 自动选择）")}
                      </option>
                      {modEngines.map((eng) => (
                        <option key={eng.id} value={`engine:${eng.id}`}>
                          {eng.name}
                          {eng.model_label && eng.model_label !== eng.name
                            ? ` (${eng.model_label})`
                            : ""}
                        </option>
                      ))}
                      {modObserved
                        .filter(
                          (o) =>
                            !modEngines.some(
                              (e) =>
                                e.model_label === o.model_label || e.name === o.model_label,
                            ),
                        )
                        .map((obs) => (
                          <option
                            key={`${obs.modality}-${obs.model_label}`}
                            value={`observed:${obs.model_label}`}
                          >
                            {obs.model_label} ({t("Observed", "历史用过")})
                          </option>
                        ))}
                      {selectValue === "__custom__" && (
                        <option value="__custom__">{pref.preferred_model}</option>
                      )}
                    </select>
                    <input
                      type="text"
                      value={customChoice[pref.modality] ?? ""}
                      placeholder={t(
                        "Or type any new model name…",
                        "或直接输入任意新模型名…",
                      )}
                      onChange={(e) =>
                        setCustomChoice((prev) => ({
                          ...prev,
                          [pref.modality]: e.target.value,
                        }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleSaveCustomModalityModel(pref.modality);
                        }
                      }}
                    />
                    {(customChoice[pref.modality] || "").trim() && (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void handleSaveCustomModalityModel(pref.modality)}
                      >
                        <Check size={13} />
                        {t("Use", "设为首选")}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </PolishedSurface>

        {/* Card 2: Pinned Tools & Web Apps */}
        <section className="surface aigc-tools-card">
          <div className="section-toolbar">
            <div>
              <p>{t("Your Preferred Tools & Web Apps", "常用生成工具与网页端")}</p>
              <span className="muted">
                {t(
                  "Save any agent tool, local ComfyUI workflow, or web app you use. Zero API keys required.",
                  "保存你常用的 Agent 工具、本地 ComfyUI 或网页版工具。完全不需要填密钥。",
                )}
              </span>
            </div>
            <div className="aigc-preset-row">
              {starterEnginePresets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="aigc-preset-chip"
                  onClick={() => applyPreset(preset.id)}
                >
                  <Plus size={11} />
                  {locale === "zh" ? preset.label.zh : preset.label.en}
                </button>
              ))}
            </div>
          </div>

          {form && (
            <form className="aigc-tool-form" onSubmit={handleSaveTool}>
              <div className="aigc-tool-form-head">
                <strong>
                  {form.id
                    ? t("Edit tool preference", "编辑工具偏好")
                    : t("Add preferred tool or web app", "添加常用工具 / 网页端")}
                </strong>
                <IconButton
                  icon={X}
                  label={t("Close form", "关闭表单")}
                  onClick={() => setForm(null)}
                />
              </div>
              <div className="aigc-tool-form-grid">
                <Field label={t("Display Name", "工具名称")}>
                  <input
                    required
                    value={form.name}
                    placeholder={t("e.g. Midjourney Web / Seedance 2", "例如：即梦 Seedance 2 / Midjourney")}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </Field>
                <Field label={t("Output Type", "适用类型")}>
                  <select
                    value={form.modality}
                    onChange={(e) => setForm({ ...form, modality: e.target.value })}
                  >
                    <option value="image">{t("Image", "图片")}</option>
                    <option value="video">{t("Video", "视频")}</option>
                    <option value="audio">{t("Audio", "音频")}</option>
                    <option value="3d">3D</option>
                    <option value="custom">{t("Custom…", "自定义类型…")}</option>
                  </select>
                </Field>
                {form.modality === "custom" && (
                  <Field label={t("Custom Type", "自定义类型名")}>
                    <input
                      required
                      value={form.customModality}
                      placeholder="e.g. html, interactive, copy"
                      onChange={(e) =>
                        setForm({ ...form, customModality: e.target.value })
                      }
                    />
                  </Field>
                )}
                <Field label={t("How it runs", "运行方式")}>
                  <select
                    value={form.channel}
                    onChange={(e) => setForm({ ...form, channel: e.target.value })}
                  >
                    <option value="web_manual">{t("Web App (Copy packet & drop result)", "网页端（复制指令包 + 拖回成品）")}</option>
                    <option value="agent_native">{t("Agent Native (Antigravity / Codex)", "Agent 原生能力")}</option>
                    <option value="external_mcp">{t("External MCP / CLI", "外部 MCP / 命令行")}</option>
                    <option value="local_workflow">{t("Local Workflow (ComfyUI / Script)", "本地工作流（ComfyUI 等）")}</option>
                  </select>
                </Field>
                <Field label={t("Model Label (optional)", "模型标签（可选）")}>
                  <input
                    value={form.model_label}
                    placeholder={t("e.g. Seedance 2, Flux.2, Suno v4.5", "例如：Seedance 2、Flux.2、Suno v4.5")}
                    onChange={(e) => setForm({ ...form, model_label: e.target.value })}
                  />
                </Field>
                <Field label={t("Web Link (optional)", "网页快捷链接（可选）")}>
                  <input
                    value={form.web_url}
                    placeholder="https://..."
                    onChange={(e) => setForm({ ...form, web_url: e.target.value })}
                  />
                </Field>
                <Field label={t("Best for / Notes", "适用场景与备注")}>
                  <input
                    value={form.notes}
                    placeholder={t("e.g. Great for apparel lookbooks & natural lighting", "例如：适合服装质感、自然光主图")}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  />
                </Field>
              </div>
              <div className="aigc-tool-form-actions">
                <label className="aigc-checkbox">
                  <input
                    type="checkbox"
                    checked={form.is_default}
                    onChange={(e) => setForm({ ...form, is_default: e.target.checked })}
                  />
                  <span>{t("Mark as default for this type", "设为该类型的默认首选")}</span>
                </label>
                <div className="aigc-tool-form-buttons">
                  <Button type="button" variant="outline" onClick={() => setForm(null)}>
                    {t("Cancel", "取消")}
                  </Button>
                  <Button type="submit" disabled={busy}>
                    {busy && <LoaderCircle size={13} className="spin" />}
                    {t("Save tool", "保存工具")}
                  </Button>
                </div>
              </div>
            </form>
          )}

          {loading ? (
            <div className="media-empty-panel">
              <LoaderCircle size={20} className="spin" />
              <span>{t("Loading preferred tools…", "正在加载工具偏好…")}</span>
            </div>
          ) : visibleEngines.length === 0 ? (
            <div className="media-empty-panel">
              <Sparkles size={20} />
              <p>{t("No saved tools yet — click a starter preset above or add your own.", "还没有保存的工具——点击上方快捷预设，或手动添加一个常用工具。")}</p>
            </div>
          ) : (
            <div className="aigc-tools-grid">
              {visibleEngines.map((eng) => (
                <div key={eng.id} className="aigc-tool-card">
                  <div className="aigc-tool-card-head">
                    <div>
                      <strong>{eng.name}</strong>
                      <div className="aigc-tool-badges">
                        <span className="media-badge">{modalityLabel(eng.modality)}</span>
                        <span className="media-badge">{channelLabel(eng.channel)}</span>
                        {eng.is_default && (
                          <span className="media-badge primary">
                            <Star size={11} />
                            {t("Default", "默认")}
                          </span>
                        )}
                        {eng.source === "agent_advertised" && (
                          <span className="media-badge">{t("Agent advertised", "Agent 上报")}</span>
                        )}
                      </div>
                    </div>
                    <div className="aigc-tool-actions">
                      {eng.web_url && (
                        <a
                          className="aigc-open-link"
                          href={eng.web_url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {t("Open", "打开")}
                          <ArrowUpRight size={12} />
                        </a>
                      )}
                      {!eng.is_default && (
                        <IconButton
                          icon={Star}
                          label={t("Set as default", "设为默认")}
                          onClick={() => void handleSetDefault(eng)}
                        />
                      )}
                      <IconButton
                        icon={Pencil}
                        label={t("Edit tool", "编辑工具")}
                        onClick={() => setForm(engineToForm(eng))}
                      />
                      <IconButton
                        icon={Trash2}
                        label={t("Remove tool", "移除工具")}
                        onClick={() => void handleDeleteTool(eng)}
                      />
                    </div>
                  </div>
                  {eng.notes && <p className="muted aigc-tool-notes">{eng.notes}</p>}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Card 3: Observed Trust Scorecard */}
        <section className="surface aigc-trust-card">
          <div className="section-toolbar">
            <div>
              <p className="aigc-trust-title">
                <ShieldCheck size={16} />
                {t("Observed Trust Scorecard", "本店实测信任榜单")}
              </p>
              <span className="muted">
                {t(
                  "Built automatically from your Approve / Needs Redraw feedback — see which models actually earn trust for this shop.",
                  "根据你在成品预览中的「满意 / 需重绘」反馈自动统计，直观看出哪个模型在这家店表现最稳。",
                )}
              </span>
            </div>
          </div>

          {visibleTrust.length === 0 ? (
            <div className="media-empty-panel">
              <ThumbsUp size={18} />
              <p>
                {t(
                  "No model outcomes scored yet. Open any task output and click Approve or Needs Redraw to build this shop's scorecard.",
                  "暂无评分记录。打开任意任务成品并点击「满意」或「需重绘」，即可自动积累本店模型信任数据。",
                )}
              </p>
            </div>
          ) : (
            <div className="aigc-trust-table-wrap">
              <table className="aigc-trust-table">
                <thead>
                  <tr>
                    <th>{t("Model / Tool", "模型 / 工具")}</th>
                    <th>{t("Type", "类型")}</th>
                    <th>{t("Outputs", "成品数")}</th>
                    <th>{t("Approved", "满意")}</th>
                    <th>{t("Needs Redraw", "重绘反馈")}</th>
                    <th>{t("Trust Rate", "信任率")}</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleTrust.map((row) => (
                    <tr key={`${row.modality}-${row.model_label}-${row.engine_label}`}>
                      <td>
                        <strong>{row.model_label || row.engine_label}</strong>
                        {row.engine_label && row.engine_label !== row.model_label && (
                          <div className="muted">{row.engine_label}</div>
                        )}
                      </td>
                      <td>
                        <span className="media-badge">{modalityLabel(row.modality)}</span>
                      </td>
                      <td>{row.total_outputs}</td>
                      <td>
                        <span className="aigc-vote-count ok">
                          <ThumbsUp size={12} />
                          {row.approved_count}
                        </span>
                      </td>
                      <td>
                        <span className="aigc-vote-count warn">
                          <ThumbsDown size={12} />
                          {row.needs_redraw_count + row.redraw_requests_count}
                        </span>
                      </td>
                      <td>
                        {row.approval_rate !== null ? (
                          <div className="aigc-rate-cell">
                            <div className="aigc-rate-bar">
                              <span style={{ width: `${row.approval_rate}%` }} />
                            </div>
                            <span>{row.approval_rate}%</span>
                          </div>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
