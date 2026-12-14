import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  LoaderCircle,
  Palette,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Button } from "./components/ui/button";
import { AnimatedSelection } from "./components/polish";
import { IconButton, Breadcrumb } from "./components/console-controls";
import { mediaUrl } from "./boards";
import { fetchTasks, type TaskSummary } from "./tasks";
import {
  activateBrandVi,
  attachBrandViToTask,
  buildImportViPrompt,
  createBrandVi,
  deleteBrandVi,
  deleteBrandViMedia,
  emptyBrandViGuide,
  fetchBrandViMarkdown,
  fetchBrandVis,
  startBrandViCoCreateTask,
  updateBrandVi,
  uploadBrandViMedia,
  type BrandViColor,
  type BrandViColorRole,
  type BrandViConflict,
  type BrandViGuide,
  type BrandViItem,
  type BrandViLogoVariant,
  type BrandViRefKind,
  type BrandViScope,
  type BrandViStatus,
} from "./brand-vi";
import { useI18n } from "./i18n";
import "./brand-vi.css";

const SCOPE_OPTIONS: { value: BrandViScope; en: string; zh: string }[] = [
  { value: "primary", en: "Primary", zh: "主品牌" },
  { value: "sub_brand", en: "Sub-brand", zh: "子品牌" },
  { value: "campaign", en: "Campaign", zh: "活动" },
  { value: "channel", en: "Channel", zh: "渠道" },
];

const COLOR_ROLES: { value: BrandViColorRole; en: string; zh: string }[] = [
  { value: "primary", en: "Primary", zh: "主色" },
  { value: "secondary", en: "Secondary", zh: "辅色" },
  { value: "accent", en: "Accent", zh: "点缀色" },
  { value: "neutral", en: "Neutral", zh: "中性色" },
];

const LOGO_VARIANTS: { value: BrandViLogoVariant; en: string; zh: string }[] = [
  { value: "primary", en: "Primary", zh: "主标" },
  { value: "dark", en: "Dark", zh: "深色版" },
  { value: "light", en: "Light", zh: "浅色版" },
  { value: "mark", en: "Mark / Icon", zh: "图形标" },
];

const REF_KINDS: { value: BrandViRefKind; en: string; zh: string }[] = [
  { value: "on_brand", en: "On-brand", zh: "符合调性" },
  { value: "off_brand", en: "Avoid", zh: "避免风格" },
  { value: "source", en: "Source doc", zh: "原始参考" },
];

export default function BrandViPage({
  activeProjectId,
  activeProjectName,
  notify,
  onOpenTask,
}: {
  activeProjectId: string;
  activeProjectName: string;
  notify: (text: string) => void;
  onOpenTask: (taskCode: string) => void;
}) {
  const { t, locale } = useI18n();
  const zh = locale === "zh";

  const [items, setItems] = useState<BrandViItem[]>([]);
  const [conflicts, setConflicts] = useState<BrandViConflict[]>([]);
  const [activePrimaryId, setActivePrimaryId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const [statusFilter, setStatusFilter] = useState<"all" | BrandViStatus>("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newScope, setNewScope] = useState<BrandViScope>("primary");
  const [newScopeLabel, setNewScopeLabel] = useState("");
  const [newStatus, setNewStatus] = useState<BrandViStatus>("active");

  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [draftScope, setDraftScope] = useState<BrandViScope>("primary");
  const [draftScopeLabel, setDraftScopeLabel] = useState("");
  const [draftSummary, setDraftSummary] = useState("");
  const [draftGuide, setDraftGuide] = useState<BrandViGuide>(emptyBrandViGuide);
  const [dosText, setDosText] = useState("");
  const [dontsText, setDontsText] = useState("");

  const [logoBackdrop, setLogoBackdrop] = useState<"light" | "dark" | "checker">("light");
  const [uploadLogoVariant, setUploadLogoVariant] = useState<BrandViLogoVariant>("primary");
  const [uploadLogoLabel, setUploadLogoLabel] = useState("");
  const [uploadRefKind, setUploadRefKind] = useState<BrandViRefKind>("on_brand");
  const [uploadRefLabel, setUploadRefLabel] = useState("");

  const [recentTasks, setRecentTasks] = useState<TaskSummary[]>([]);
  const [pinTaskCode, setPinTaskCode] = useState("");
  const [lightbox, setLightbox] = useState<{ uri: string; label: string } | null>(null);

  const [splittingConflictId, setSplittingConflictId] = useState<string | null>(null);
  const [splitScope, setSplitScope] = useState<BrandViScope>("campaign");
  const [splitScopeLabel, setSplitScopeLabel] = useState("");

  const logoInputRef = useRef<HTMLInputElement>(null);
  const refInputRef = useRef<HTMLInputElement>(null);

  const loadBrandVis = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetchBrandVis({
        workspace_project_id: activeProjectId || undefined,
        include_shared: true,
      });
      setItems(res.items || []);
      setConflicts(res.conflicts || []);
      setActivePrimaryId(res.active_primary_id || null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [activeProjectId]);

  useEffect(() => {
    void loadBrandVis();
  }, [loadBrandVis]);

  useEffect(() => {
    let cancelled = false;
    fetchTasks({
      workspace_project_id: activeProjectId || undefined,
      limit: 20,
    })
      .then((rows) => {
        if (!cancelled) {
          setRecentTasks(rows);
          setPinTaskCode((prev) => prev || rows[0]?.task_code || "");
        }
      })
      .catch(() => {
        // Optional helper for pinning to tasks.
      });
    return () => {
      cancelled = true;
    };
  }, [activeProjectId]);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightbox(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightbox]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.scope_label.toLowerCase().includes(q) ||
        item.guide.visual_style.toLowerCase().includes(q)
      );
    });
  }, [items, statusFilter, query]);

  const selected = useMemo(
    () =>
      filtered.find((item) => item.id === selectedId) ??
      filtered.find((item) => item.id === activePrimaryId) ??
      filtered[0] ??
      null,
    [filtered, selectedId, activePrimaryId],
  );

  function syncDraftFromItem(item: BrandViItem) {
    setDraftName(item.name);
    setDraftScope(item.scope);
    setDraftScopeLabel(item.scope_label || "");
    setDraftSummary(item.summary || "");
    setDraftGuide(item.guide || emptyBrandViGuide());
    setDosText((item.guide?.dos || []).join("\n"));
    setDontsText((item.guide?.donts || []).join("\n"));
  }

  useEffect(() => {
    setEditing(false);
    if (!selected) return;
    syncDraftFromItem(selected);
  }, [selected?.id]);

  function scopeLabelText(scope: BrandViScope, labelText: string): string {
    const opt = SCOPE_OPTIONS.find((s) => s.value === scope);
    const base = opt ? (zh ? opt.zh : opt.en) : scope;
    return labelText && scope !== "primary" ? `${base} · ${labelText}` : base;
  }

  function statusLabelText(status: BrandViStatus): string {
    if (status === "active") return t("Active", "生效中");
    if (status === "archived") return t("Archived", "已归档");
    return t("Draft", "草稿");
  }

  async function handleCoCreate() {
    if (busy) return;
    setBusy(true);
    try {
      const res = await startBrandViCoCreateTask({
        workspace_project_id: activeProjectId || undefined,
        brand_name: activeProjectName || activeProjectId || "",
      });
      if (res.handoff_prompt && navigator.clipboard) {
        void navigator.clipboard.writeText(res.handoff_prompt).catch(() => {});
      }
      notify(t(`Created ${res.task_code} for Brand VI co-creation`, `已创建共创任务 ${res.task_code}`));
      onOpenTask(res.task_code);
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function handleCopyImportPrompt() {
    const prompt = buildImportViPrompt(activeProjectId, activeProjectName);
    void navigator.clipboard.writeText(prompt).then(
      () => notify(t("Copied Agent VI import prompt", "已复制 Agent 导入指令")),
      () => notify(t("Copy failed", "复制失败")),
    );
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const clean = newName.trim();
    if (!clean || busy) return;
    setBusy(true);
    try {
      const res = await createBrandVi({
        workspace_project_id: activeProjectId || null,
        name: clean,
        status: newStatus,
        scope: newScope,
        scope_label: newScope === "primary" ? "" : newScopeLabel.trim(),
        source_mode: "manual",
      });
      setCreating(false);
      setNewName("");
      setNewScopeLabel("");
      setSelectedId(res.item.id);
      await loadBrandVis();
      notify(t(`Created "${res.item.name}"`, `已创建「${res.item.name}」`));
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveEdit() {
    if (!selected || busy) return;
    setBusy(true);
    try {
      const nextGuide: BrandViGuide = {
        ...draftGuide,
        logos: selected.guide?.logos || [],
        references: selected.guide?.references || [],
        dos: dosText
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean),
        donts: dontsText
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean),
      };
      await updateBrandVi(selected.id, {
        name: draftName.trim() || selected.name,
        scope: draftScope,
        scope_label: draftScope === "primary" ? "" : draftScopeLabel.trim(),
        summary: draftSummary.trim(),
        guide: nextGuide,
      });
      setEditing(false);
      await loadBrandVis();
      notify(t("Brand VI updated", "已保存 Brand VI"));
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleActivate(viId: string, archiveConflicting = true) {
    if (busy) return;
    setBusy(true);
    try {
      await activateBrandVi(viId, archiveConflicting);
      await loadBrandVis();
      notify(t("Activated Brand VI", "已设为生效 Brand VI"));
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleArchive(viId: string) {
    if (busy) return;
    setBusy(true);
    try {
      await updateBrandVi(viId, { status: "archived" });
      await loadBrandVis();
      notify(t("Archived Brand VI", "已归档 Brand VI"));
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSplitScope(viId: string) {
    if (busy) return;
    setBusy(true);
    try {
      await updateBrandVi(viId, {
        scope: splitScope,
        scope_label: splitScope === "primary" ? "" : splitScopeLabel.trim(),
      });
      setSplittingConflictId(null);
      setSplitScopeLabel("");
      await loadBrandVis();
      notify(t("Updated VI scope", "已调整 VI 作用域"));
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(item: BrandViItem) {
    if (
      busy ||
      !window.confirm(
        t(`Delete Brand VI "${item.name}"?`, `确认删除 Brand VI「${item.name}」？`),
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      await deleteBrandVi(item.id);
      if (selectedId === item.id) setSelectedId(null);
      await loadBrandVis();
      notify(t("Deleted Brand VI", "已删除 Brand VI"));
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyMarkdown(item: BrandViItem) {
    try {
      const res = await fetchBrandViMarkdown(item.id);
      await navigator.clipboard.writeText(res.markdown);
      notify(t("Copied Brand VI Markdown", "已复制 Brand VI Markdown"));
    } catch (err) {
      notify((err as Error).message);
    }
  }

  async function handlePinToTask() {
    if (!selected || !pinTaskCode || busy) return;
    setBusy(true);
    try {
      const res = await attachBrandViToTask(selected.id, pinTaskCode);
      notify(t(`Pinned VI to ${res.task_code}`, `已将 VI 钉到任务 ${res.task_code}`));
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadMedia(
    bucket: "logos" | "references",
    file: File | undefined,
  ) {
    if (!file || !selected || busy) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("bucket", bucket);
      fd.append("file", file);
      if (bucket === "logos") {
        fd.append("variant", uploadLogoVariant);
        fd.append("label", uploadLogoLabel.trim() || file.name.replace(/\.[^.]+$/, ""));
      } else {
        fd.append("kind", uploadRefKind);
        fd.append("label", uploadRefLabel.trim() || file.name.replace(/\.[^.]+$/, ""));
      }
      await uploadBrandViMedia(selected.id, fd);
      await loadBrandVis();
      if (bucket === "logos") setUploadLogoLabel("");
      else setUploadRefLabel("");
      notify(t("Uploaded media", "已上传素材"));
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteMedia(mediaId: string) {
    if (!selected || busy) return;
    setBusy(true);
    try {
      await deleteBrandViMedia(selected.id, mediaId);
      await loadBrandVis();
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function updateDraftColor(index: number, patch: Partial<BrandViColor>) {
    setDraftGuide((prev) => {
      const next = [...prev.colors];
      next[index] = { ...next[index], ...patch };
      return { ...prev, colors: next };
    });
  }

  const conflictingIds = useMemo(() => {
    const set = new Set<string>();
    for (const c of conflicts) {
      for (const id of c.vi_ids) set.add(id);
    }
    return set;
  }, [conflicts]);

  const activeGuide = selected?.guide || emptyBrandViGuide();

  return (
    <div className="brand-vi-page">
      <input
        ref={logoInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.svg"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          void handleUploadMedia("logos", f);
        }}
      />
      <input
        ref={refInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.svg"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          void handleUploadMedia("references", f);
        }}
      />

      <Breadcrumb
        items={[
          { label: t("Insights & operations", "洞察与运营"), href: "#/product-research" },
          { label: t("Brand VI", "品牌 VI") },
        ]}
        actions={
          <>
            <span className="brand-vi-project-pill">
              <Palette size={12} />
              {activeProjectName || activeProjectId || t("Shared", "全局")}
            </span>
            <Button variant="outline" disabled={busy} onClick={handleCopyImportPrompt}>
              <Copy size={14} />
              {t("Copy Import Prompt", "复制导入指令")}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setCreating((v) => !v)}>
              <Plus size={14} />
              {t("New VI", "新建 VI")}
            </Button>
            <Button disabled={busy} onClick={() => void handleCoCreate()}>
              {busy ? <LoaderCircle size={14} className="spin" /> : <Sparkles size={14} />}
              {t("Co-create VI", "共创 VI")}
            </Button>
            <IconButton
              icon={RefreshCw}
              label={t("Refresh Brand VI", "刷新品牌 VI")}
              disabled={loading}
              onClick={() => void loadBrandVis()}
            />
          </>
        }
      />

      {creating ? (
        <form className="surface brand-vi-create-bar" onSubmit={handleCreate}>
          <input
            type="text"
            required
            placeholder={t("VI name (e.g. Core Brand VI)", "VI 名称（如：品牌主视觉规范）")}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <select
            value={newScope}
            onChange={(e) => setNewScope(e.target.value as BrandViScope)}
          >
            {SCOPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {zh ? opt.zh : opt.en}
              </option>
            ))}
          </select>
          <input
            type="text"
            disabled={newScope === "primary"}
            placeholder={
              newScope === "primary"
                ? t("Primary scope", "主品牌默认范围")
                : t("Scope label (e.g. TikTok)", "范围标签（如 TikTok）")
            }
            value={newScope === "primary" ? "" : newScopeLabel}
            onChange={(e) => setNewScopeLabel(e.target.value)}
          />
          <select
            value={newStatus}
            onChange={(e) => setNewStatus(e.target.value as BrandViStatus)}
          >
            <option value="active">{t("Active", "设为生效")}</option>
            <option value="draft">{t("Draft", "存为草稿")}</option>
          </select>
          <Button type="submit" disabled={busy || !newName.trim()}>
            <Check size={14} />
            {t("Create", "创建")}
          </Button>
        </form>
      ) : null}

      {error ? (
        <div className="alert" role="alert">
          <span>{error}</span>
          <Button variant="outline" onClick={() => void loadBrandVis()}>
            <RefreshCw size={14} />
            {t("Retry", "重试")}
          </Button>
        </div>
      ) : null}

      {conflicts.length > 0 ? (
        <section className="surface brand-vi-conflict-bar" aria-label={t("Brand VI conflicts", "品牌 VI 冲突")}>
          <div className="brand-vi-conflict-head">
            <span className="brand-vi-conflict-title">
              <AlertTriangle size={15} />
              {t(
                `${conflicts.length} Brand VI conflict${conflicts.length > 1 ? "s" : ""} detected`,
                `发现 ${conflicts.length} 处 Brand VI 冲突`,
              )}
            </span>
          </div>
          <div className="brand-vi-conflict-list">
            {conflicts.map((conflict) => {
              const primaryItem = items.find((i) => i.id === conflict.primary_vi_id);
              const otherItem = items.find((i) => i.id === conflict.conflicting_vi_id);
              const primaryColors = primaryItem?.guide.colors.slice(0, 4) || [];
              const otherColors = otherItem?.guide.colors.slice(0, 4) || [];
              return (
                <div key={conflict.id} className="brand-vi-conflict-item">
                  <div className="brand-vi-conflict-compare">
                    <div className="brand-vi-conflict-side">
                      <div className="brand-vi-conflict-side-head">
                        <span>{conflict.primary_name}</span>
                        <span className="brand-vi-pill is-active">{t("Current Active", "当前生效")}</span>
                      </div>
                      <div className="brand-vi-mini-dots">
                        {primaryColors.map((c, idx) => (
                          <span
                            key={`${c.hex}-${idx}`}
                            className="brand-vi-mini-dot"
                            style={{ background: c.hex }}
                            title={`${c.name} ${c.hex}`}
                          />
                        ))}
                        {primaryItem?.guide.typography.display_font ? (
                          <small className="muted" style={{ marginLeft: 6 }}>
                            {primaryItem.guide.typography.display_font}
                          </small>
                        ) : null}
                      </div>
                    </div>

                    <div className="brand-vi-conflict-side">
                      <div className="brand-vi-conflict-side-head">
                        <span>{conflict.conflicting_name}</span>
                        <span className="brand-vi-pill is-warn">
                          {conflict.kind === "scope_overlap"
                            ? t("Overlapping Active", "同范围重复生效")
                            : t("Diverging Draft", "草稿与主规范冲突")}
                        </span>
                      </div>
                      <div className="brand-vi-mini-dots">
                        {otherColors.map((c, idx) => (
                          <span
                            key={`${c.hex}-${idx}`}
                            className="brand-vi-mini-dot"
                            style={{ background: c.hex }}
                            title={`${c.name} ${c.hex}`}
                          />
                        ))}
                        {otherItem?.guide.typography.display_font ? (
                          <small className="muted" style={{ marginLeft: 6 }}>
                            {otherItem.guide.typography.display_font}
                          </small>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {conflict.diffs.length > 0 ? (
                    <div className="brand-vi-conflict-diffs">
                      {conflict.diffs.map((d) => (
                        <span key={d.field}>
                          {d.field}:{" "}
                          {Array.isArray(d.primary) ? d.primary.join(", ") : d.primary} →{" "}
                          {Array.isArray(d.conflicting) ? d.conflicting.join(", ") : d.conflicting}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  <div className="brand-vi-conflict-actions">
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => void handleActivate(conflict.conflicting_vi_id, true)}
                    >
                      {t("Activate & archive current", "启用新版并归档旧版")}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        if (splittingConflictId === conflict.id) {
                          setSplittingConflictId(null);
                        } else {
                          setSplittingConflictId(conflict.id);
                          setSplitScope("campaign");
                          setSplitScopeLabel(otherItem?.scope_label || "");
                        }
                      }}
                    >
                      {t("Change scope", "拆分适用范围")}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => void handleArchive(conflict.conflicting_vi_id)}
                    >
                      {t("Archive", "归档冲突项")}
                    </Button>
                  </div>

                  {splittingConflictId === conflict.id ? (
                    <div className="brand-vi-split-scope-form">
                      <select
                        value={splitScope}
                        onChange={(e) => setSplitScope(e.target.value as BrandViScope)}
                      >
                        <option value="sub_brand">{t("Sub-brand", "子品牌")}</option>
                        <option value="campaign">{t("Campaign", "活动")}</option>
                        <option value="channel">{t("Channel", "渠道")}</option>
                      </select>
                      <input
                        type="text"
                        placeholder={t("Scope label (e.g. TikTok)", "范围标签（如 TikTok）")}
                        value={splitScopeLabel}
                        onChange={(e) => setSplitScopeLabel(e.target.value)}
                      />
                      <Button
                        disabled={busy || !splitScopeLabel.trim()}
                        onClick={() => void handleSplitScope(conflict.conflicting_vi_id)}
                      >
                        {t("Apply", "确认拆分")}
                      </Button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {loading && !items.length ? (
        <section className="surface kb-state-card" aria-live="polite">
          <div className="kb-state-icon">
            <LoaderCircle size={20} className="spin" />
          </div>
          <strong>{t("Loading Brand VI…", "正在加载 Brand VI…")}</strong>
          <p>{t("Reading brand colors, typography, logos, and visual guidance.", "正在读取品牌色彩、字体、Logo 与视觉规范。")}</p>
        </section>
      ) : !items.length ? (
        <div className="brand-vi-empty-grid">
          <section className="surface brand-vi-empty-card">
            <strong>{t("Already have a Brand VI?", "已有品牌视觉规范（VI）？")}</strong>
            <p>
              {t(
                "Share your brand book, storefront URL, or logos with your agent harness to import and display them here—or create one directly.",
                "把品牌手册、网站链接或 Logo 发给你的 Agent（如 Codex / Claude / Antigravity）导入到这里展示；也可以手动新建一条规范。",
              )}
            </p>
            <div className="brand-vi-empty-actions">
              <Button variant="outline" onClick={handleCopyImportPrompt}>
                <Copy size={14} />
                {t("Copy Import Prompt", "复制导入指令")}
              </Button>
              <Button variant="outline" onClick={() => setCreating(true)}>
                <Plus size={14} />
                {t("New Manual VI", "手动新建 VI")}
              </Button>
            </div>
          </section>

          <section className="surface brand-vi-empty-card">
            <strong>{t("No Brand VI yet?", "还没有 Brand VI？")}</strong>
            <p>
              {t(
                "Start a Whiteboard Task to compare 2–3 visual directions side-by-side with your agent and publish the winner back here.",
                "一键发起白板共创任务，与 Agent 在画布上对比 2–3 套视觉方向后，直接沉淀为当前店铺的 Brand VI。",
              )}
            </p>
            <div className="brand-vi-empty-actions">
              <Button disabled={busy} onClick={() => void handleCoCreate()}>
                {busy ? <LoaderCircle size={14} className="spin" /> : <Sparkles size={14} />}
                {t("Co-create on Whiteboard", "白板共创 Brand VI")}
              </Button>
            </div>
          </section>
        </div>
      ) : (
        <>
          <div className="brand-vi-topbar">
            <div className="resource-tabs" role="group" aria-label={t("VI status", "VI 状态")}>
              <AnimatedSelection active={statusFilter}>
                {(
                  [
                    ["all", t("All", "全部")],
                    ["active", t("Active", "生效中")],
                    ["draft", t("Draft", "草稿")],
                    ["archived", t("Archived", "已归档")],
                  ] as ["all" | BrandViStatus, string][]
                ).map(([key, label]) => (
                  <button
                    key={key}
                    data-selection-id={key}
                    aria-pressed={statusFilter === key}
                    className={statusFilter === key ? "active" : ""}
                    onClick={() => setStatusFilter(key)}
                  >
                    {label}
                    <span>{items.filter((i) => key === "all" || i.status === key).length}</span>
                  </button>
                ))}
              </AnimatedSelection>
            </div>
          </div>

          <div className="brand-vi-split">
            <section className="surface brand-vi-list-pane" aria-label={t("Brand VI list", "品牌 VI 列表")}>
              <div className="kb-search-box">
                <Search size={15} />
                <input
                  type="text"
                  value={query}
                  placeholder={t("Search Brand VI…", "搜索品牌 VI…")}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>

              <div className="brand-vi-list">
                {filtered.map((item) => {
                  const isSel = selected?.id === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`brand-vi-row${isSel ? " is-selected" : ""}`}
                      onClick={() => setSelectedId(item.id)}
                    >
                      <div className="brand-vi-row-top">
                        <strong>{item.name}</strong>
                        <span className="brand-vi-mini-dots">
                          {item.guide.colors.slice(0, 4).map((c, idx) => (
                            <span
                              key={`${c.hex}-${idx}`}
                              className="brand-vi-mini-dot"
                              style={{ background: c.hex }}
                            />
                          ))}
                        </span>
                      </div>
                      <div className="brand-vi-row-meta">
                        <span className={`brand-vi-pill is-${item.status}`}>
                          {statusLabelText(item.status)}
                        </span>
                        <span className="brand-vi-pill">
                          {scopeLabelText(item.scope, item.scope_label)}
                        </span>
                        {conflictingIds.has(item.id) ? (
                          <span className="brand-vi-pill is-warn">{t("Conflict", "冲突")}</span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
                {!filtered.length ? (
                  <p className="empty-state" style={{ padding: "24px 8px" }}>
                    {t("No matching Brand VI", "没有匹配的 Brand VI")}
                  </p>
                ) : null}
              </div>
            </section>

            {selected ? (
              <section className="surface brand-vi-sheet" aria-label={t("Brand VI guidance", "品牌 VI 规范详情")}>
                <div className="brand-vi-sheet-head">
                  <div className="brand-vi-sheet-title-wrap">
                    <p className="brand-vi-sheet-title">{selected.name}</p>
                    <div className="brand-vi-sheet-badges">
                      <span className={`brand-vi-pill is-${selected.status}`}>
                        {statusLabelText(selected.status)}
                      </span>
                      <span className="brand-vi-pill">
                        {scopeLabelText(selected.scope, selected.scope_label)}
                      </span>
                      <span className="brand-vi-pill">
                        {selected.source_mode === "imported"
                          ? t("Imported", "外部导入")
                          : selected.source_mode === "co_created"
                            ? t("Co-created", "白板共创")
                            : t("Manual", "手动编写")}
                      </span>
                      {selected.source_task_code ? (
                        <button
                          type="button"
                          className="brand-vi-task-link"
                          onClick={() => onOpenTask(selected.source_task_code!)}
                        >
                          {selected.source_task_code}
                        </button>
                      ) : null}
                    </div>
                  </div>

                  <div className="brand-vi-sheet-actions">
                    {editing ? (
                      <>
                        <Button variant="outline" disabled={busy} onClick={() => setEditing(false)}>
                          {t("Cancel", "取消")}
                        </Button>
                        <Button disabled={busy} onClick={() => void handleSaveEdit()}>
                          <Check size={14} />
                          {t("Save", "保存")}
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          variant="outline"
                          onClick={() => {
                            syncDraftFromItem(selected);
                            setEditing(true);
                          }}
                        >
                          <Pencil size={14} />
                          {t("Edit", "编辑")}
                        </Button>
                        {selected.status !== "active" ? (
                          <Button
                            variant="outline"
                            disabled={busy}
                            onClick={() => void handleActivate(selected.id, true)}
                          >
                            <Check size={14} />
                            {t("Set Active", "设为生效")}
                          </Button>
                        ) : null}
                        {recentTasks.length > 0 ? (
                          <div className="brand-vi-pin-box">
                            <select
                              aria-label={t("Target task", "目标任务")}
                              value={pinTaskCode}
                              onChange={(e) => setPinTaskCode(e.target.value)}
                            >
                              {recentTasks.map((task) => (
                                <option key={task.id} value={task.task_code}>
                                  {task.task_code} · {task.title}
                                </option>
                              ))}
                            </select>
                            <Button
                              variant="outline"
                              disabled={busy || !pinTaskCode}
                              onClick={() => void handlePinToTask()}
                            >
                              <Pin size={14} />
                              {t("Pin", "钉到画布")}
                            </Button>
                          </div>
                        ) : null}
                        <Button variant="outline" onClick={() => void handleCopyMarkdown(selected)}>
                          <Copy size={14} />
                          {t("Copy MD", "复制 MD")}
                        </Button>
                        <IconButton
                          icon={Trash2}
                          label={t("Delete Brand VI", "删除 Brand VI")}
                          disabled={busy}
                          onClick={() => void handleDelete(selected)}
                        />
                      </>
                    )}
                  </div>
                </div>

                {/* 1. Essence */}
                <div className="brand-vi-block">
                  <div className="brand-vi-block-head">
                    <strong>{t("1. Essence", "1. 视觉核心")}</strong>
                  </div>
                  {editing ? (
                    <div className="brand-vi-edit-grid">
                      <label className="brand-vi-field">
                        {t("VI Name", "VI 名称")}
                        <input
                          value={draftName}
                          onChange={(e) => setDraftName(e.target.value)}
                        />
                      </label>
                      <label className="brand-vi-field">
                        {t("Scope", "适用范围")}
                        <select
                          value={draftScope}
                          onChange={(e) => setDraftScope(e.target.value as BrandViScope)}
                        >
                          {SCOPE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {zh ? opt.zh : opt.en}
                            </option>
                          ))}
                        </select>
                      </label>
                      {draftScope !== "primary" ? (
                        <label className="brand-vi-field">
                          {t("Scope Label", "范围标签")}
                          <input
                            value={draftScopeLabel}
                            placeholder={t("e.g. TikTok, Holiday 2026", "如：TikTok、圣诞季")}
                            onChange={(e) => setDraftScopeLabel(e.target.value)}
                          />
                        </label>
                      ) : null}
                      <label className="brand-vi-field" style={{ gridColumn: "1 / -1" }}>
                        {t("Summary", "一句话视觉核心")}
                        <textarea
                          rows={2}
                          value={draftSummary}
                          placeholder={t("1-2 sentences capturing the visual identity.", "用一两句话概括品牌视觉调性与识别特征。")}
                          onChange={(e) => setDraftSummary(e.target.value)}
                        />
                      </label>
                    </div>
                  ) : (
                    <p className="brand-vi-prose">
                      {selected.summary || (
                        <span className="muted">
                          {t("No essence summary yet. Click Edit to add.", "暂无视觉核心摘要，点击编辑补充。")}
                        </span>
                      )}
                    </p>
                  )}
                </div>

                {/* 2. Logos */}
                <div className="brand-vi-block">
                  <div className="brand-vi-block-head">
                    <strong>{t("2. Logos", "2. 品牌标识")}</strong>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <div className="brand-vi-backdrop-toggle" role="group" aria-label={t("Logo backdrop", "Logo 背景切换")}>
                        {(
                          [
                            ["light", t("Light", "浅色")],
                            ["dark", t("Dark", "深色")],
                            ["checker", t("Grid", "透明格")],
                          ] as ["light" | "dark" | "checker", string][]
                        ).map(([mode, lbl]) => (
                          <button
                            key={mode}
                            type="button"
                            className={logoBackdrop === mode ? "active" : ""}
                            onClick={() => setLogoBackdrop(mode)}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {activeGuide.logos.length > 0 ? (
                    <div className="brand-vi-logo-grid">
                      {activeGuide.logos.map((logo) => (
                        <div key={logo.id} className="brand-vi-media-card">
                          <div
                            className={`brand-vi-media-stage bg-${logoBackdrop}`}
                            onClick={() => setLightbox({ uri: logo.uri, label: logo.label })}
                          >
                            <img src={mediaUrl(logo.uri)} alt={logo.label} />
                          </div>
                          <div className="brand-vi-media-foot">
                            <div>
                              <span>{logo.label}</span>
                              <small>{logo.variant}</small>
                            </div>
                            <IconButton
                              icon={Trash2}
                              label={t("Remove logo", "移除 Logo")}
                              onClick={() => void handleDeleteMedia(logo.id)}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="muted">{t("No logos uploaded yet.", "暂未上传 Logo。")}</p>
                  )}

                  <div className="brand-vi-upload-row">
                    <select
                      aria-label={t("Logo variant", "Logo 版本")}
                      value={uploadLogoVariant}
                      onChange={(e) => setUploadLogoVariant(e.target.value as BrandViLogoVariant)}
                    >
                      {LOGO_VARIANTS.map((v) => (
                        <option key={v.value} value={v.value}>
                          {zh ? v.zh : v.en}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      placeholder={t("Logo label (optional)", "标识名称（可选）")}
                      value={uploadLogoLabel}
                      onChange={(e) => setUploadLogoLabel(e.target.value)}
                    />
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => logoInputRef.current?.click()}
                    >
                      <Upload size={13} />
                      {t("Upload Logo", "上传 Logo")}
                    </Button>
                  </div>
                </div>

                {/* 3. Color Palette */}
                <div className="brand-vi-block">
                  <div className="brand-vi-block-head">
                    <strong>{t("3. Color Palette", "3. 品牌色彩")}</strong>
                    {editing ? (
                      <Button
                        variant="outline"
                        onClick={() =>
                          setDraftGuide((prev) => ({
                            ...prev,
                            colors: [
                              ...prev.colors,
                              { name: "Color", hex: "#175C46", role: "primary" },
                            ],
                          }))
                        }
                      >
                        <Plus size={13} />
                        {t("Add Color", "添加色值")}
                      </Button>
                    ) : null}
                  </div>

                  {editing ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {draftGuide.colors.map((c, idx) => (
                        <div key={idx} className="brand-vi-color-edit-row">
                          <input
                            type="color"
                            value={/^#[0-9A-Fa-f]{6}$/.test(c.hex) ? c.hex : "#175C46"}
                            onChange={(e) =>
                              updateDraftColor(idx, { hex: e.target.value.toUpperCase() })
                            }
                          />
                          <input
                            type="text"
                            value={c.name}
                            placeholder={t("Name", "名称")}
                            onChange={(e) => updateDraftColor(idx, { name: e.target.value })}
                          />
                          <input
                            type="text"
                            value={c.hex}
                            placeholder="#175C46"
                            onChange={(e) => updateDraftColor(idx, { hex: e.target.value })}
                          />
                          <select
                            value={c.role}
                            onChange={(e) =>
                              updateDraftColor(idx, { role: e.target.value as BrandViColorRole })
                            }
                          >
                            {COLOR_ROLES.map((r) => (
                              <option key={r.value} value={r.value}>
                                {zh ? r.zh : r.en}
                              </option>
                            ))}
                          </select>
                          <IconButton
                            icon={Trash2}
                            label={t("Remove color", "删除色值")}
                            onClick={() =>
                              setDraftGuide((prev) => ({
                                ...prev,
                                colors: prev.colors.filter((_, i) => i !== idx),
                              }))
                            }
                          />
                        </div>
                      ))}
                      {!draftGuide.colors.length ? (
                        <p className="muted">{t("Click Add Color to build the palette.", "点击“添加色值”配置配色。")}</p>
                      ) : null}
                    </div>
                  ) : activeGuide.colors.length > 0 ? (
                    <div className="brand-vi-swatch-grid">
                      {activeGuide.colors.map((c, idx) => (
                        <button
                          key={`${c.hex}-${idx}`}
                          type="button"
                          className="brand-vi-swatch-card"
                          title={t(`Copy ${c.hex}`, `复制 ${c.hex}`)}
                          onClick={() => {
                            void navigator.clipboard.writeText(c.hex).then(
                              () => notify(t(`Copied ${c.hex}`, `已复制 ${c.hex}`)),
                              () => {},
                            );
                          }}
                        >
                          <div className="brand-vi-swatch-chip" style={{ background: c.hex }} />
                          <div className="brand-vi-swatch-info">
                            <strong>{c.name}</strong>
                            <code>
                              {c.hex} · {c.role}
                            </code>
                          </div>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="muted">{t("No colors defined yet.", "暂未配置色板。")}</p>
                  )}
                </div>

                {/* 4. Typography */}
                <div className="brand-vi-block">
                  <div className="brand-vi-block-head">
                    <strong>{t("4. Typography", "4. 字体规范")}</strong>
                  </div>
                  {editing ? (
                    <div className="brand-vi-edit-grid">
                      <label className="brand-vi-field">
                        {t("Display Font", "标题字体")}
                        <input
                          value={draftGuide.typography.display_font}
                          placeholder="e.g. Fraunces, PingFang SC"
                          onChange={(e) =>
                            setDraftGuide((prev) => ({
                              ...prev,
                              typography: { ...prev.typography, display_font: e.target.value },
                            }))
                          }
                        />
                      </label>
                      <label className="brand-vi-field">
                        {t("Body Font", "正文字体")}
                        <input
                          value={draftGuide.typography.body_font}
                          placeholder="e.g. Inter, Noto Sans SC"
                          onChange={(e) =>
                            setDraftGuide((prev) => ({
                              ...prev,
                              typography: { ...prev.typography, body_font: e.target.value },
                            }))
                          }
                        />
                      </label>
                      <label className="brand-vi-field" style={{ gridColumn: "1 / -1" }}>
                        {t("Typography Notes", "字体使用说明")}
                        <input
                          value={draftGuide.typography.notes}
                          placeholder={t("Weights, tracking, CJK fallback…", "字重、字距、中英文混排说明…")}
                          onChange={(e) =>
                            setDraftGuide((prev) => ({
                              ...prev,
                              typography: { ...prev.typography, notes: e.target.value },
                            }))
                          }
                        />
                      </label>
                    </div>
                  ) : (
                    <div className="brand-vi-typo-box">
                      <div className="brand-vi-specimen">
                        <span
                          className="brand-vi-specimen-aa"
                          style={{
                            fontFamily: activeGuide.typography.display_font || "inherit",
                          }}
                        >
                          Aa Bb 123
                        </span>
                        <small
                          className="muted"
                          style={{
                            fontFamily: activeGuide.typography.body_font || "inherit",
                          }}
                        >
                          {selected.name} · {t("Visual guidance specimen", "字体效果示意")}
                        </small>
                      </div>
                      <div className="brand-vi-typo-meta">
                        <div>
                          <span>{t("Display", "标题字体")}</span>
                          <strong>{activeGuide.typography.display_font || "—"}</strong>
                        </div>
                        <div>
                          <span>{t("Body", "正文字体")}</span>
                          <strong>{activeGuide.typography.body_font || "—"}</strong>
                        </div>
                        {activeGuide.typography.notes ? (
                          <div style={{ gridColumn: "1 / -1" }}>
                            <span>{t("Notes", "排版备注")}</span>
                            <p className="brand-vi-prose" style={{ fontSize: 12 }}>
                              {activeGuide.typography.notes}
                            </p>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  )}
                </div>

                {/* 5. Visual Direction & References */}
                <div className="brand-vi-block">
                  <div className="brand-vi-block-head">
                    <strong>{t("5. Visual Direction & References", "5. 视觉方向与参考")}</strong>
                  </div>

                  {editing ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                      <label className="brand-vi-field">
                        {t("Visual Style (Photography, Lighting, Mood)", "视觉风格（摄影、光线、构图与质感）")}
                        <textarea
                          rows={3}
                          value={draftGuide.visual_style}
                          onChange={(e) =>
                            setDraftGuide((prev) => ({ ...prev, visual_style: e.target.value }))
                          }
                        />
                      </label>
                      <div className="brand-vi-edit-grid">
                        <label className="brand-vi-field">
                          {t("Do (one per line)", "推荐做法（每行一条）")}
                          <textarea
                            rows={4}
                            value={dosText}
                            onChange={(e) => setDosText(e.target.value)}
                          />
                        </label>
                        <label className="brand-vi-field">
                          {t("Don't / Avoid (one per line)", "禁忌 / 避免（每行一条）")}
                          <textarea
                            rows={4}
                            value={dontsText}
                            onChange={(e) => setDontsText(e.target.value)}
                          />
                        </label>
                      </div>
                      <label className="brand-vi-field">
                        {t("Extra Notes", "补充备注")}
                        <textarea
                          rows={2}
                          value={draftGuide.notes}
                          onChange={(e) =>
                            setDraftGuide((prev) => ({ ...prev, notes: e.target.value }))
                          }
                        />
                      </label>
                    </div>
                  ) : (
                    <>
                      <p className="brand-vi-prose">
                        {activeGuide.visual_style || (
                          <span className="muted">
                            {t("No visual style guidance yet.", "暂无视觉风格描述。")}
                          </span>
                        )}
                      </p>
                      {(activeGuide.dos.length > 0 || activeGuide.donts.length > 0) && (
                        <div className="brand-vi-rules-grid">
                          <div className="brand-vi-rule-col">
                            <strong>{t("Do", "推荐 / 坚持")}</strong>
                            {activeGuide.dos.length ? (
                              <ul>
                                {activeGuide.dos.map((rule, i) => (
                                  <li key={i}>{rule}</li>
                                ))}
                              </ul>
                            ) : (
                              <span className="muted">—</span>
                            )}
                          </div>
                          <div className="brand-vi-rule-col">
                            <strong>{t("Don't", "避免 / 禁忌")}</strong>
                            {activeGuide.donts.length ? (
                              <ul>
                                {activeGuide.donts.map((rule, i) => (
                                  <li key={i}>{rule}</li>
                                ))}
                              </ul>
                            ) : (
                              <span className="muted">—</span>
                            )}
                          </div>
                        </div>
                      )}
                      {activeGuide.notes ? (
                        <p className="muted">{activeGuide.notes}</p>
                      ) : null}
                    </>
                  )}

                  {activeGuide.references.length > 0 ? (
                    <div className="brand-vi-ref-grid">
                      {activeGuide.references.map((ref) => (
                        <div key={ref.id} className="brand-vi-media-card">
                          <div
                            className="brand-vi-media-stage bg-light"
                            onClick={() => setLightbox({ uri: ref.uri, label: ref.label })}
                          >
                            <img src={mediaUrl(ref.uri)} alt={ref.label} />
                          </div>
                          <div className="brand-vi-media-foot">
                            <div>
                              <span>{ref.label}</span>
                              <small>{ref.kind}</small>
                            </div>
                            <IconButton
                              icon={Trash2}
                              label={t("Remove reference", "移除参考图")}
                              onClick={() => void handleDeleteMedia(ref.id)}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="muted">{t("No reference images yet.", "暂无风格参考图。")}</p>
                  )}

                  <div className="brand-vi-upload-row">
                    <select
                      aria-label={t("Reference kind", "参考类型")}
                      value={uploadRefKind}
                      onChange={(e) => setUploadRefKind(e.target.value as BrandViRefKind)}
                    >
                      {REF_KINDS.map((k) => (
                        <option key={k.value} value={k.value}>
                          {zh ? k.zh : k.en}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      placeholder={t("Reference label (optional)", "参考图说明（可选）")}
                      value={uploadRefLabel}
                      onChange={(e) => setUploadRefLabel(e.target.value)}
                    />
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => refInputRef.current?.click()}
                    >
                      <Upload size={13} />
                      {t("Upload Reference", "上传参考图")}
                    </Button>
                  </div>
                </div>
              </section>
            ) : null}
          </div>
        </>
      )}

      {lightbox ? (
        <div
          className="brand-vi-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.label}
          onClick={() => setLightbox(null)}
        >
          <div className="brand-vi-lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <strong>{lightbox.label}</strong>
              <IconButton icon={X} label={t("Close", "关闭")} onClick={() => setLightbox(null)} />
            </div>
            <img src={mediaUrl(lightbox.uri)} alt={lightbox.label} />
          </div>
        </div>
      ) : null}
    </div>
  );
}
