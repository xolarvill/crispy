import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowUpRight,
  Check,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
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
  const [customEditing, setCustomEditing] = useState<Record<string, boolean>>({});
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
        return t("Agent", "Agent");
      case "external_mcp":
        return "MCP / CLI";
      case "local_workflow":
        return t("Local", "本地");
      case "web_manual":
        return t("Web", "网页");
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
  const visibleRatings = scorecard.filter(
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
      setError(t("Tool name is required", "请填写名称"));
      return;
    }
    if (demo) {
      setForm(null);
      notify(t("Saved", "已保存"));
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
        notify(t("Updated", "已更新"));
      } else {
        await createAigcEngine(payload);
        notify(t("Added", "已添加"));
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
      notify(t("Removed", "已移除"));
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
      notify(t(`Default: ${engine.name}`, `默认：${engine.name}`));
      setRevision((r) => r + 1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleChangeModalityDefault(modality: string, value: string) {
    if (value === "__enter_custom__") {
      setCustomEditing((prev) => ({ ...prev, [modality]: true }));
      return;
    }
    setCustomEditing((prev) => ({ ...prev, [modality]: false }));
    if (demo) return;
    setBusy(true);
    setError("");
    try {
      if (value === "__auto__") {
        await updateModalityPreference(modality, {
          workspace_project_id: workspaceProjectId || null,
          mode: "auto",
        });
        notify(t(`${modalityLabel(modality)}: Auto`, `${modalityLabel(modality)}：Auto`));
      } else if (value.startsWith("engine:")) {
        const eng = overview.engines.find((item) => item.id === value.slice(7));
        if (eng) {
          await updateModalityPreference(modality, {
            workspace_project_id: workspaceProjectId || null,
            mode: "preferred",
            preferred_engine: eng.engine_hint || eng.name,
            preferred_model: eng.model_label || eng.name,
          });
          notify(t(`${modalityLabel(modality)}: ${eng.name}`, `${modalityLabel(modality)}：${eng.name}`));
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
        notify(t(`${modalityLabel(modality)}: ${modelLabel}`, `${modalityLabel(modality)}：${modelLabel}`));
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
      setCustomEditing((prev) => ({ ...prev, [modality]: false }));
      notify(t(`Saved: ${label}`, `已保存：${label}`));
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
      <Breadcrumb
        items={[{ label: t("Models", "模型") }]}
        actions={
          <>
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
              {t("Add tool", "添加工具")}
            </Button>
          </>
        }
      />

      <div
        className="resource-tabs"
        role="group"
        aria-label={t("Type filter", "类型筛选")}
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
        {/* Defaults by type */}
        <PolishedSurface className="surface media-policy-card">
          <div className="section-toolbar">
            <p>{t("Defaults", "默认偏好")}</p>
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
              const selectValue = customEditing[pref.modality]
                ? "__enter_custom__"
                : pref.mode === "auto"
                  ? "__auto__"
                  : matchedEngine
                    ? `engine:${matchedEngine.id}`
                    : modObserved.some((o) => o.model_label === pref.preferred_model)
                      ? `observed:${pref.preferred_model}`
                      : "__custom_saved__";

              return (
                <div key={pref.modality} className="aigc-modality-row">
                  <div className="aigc-modality-title">
                    <Sparkles size={14} />
                    <strong>{modalityLabel(pref.modality)}</strong>
                  </div>
                  <div className="aigc-modality-controls">
                    <select
                      aria-label={t(
                        `Default for ${pref.modality}`,
                        `${modalityLabel(pref.modality)} 默认`,
                      )}
                      value={selectValue}
                      disabled={busy}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val !== "__custom_saved__") {
                          void handleChangeModalityDefault(pref.modality, val);
                        }
                      }}
                    >
                      <option value="__auto__">Auto</option>
                      {modEngines.map((eng) => (
                        <option key={eng.id} value={`engine:${eng.id}`}>
                          {eng.name}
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
                            {obs.model_label}
                          </option>
                        ))}
                      {selectValue === "__custom_saved__" && pref.preferred_model && (
                        <option value="__custom_saved__">{pref.preferred_model}</option>
                      )}
                      <option value="__enter_custom__">
                        {t("Custom…", "自定义…")}
                      </option>
                    </select>
                    {customEditing[pref.modality] && (
                      <div className="aigc-inline-custom">
                        <input
                          type="text"
                          autoFocus
                          value={customChoice[pref.modality] ?? ""}
                          placeholder={t("Model name", "模型名")}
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
                            if (e.key === "Escape") {
                              setCustomEditing((prev) => ({ ...prev, [pref.modality]: false }));
                            }
                          }}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          disabled={busy || !(customChoice[pref.modality] || "").trim()}
                          onClick={() => void handleSaveCustomModalityModel(pref.modality)}
                        >
                          <Check size={13} />
                        </Button>
                        <IconButton
                          icon={X}
                          label={t("Cancel", "取消")}
                          onClick={() =>
                            setCustomEditing((prev) => ({ ...prev, [pref.modality]: false }))
                          }
                        />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </PolishedSurface>

        {/* Pinned Tools */}
        <section className="surface aigc-tools-card">
          <div className="section-toolbar">
            <p>{t("Saved tools", "常用工具")}</p>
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
                <strong>{form.id ? t("Edit tool", "编辑工具") : t("Add tool", "添加工具")}</strong>
                <IconButton
                  icon={X}
                  label={t("Close", "关闭")}
                  onClick={() => setForm(null)}
                />
              </div>
              <div className="aigc-tool-form-grid">
                <Field label={t("Name", "名称")}>
                  <input
                    required
                    value={form.name}
                    placeholder="Midjourney / Seedance 2"
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </Field>
                <Field label={t("Type", "类型")}>
                  <select
                    value={form.modality}
                    onChange={(e) => setForm({ ...form, modality: e.target.value })}
                  >
                    <option value="image">{t("Image", "图片")}</option>
                    <option value="video">{t("Video", "视频")}</option>
                    <option value="audio">{t("Audio", "音频")}</option>
                    <option value="3d">3D</option>
                    <option value="custom">{t("Custom…", "自定义…")}</option>
                  </select>
                </Field>
                {form.modality === "custom" && (
                  <Field label={t("Custom type", "自定义类型")}>
                    <input
                      required
                      value={form.customModality}
                      placeholder="html"
                      onChange={(e) =>
                        setForm({ ...form, customModality: e.target.value })
                      }
                    />
                  </Field>
                )}
                <Field label={t("Channel", "运行方式")}>
                  <select
                    value={form.channel}
                    onChange={(e) => setForm({ ...form, channel: e.target.value })}
                  >
                    <option value="web_manual">{t("Web", "网页端")}</option>
                    <option value="agent_native">Agent</option>
                    <option value="external_mcp">MCP / CLI</option>
                    <option value="local_workflow">{t("Local", "本地")}</option>
                  </select>
                </Field>
                <Field label={t("Model", "模型标签")}>
                  <input
                    value={form.model_label}
                    placeholder="Flux.2"
                    onChange={(e) => setForm({ ...form, model_label: e.target.value })}
                  />
                </Field>
                <Field label={t("URL", "链接")}>
                  <input
                    value={form.web_url}
                    placeholder="https://..."
                    onChange={(e) => setForm({ ...form, web_url: e.target.value })}
                  />
                </Field>
                <Field label={t("Notes", "备注")}>
                  <input
                    value={form.notes}
                    placeholder={t("Short note", "简短备注")}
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
                  <span>{t("Default", "设为默认")}</span>
                </label>
                <div className="aigc-tool-form-buttons">
                  <Button type="button" variant="outline" onClick={() => setForm(null)}>
                    {t("Cancel", "取消")}
                  </Button>
                  <Button type="submit" disabled={busy}>
                    {busy && <LoaderCircle size={13} className="spin" />}
                    {t("Save", "保存")}
                  </Button>
                </div>
              </div>
            </form>
          )}

          {loading ? (
            <div className="media-empty-panel">
              <LoaderCircle size={20} className="spin" />
            </div>
          ) : visibleEngines.length === 0 ? (
            <div className="media-empty-panel">
              <Sparkles size={18} />
              <p>{t("No saved tools", "暂无工具")}</p>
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
                          label={t("Set default", "设为默认")}
                          onClick={() => void handleSetDefault(eng)}
                        />
                      )}
                      <IconButton
                        icon={Pencil}
                        label={t("Edit", "编辑")}
                        onClick={() => setForm(engineToForm(eng))}
                      />
                      <IconButton
                        icon={Trash2}
                        label={t("Remove", "移除")}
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

        {/* Model ratings */}
        <section className="surface aigc-trust-card">
          <div className="section-toolbar">
            <p>{t("Model ratings", "模型反馈")}</p>
          </div>

          {visibleRatings.length === 0 ? (
            <div className="media-empty-panel">
              <ThumbsUp size={18} />
              <p>{t("No ratings yet", "暂无评价")}</p>
            </div>
          ) : (
            <div className="aigc-trust-table-wrap">
              <table className="aigc-trust-table">
                <thead>
                  <tr>
                    <th>{t("Model", "模型")}</th>
                    <th>{t("Type", "类型")}</th>
                    <th>{t("Outputs", "成品")}</th>
                    <th>{t("Approved", "满意")}</th>
                    <th>{t("Redraws", "重绘")}</th>
                    <th>{t("Approval", "通过率")}</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRatings.map((row) => (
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
