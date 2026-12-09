import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Image as ImageIcon,
  Layers,
  LoaderCircle,
  Plus,
  RefreshCw,
  Ruler,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { Button } from "./components/ui/button";
import { AnimatedSelection } from "./components/polish";
import { IconButton } from "./components/console-controls";
import { mediaUrl as boardMediaUrl } from "./boards";
import {
  ASSET_CATEGORY_PROFILES,
  createReusableAsset,
  deleteDimensionCard,
  deleteReusableAsset,
  fetchReusableAssets,
  generateAssetBlueprint,
  normalizeAssetCategory,
  saveDimensionCard,
  updateReusableAsset,
  uploadDimensionCard,
  type AssetCategory,
  type DimensionCardStatus,
  type ReusableAssetRecord,
} from "./dimension-lock";
import { useI18n } from "./i18n";

function demoAssets(zh: boolean): ReusableAssetRecord[] {
  return [
    {
      id: "demo-mug-1",
      workspace_project_id: "example",
      scope: "project",
      name: zh ? "北欧粗陶马克杯 12oz" : "Nordic Stoneware Mug 12oz",
      slug: "nordic-stoneware-mug",
      category: "product_object",
      description: zh
        ? "手工釉面陶瓷杯，需在多机位手持与桌面场景中锁定杯身高度与釉面 Logo。"
        : "Speckled ceramic mug requiring locked proportions and crisp rim logo across scenes.",
      metric_spec: {
        shape: "mug",
        height_cm: 9.5,
        width_cm: 8.2,
        depth_cm: 8.2,
        handle_side: "right",
        scale_anchor: "hand",
      },
      special_modifications: ASSET_CATEGORY_PROFILES.product_object.special_modifications,
      special_modifications_overrides: {},
      tags: ["drinkware", "ceramic"],
      cards: [
        {
          id: "demo-card-1",
          asset_id: "demo-mug-1",
          axis: "identity",
          label: zh ? "外观与细节标准卡" : "Surface & Detail Sheet",
          status: "washed",
          uri: "/dress.jpg",
          source_uri: "",
          prompt_used: "",
          metric_spec: {},
          category_overrides: {},
          sort_order: 0,
          created_at: null,
          updated_at: null,
        },
        {
          id: "demo-card-2",
          asset_id: "demo-mug-1",
          axis: "geometry",
          label: zh ? "尺寸比例白模卡" : "Metric Scale Proxy",
          status: "blueprint",
          uri: "/silver.jpg",
          source_uri: "",
          prompt_used: "",
          metric_spec: { height_cm: 9.5, width_cm: 8.2 },
          category_overrides: {},
          sort_order: 1,
          created_at: null,
          updated_at: null,
        },
      ],
      assembly: {
        category: "product_object",
        requires_structural_fusion: false,
        ready: true,
        ordered_reference_uris: ["/silver.jpg", "/dress.jpg"],
        ordered_reference_cards: [
          { id: "demo-card-2", axis: "geometry", label: "Metric Scale Proxy", status: "blueprint", uri: "/silver.jpg" },
          { id: "demo-card-1", axis: "identity", label: "Surface & Detail Sheet", status: "washed", uri: "/dress.jpg" },
        ],
        special_modifications: ASSET_CATEGORY_PROFILES.product_object.special_modifications,
        warnings: [],
        fusion_prompt: "",
        assembly_prompt_scaffold: "",
      },
      created_at: null,
      updated_at: null,
    },
    {
      id: "demo-dog-1",
      workspace_project_id: null,
      scope: "shared",
      name: zh ? "品牌吉祥物 · 短腿柯基 Milo" : "Brand Mascot · Corgi Milo",
      slug: "corgi-milo",
      category: "pet_character",
      description: zh
        ? "三色彭布罗克柯基，锁定短腿躯干比与胸前白毛斑纹。"
        : "Tricolor Pembroke Corgi locking short leg-to-torso ratio and white chest blaze.",
      metric_spec: { shoulder_cm: 28, body_length_cm: 56, leg_ratio: 0.34, ear_style: "upright" },
      special_modifications: ASSET_CATEGORY_PROFILES.pet_character.special_modifications,
      special_modifications_overrides: {},
      tags: ["pet", "mascot"],
      cards: [],
      assembly: {
        category: "pet_character",
        requires_structural_fusion: false,
        ready: false,
        ordered_reference_uris: [],
        ordered_reference_cards: [],
        special_modifications: ASSET_CATEGORY_PROFILES.pet_character.special_modifications,
        warnings: [],
        fusion_prompt: "",
        assembly_prompt_scaffold: "",
      },
      created_at: null,
      updated_at: null,
    },
    {
      id: "demo-bike-1",
      workspace_project_id: "example",
      scope: "project",
      name: zh ? "16 寸城市折叠单车 X2" : "16\" Folding City Bike X2",
      slug: "folding-bike-x2",
      category: "vehicle_gear",
      description: zh
        ? "英伦墨绿涂装，锁死 16 寸小轮径比例、三角车架与头管标贴。"
        : "British racing green commuter folding bike locking 16-inch wheel ratio and decals.",
      metric_spec: { wheel_diameter_cm: 40.6, wheelbase_cm: 102, frame_height_cm: 50 },
      special_modifications: ASSET_CATEGORY_PROFILES.vehicle_gear.special_modifications,
      special_modifications_overrides: {},
      tags: ["bike", "mobility"],
      cards: [],
      assembly: {
        category: "vehicle_gear",
        requires_structural_fusion: false,
        ready: false,
        ordered_reference_uris: [],
        ordered_reference_cards: [],
        special_modifications: ASSET_CATEGORY_PROFILES.vehicle_gear.special_modifications,
        warnings: [],
        fusion_prompt: "",
        assembly_prompt_scaffold: "",
      },
      created_at: null,
      updated_at: null,
    },
  ];
}

export default function ReusableAssetsPage({
  activeProjectId,
  demo,
  notify,
}: {
  activeProjectId: string;
  demo: boolean;
  notify: (text: string) => void;
}) {
  const { t, locale } = useI18n();
  const zh = locale === "zh";

  const [assets, setAssets] = useState<ReusableAssetRecord[]>(() =>
    demo ? demoAssets(zh) : [],
  );
  const [loading, setLoading] = useState(!demo);
  const [error, setError] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newCategory, setNewCategory] = useState<AssetCategory>("product_object");
  const [newScope, setNewScope] = useState<"project" | "shared">("project");
  const [newDesc, setNewDesc] = useState("");

  const [busyAction, setBusyAction] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editPreserve, setEditPreserve] = useState("");
  const [editAvoid, setEditAvoid] = useState("");
  const [editWashNotes, setEditWashNotes] = useState("");
  const [editAntiBleed, setEditAntiBleed] = useState("");
  const [metricDraft, setMetricDraft] = useState<Record<string, unknown>>({});

  const [customAxis, setCustomAxis] = useState("modifier");
  const [customLabel, setCustomLabel] = useState("");
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const [pendingUploadAxis, setPendingUploadAxis] = useState<{
    axis: string;
    label: string;
    status: DimensionCardStatus;
  } | null>(null);

  const loadAssets = useCallback(async () => {
    if (demo) {
      setAssets(demoAssets(zh));
      setLoading(false);
      setError("");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await fetchReusableAssets({
        workspace_project_id: activeProjectId || undefined,
        include_shared: true,
      });
      setAssets(res.assets || []);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [activeProjectId, demo, zh]);

  useEffect(() => {
    void loadAssets();
  }, [loadAssets]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return assets.filter((item) => {
      if (categoryFilter !== "all" && item.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.tags.some((tag) => tag.toLowerCase().includes(q))
      );
    });
  }, [assets, categoryFilter, query]);

  const selected = useMemo(
    () => filtered.find((a) => a.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId],
  );

  useEffect(() => {
    if (!selected) return;
    setEditName(selected.name);
    setEditDesc(selected.description || "");
    setEditPreserve(selected.special_modifications.preserve_details || "");
    setEditAvoid(selected.special_modifications.avoid || "");
    setEditWashNotes(selected.special_modifications.wash_notes || "");
    setEditAntiBleed(selected.special_modifications.anti_bleed_clause || "");
    setMetricDraft({ ...(selected.metric_spec || {}) });
  }, [selected?.id, selected?.updated_at]);

  async function handleCreateAsset() {
    const clean = newName.trim();
    if (!clean) return;
    if (demo) {
      notify(t("Switch to Local API mode to create assets.", "请切换到本地 API 模式后新建资产。"));
      return;
    }
    setBusyAction(true);
    try {
      const created = await createReusableAsset({
        workspace_project_id: newScope === "shared" ? null : activeProjectId || null,
        name: clean,
        category: newCategory,
        description: newDesc.trim(),
      });
      setAssets((prev) => [created, ...prev]);
      setSelectedId(created.id);
      setCreating(false);
      setNewName("");
      setNewDesc("");
      notify(t(`Created "${created.name}".`, `已创建「${created.name}」。`));
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSaveMeta() {
    if (!selected) return;
    if (demo) {
      notify(t("Demo mode is read-only.", "演示模式下不可保存修改。"));
      return;
    }
    setBusyAction(true);
    try {
      const updated = await updateReusableAsset(selected.id, {
        name: editName.trim() || selected.name,
        description: editDesc.trim(),
        metric_spec: metricDraft,
        special_modifications: {
          preserve_details: editPreserve.trim(),
          avoid: editAvoid.trim(),
          wash_notes: editWashNotes.trim(),
          anti_bleed_clause: editAntiBleed.trim(),
        },
      });
      setAssets((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      notify(t("Saved asset specs & special modifications.", "已保存资产参数与品类专项约束。"));
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusyAction(false);
    }
  }

  async function handleRenderBlueprint() {
    if (!selected) return;
    if (demo) {
      notify(t("Switch to Local API mode to render blueprints.", "请切换到本地 API 模式后再渲染比例底稿。"));
      return;
    }
    setBusyAction(true);
    try {
      const res = await generateAssetBlueprint(selected.id, { metric_spec: metricDraft });
      if (res.asset) {
        setAssets((prev) => prev.map((a) => (a.id === res.asset!.id ? res.asset! : a)));
      }
      notify(t("Rendered deterministic metric blueprint.", "已生成确定性比例底稿。"));
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusyAction(false);
    }
  }

  async function handleCardFileSelected(file: File | undefined) {
    if (!file || !selected || !pendingUploadAxis) return;
    if (demo) {
      notify(t("Switch to Local API mode to upload cards.", "请切换到本地 API 模式后上传维度卡。"));
      return;
    }
    setBusyAction(true);
    try {
      const fd = new FormData();
      fd.append("axis", pendingUploadAxis.axis);
      fd.append("label", pendingUploadAxis.label);
      fd.append("status", pendingUploadAxis.status);
      fd.append("file", file);
      const res = await uploadDimensionCard(selected.id, fd);
      if (res.asset) {
        setAssets((prev) => prev.map((a) => (a.id === res.asset!.id ? res.asset! : a)));
      }
      notify(t(`Uploaded ${pendingUploadAxis.axis} card.`, `已上传 ${pendingUploadAxis.axis} 维度卡。`));
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setPendingUploadAxis(null);
      setBusyAction(false);
    }
  }

  async function handleCardStatusChange(cardId: string, axis: string, status: DimensionCardStatus) {
    if (!selected || demo) return;
    try {
      const res = await saveDimensionCard(selected.id, { card_id: cardId, axis, status });
      if (res.asset) {
        setAssets((prev) => prev.map((a) => (a.id === res.asset!.id ? res.asset! : a)));
      }
    } catch (err) {
      notify((err as Error).message);
    }
  }

  async function handleDeleteCard(cardId: string) {
    if (!selected || demo) return;
    try {
      const res = await deleteDimensionCard(selected.id, cardId);
      if (res.asset) {
        setAssets((prev) => prev.map((a) => (a.id === res.asset!.id ? res.asset! : a)));
      }
    } catch (err) {
      notify((err as Error).message);
    }
  }

  async function handleDeleteAsset() {
    if (!selected || demo) return;
    if (
      !window.confirm(
        t(`Delete reusable asset "${selected.name}"?`, `确认删除复用资产「${selected.name}」？`),
      )
    ) {
      return;
    }
    setBusyAction(true);
    try {
      await deleteReusableAsset(selected.id);
      setAssets((prev) => prev.filter((a) => a.id !== selected.id));
      setSelectedId(null);
      notify(t("Deleted reusable asset.", "已删除复用资产。"));
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusyAction(false);
    }
  }

  const categoryTabs: [string, string][] = [
    ["all", t("All", "全部")],
    ...(Object.keys(ASSET_CATEGORY_PROFILES) as AssetCategory[]).map((key): [string, string] => [
      key,
      zh ? ASSET_CATEGORY_PROFILES[key].label_zh : ASSET_CATEGORY_PROFILES[key].label_en,
    ]),
  ];

  const selectedProfile = selected
    ? ASSET_CATEGORY_PROFILES[normalizeAssetCategory(selected.category)]
    : null;

  return (
    <div className="kb-assets-wrap">
      <input
        ref={uploadInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          void handleCardFileSelected(file);
        }}
      />

      <div className="kb-assets-topbar">
        <div className="resource-tabs" role="group" aria-label={t("Asset categories", "资产类别")}>
          <AnimatedSelection active={categoryFilter}>
            {categoryTabs.map(([key, label]) => (
              <button
                key={key}
                data-selection-id={key}
                aria-pressed={categoryFilter === key}
                className={categoryFilter === key ? "active" : ""}
                onClick={() => setCategoryFilter(key)}
              >
                {label}
                <span>
                  {
                    assets.filter((a) => key === "all" || a.category === key).length
                  }
                </span>
              </button>
            ))}
          </AnimatedSelection>
        </div>

        <div className="kb-assets-actions">
          <Button variant="outline" onClick={() => setCreating((v) => !v)}>
            <Plus size={14} />
            {t("New Asset", "新建资产")}
          </Button>
          <IconButton
            icon={RefreshCw}
            label={t("Refresh asset KB", "刷新资产维度库")}
            disabled={loading}
            onClick={() => void loadAssets()}
          />
        </div>
      </div>

      {creating ? (
        <div className="kb-create-bar surface">
          <input
            type="text"
            placeholder={t("Asset name (e.g. Ceramic Mug, Corgi Milo, Bike X2)", "资产名称（如：陶瓷马克杯、柯基 Milo、折叠单车）")}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <select
            value={newCategory}
            onChange={(e) => setNewCategory(normalizeAssetCategory(e.target.value))}
          >
            {(Object.keys(ASSET_CATEGORY_PROFILES) as AssetCategory[]).map((key) => (
              <option key={key} value={key}>
                {zh ? ASSET_CATEGORY_PROFILES[key].label_zh : ASSET_CATEGORY_PROFILES[key].label_en}
              </option>
            ))}
          </select>
          <select
            value={newScope}
            onChange={(e) => setNewScope(e.target.value === "shared" ? "shared" : "project")}
          >
            <option value="project">{t("Current Shop", "当前店铺")}</option>
            <option value="shared">{t("Shared Library", "全局共享")}</option>
          </select>
          <input
            type="text"
            placeholder={t("Short description (optional)", "简短说明（可选）")}
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
          />
          <Button disabled={busyAction || !newName.trim()} onClick={() => void handleCreateAsset()}>
            {busyAction ? <LoaderCircle size={14} className="spin" /> : <Check size={14} />}
            {t("Create", "创建")}
          </Button>
        </div>
      ) : null}

      {error ? (
        <div className="alert" role="alert">
          <span>{error}</span>
        </div>
      ) : null}

      <div className="kb-assets-split">
        <section className="surface kb-assets-list-pane" aria-label={t("Reusable assets", "复用资产列表")}>
          <div className="kb-search-box">
            <Search size={15} />
            <input
              type="text"
              value={query}
              placeholder={t("Search assets or tags…", "搜索资产名称或标签…")}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          {loading ? (
            <div className="kb-empty-pane">
              <LoaderCircle size={18} className="spin" />
              <span>{t("Loading asset cards…", "正在加载维度资产库…")}</span>
            </div>
          ) : filtered.length ? (
            <div className="kb-asset-items">
              {filtered.map((item) => {
                const profile = ASSET_CATEGORY_PROFILES[normalizeAssetCategory(item.category)];
                const cover = item.cards.find((c) => c.uri)?.uri;
                const active = selected?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`kb-asset-row${active ? " is-selected" : ""}`}
                    onClick={() => setSelectedId(item.id)}
                  >
                    <div className="kb-asset-thumb">
                      {cover ? (
                        <img src={demo ? cover : boardMediaUrl(cover)} alt={item.name} />
                      ) : (
                        <Layers size={16} />
                      )}
                    </div>
                    <div className="kb-asset-row-meta">
                      <strong>{item.name}</strong>
                      <div className="kb-asset-row-tags">
                        <span>{zh ? profile.label_zh : profile.label_en}</span>
                        <span>{t(`${item.cards.length} cards`, `${item.cards.length} 张卡`)}</span>
                        {item.assembly.requires_structural_fusion ? (
                          <span className="is-warn">{t("2→1 Fuse", "需融合")}</span>
                        ) : item.assembly.ready ? (
                          <span className="is-ready">{t("Locked", "就绪")}</span>
                        ) : null}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="kb-empty-pane">
              <Sparkles size={20} />
              <span>
                {t(
                  "No reusable assets yet. Create one to lock dimensions across tasks.",
                  "暂无维度资产，新建一个以跨任务锁定尺寸、外观与姿态。",
                )}
              </span>
            </div>
          )}
        </section>

        <section className="surface kb-assets-detail-pane" aria-label={t("Asset dimension cards", "资产维度卡详情")}>
          {selected && selectedProfile ? (
            <div className="kb-detail-body">
              <div className="kb-detail-head">
                <div className="kb-detail-title-group">
                  <input
                    type="text"
                    className="kb-detail-name-input"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    disabled={demo}
                  />
                  <div className="kb-detail-badges">
                    <span className="kb-pill is-cat">
                      {zh ? selectedProfile.label_zh : selectedProfile.label_en}
                    </span>
                    <span className="kb-pill">
                      {selected.scope === "shared"
                        ? t("Shared Workspace", "全局共享")
                        : t("Shop Project", "店铺项目")}
                    </span>
                    {demo ? <span className="kb-pill">{t("Demo data", "演示数据")}</span> : null}
                  </div>
                </div>
                <div className="kb-detail-actions">
                  <Button variant="outline" disabled={demo || busyAction} onClick={() => void handleSaveMeta()}>
                    <Save size={14} />
                    {t("Save", "保存")}
                  </Button>
                  <IconButton
                    icon={Trash2}
                    label={t("Delete asset", "删除资产")}
                    disabled={demo || busyAction}
                    onClick={() => void handleDeleteAsset()}
                  />
                </div>
              </div>

              <textarea
                className="kb-detail-desc"
                rows={2}
                placeholder={t("Asset description & production notes…", "资产说明与拍摄约束…")}
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                disabled={demo}
              />

              <div className="kb-section-box">
                <div className="kb-section-head">
                  <strong>
                    <Ruler size={14} />
                    {t("Deterministic Metric Blueprint", "确定性物理比例底稿")}
                  </strong>
                  <Button variant="outline" disabled={demo || busyAction} onClick={() => void handleRenderBlueprint()}>
                    {busyAction ? <LoaderCircle size={13} className="spin" /> : <Ruler size={13} />}
                    {t("Render Blueprint", "生成比例底稿")}
                  </Button>
                </div>

                {selected.category === "human_apparel" ? (
                  <div className="kb-metric-grid">
                    <label>
                      <span>{t("Body Preset", "标准体型预设")}</span>
                      <select
                        value={String(metricDraft.preset || "curvy_164")}
                        disabled={demo}
                        onChange={(e) =>
                          setMetricDraft((prev) => ({ ...prev, preset: e.target.value }))
                        }
                      >
                        <option value="petite_158">158 cm Petite</option>
                        <option value="curvy_164">164 cm Curvy</option>
                        <option value="tall_175">175 cm Tall</option>
                        <option value="male_188">188 cm Male</option>
                      </select>
                    </label>
                    <label>
                      <span>{t("Height (cm)", "身高 (cm)")}</span>
                      <input
                        type="number"
                        step="0.5"
                        value={String(metricDraft.height_cm ?? 164)}
                        disabled={demo}
                        onChange={(e) =>
                          setMetricDraft((prev) => ({ ...prev, height_cm: Number(e.target.value) }))
                        }
                      />
                    </label>
                  </div>
                ) : selected.category === "pet_character" ? (
                  <div className="kb-metric-grid">
                    <label>
                      <span>{t("Shoulder (cm)", "肩高 (cm)")}</span>
                      <input
                        type="number"
                        step="0.5"
                        value={String(metricDraft.shoulder_cm ?? 30)}
                        disabled={demo}
                        onChange={(e) =>
                          setMetricDraft((prev) => ({ ...prev, shoulder_cm: Number(e.target.value) }))
                        }
                      />
                    </label>
                    <label>
                      <span>{t("Body Length (cm)", "体长 (cm)")}</span>
                      <input
                        type="number"
                        step="0.5"
                        value={String(metricDraft.body_length_cm ?? 56)}
                        disabled={demo}
                        onChange={(e) =>
                          setMetricDraft((prev) => ({ ...prev, body_length_cm: Number(e.target.value) }))
                        }
                      />
                    </label>
                    <label>
                      <span>{t("Leg Ratio", "腿长占比")}</span>
                      <input
                        type="number"
                        step="0.02"
                        min="0.2"
                        max="0.65"
                        value={String(metricDraft.leg_ratio ?? 0.42)}
                        disabled={demo}
                        onChange={(e) =>
                          setMetricDraft((prev) => ({ ...prev, leg_ratio: Number(e.target.value) }))
                        }
                      />
                    </label>
                    <label>
                      <span>{t("Ear Style", "耳型")}</span>
                      <select
                        value={String(metricDraft.ear_style || "upright")}
                        disabled={demo}
                        onChange={(e) =>
                          setMetricDraft((prev) => ({ ...prev, ear_style: e.target.value }))
                        }
                      >
                        <option value="upright">{t("Upright", "立耳")}</option>
                        <option value="floppy">{t("Floppy", "垂耳")}</option>
                        <option value="rounded">{t("Rounded", "圆耳")}</option>
                      </select>
                    </label>
                  </div>
                ) : selected.category === "vehicle_gear" ? (
                  <div className="kb-metric-grid">
                    <label>
                      <span>{t("Wheel Ø (cm)", "轮径 (cm)")}</span>
                      <input
                        type="number"
                        step="0.2"
                        value={String(metricDraft.wheel_diameter_cm ?? 50.8)}
                        disabled={demo}
                        onChange={(e) =>
                          setMetricDraft((prev) => ({ ...prev, wheel_diameter_cm: Number(e.target.value) }))
                        }
                      />
                    </label>
                    <label>
                      <span>{t("Wheelbase (cm)", "轴距 (cm)")}</span>
                      <input
                        type="number"
                        step="1"
                        value={String(metricDraft.wheelbase_cm ?? 100)}
                        disabled={demo}
                        onChange={(e) =>
                          setMetricDraft((prev) => ({ ...prev, wheelbase_cm: Number(e.target.value) }))
                        }
                      />
                    </label>
                    <label>
                      <span>{t("Frame H (cm)", "车架高 (cm)")}</span>
                      <input
                        type="number"
                        step="0.5"
                        value={String(metricDraft.frame_height_cm ?? 52)}
                        disabled={demo}
                        onChange={(e) =>
                          setMetricDraft((prev) => ({ ...prev, frame_height_cm: Number(e.target.value) }))
                        }
                      />
                    </label>
                  </div>
                ) : (
                  <div className="kb-metric-grid">
                    <label>
                      <span>{t("Shape", "器物轮廓")}</span>
                      <select
                        value={String(metricDraft.shape || "mug")}
                        disabled={demo}
                        onChange={(e) =>
                          setMetricDraft((prev) => ({ ...prev, shape: e.target.value }))
                        }
                      >
                        <option value="mug">{t("Mug", "马克杯")}</option>
                        <option value="cylinder">{t("Cylinder / Tumbler", "直筒杯/罐")}</option>
                        <option value="bottle">{t("Bottle", "瓶装")}</option>
                        <option value="box">{t("Box / Device", "方盒/设备")}</option>
                      </select>
                    </label>
                    <label>
                      <span>{t("Height (cm)", "高度 (cm)")}</span>
                      <input
                        type="number"
                        step="0.1"
                        value={String(metricDraft.height_cm ?? 9.5)}
                        disabled={demo}
                        onChange={(e) =>
                          setMetricDraft((prev) => ({ ...prev, height_cm: Number(e.target.value) }))
                        }
                      />
                    </label>
                    <label>
                      <span>{t("Width (cm)", "宽度 (cm)")}</span>
                      <input
                        type="number"
                        step="0.1"
                        value={String(metricDraft.width_cm ?? 8.2)}
                        disabled={demo}
                        onChange={(e) =>
                          setMetricDraft((prev) => ({ ...prev, width_cm: Number(e.target.value) }))
                        }
                      />
                    </label>
                    <label>
                      <span>{t("Scale Anchor", "参照标尺")}</span>
                      <select
                        value={String(metricDraft.scale_anchor || "hand")}
                        disabled={demo}
                        onChange={(e) =>
                          setMetricDraft((prev) => ({ ...prev, scale_anchor: e.target.value }))
                        }
                      >
                        <option value="hand">{t("18cm Reference Hand", "18cm 参考手")}</option>
                        <option value="bar">{t("10cm Scale Bar", "10cm 标尺柱")}</option>
                        <option value="none">{t("None", "无参照")}</option>
                      </select>
                    </label>
                  </div>
                )}
              </div>

              <div className="kb-section-box">
                <div className="kb-section-head">
                  <strong>
                    <Layers size={14} />
                    {t("Dimension Cards", "维度卡槽位")}
                  </strong>
                  <div className="kb-add-card-inline">
                    <select
                      value={customAxis}
                      onChange={(e) => setCustomAxis(e.target.value)}
                      disabled={demo}
                    >
                      <option value="identity">identity</option>
                      <option value="geometry">geometry</option>
                      <option value="pose">pose</option>
                      <option value="modifier">modifier</option>
                      <option value="fused_structure">fused_structure</option>
                    </select>
                    <input
                      type="text"
                      placeholder={t("Card label", "卡片标签")}
                      value={customLabel}
                      onChange={(e) => setCustomLabel(e.target.value)}
                      disabled={demo}
                    />
                    <Button
                      variant="outline"
                      disabled={demo || busyAction}
                      onClick={() => {
                        setPendingUploadAxis({
                          axis: customAxis,
                          label: customLabel.trim() || customAxis,
                          status: "washed",
                        });
                        uploadInputRef.current?.click();
                      }}
                    >
                      <Upload size={13} />
                      {t("Upload Card", "上传维度卡")}
                    </Button>
                  </div>
                </div>

                {selected.assembly.requires_structural_fusion ? (
                  <div className="board-asset-fusion-warn" role="status">
                    <AlertTriangle size={13} />
                    <span>
                      {t(
                        "Both geometry & pose cards exist: fuse 2→1 into a `fused_structure` card before final generation.",
                        "同时存在尺寸白模与姿态卡：合图前请先 2→1 融合为 fused_structure 卡片。",
                      )}
                    </span>
                  </div>
                ) : null}

                <div className="kb-cards-grid">
                  {selectedProfile.default_slots.map((slot) => {
                    const card = selected.cards.find((c) => c.axis === slot.axis);
                    return (
                      <div key={slot.axis} className="kb-dim-card">
                        <div className="kb-dim-card-head">
                          <span className="board-asset-axis-tag">{slot.axis}</span>
                          <strong>{zh ? slot.label_zh : slot.label_en}</strong>
                        </div>
                        <div className="kb-dim-card-media">
                          {card?.uri ? (
                            <img
                              src={demo ? card.uri : boardMediaUrl(card.uri)}
                              alt={card.label || slot.axis}
                            />
                          ) : (
                            <div className="kb-dim-card-empty">
                              <ImageIcon size={20} />
                              <span>{zh ? slot.description_zh : slot.description_en}</span>
                            </div>
                          )}
                        </div>
                        <div className="kb-dim-card-foot">
                          {card ? (
                            <>
                              <select
                                className={`board-asset-status-sel is-${card.status}`}
                                value={card.status}
                                disabled={demo}
                                onChange={(e) =>
                                  void handleCardStatusChange(
                                    card.id,
                                    card.axis,
                                    e.target.value as DimensionCardStatus,
                                  )
                                }
                              >
                                <option value="raw">{t("Raw", "原图")}</option>
                                <option value="blueprint">{t("Blueprint", "底稿")}</option>
                                <option value="washed">{t("Washed", "白底卡")}</option>
                                <option value="locked">{t("Locked", "锁定")}</option>
                              </select>
                              <button
                                type="button"
                                className="kb-dim-icon-btn"
                                title={t("Replace image", "替换图片")}
                                disabled={demo}
                                onClick={() => {
                                  setPendingUploadAxis({
                                    axis: slot.axis,
                                    label: zh ? slot.label_zh : slot.label_en,
                                    status: card.status,
                                  });
                                  uploadInputRef.current?.click();
                                }}
                              >
                                <Upload size={12} />
                              </button>
                              <button
                                type="button"
                                className="kb-dim-icon-btn"
                                title={t("Delete card", "删除卡")}
                                disabled={demo}
                                onClick={() => void handleDeleteCard(card.id)}
                              >
                                <Trash2 size={12} />
                              </button>
                            </>
                          ) : (
                            <Button
                              variant="outline"
                              disabled={demo}
                              onClick={() => {
                                setPendingUploadAxis({
                                  axis: slot.axis,
                                  label: zh ? slot.label_zh : slot.label_en,
                                  status: "washed",
                                });
                                uploadInputRef.current?.click();
                              }}
                            >
                              <Upload size={12} />
                              {t("Upload", "上传")}
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {selected.cards
                    .filter(
                      (c) =>
                        !selectedProfile.default_slots.some((s) => s.axis === c.axis),
                    )
                    .map((card) => (
                      <div key={card.id} className="kb-dim-card">
                        <div className="kb-dim-card-head">
                          <span className="board-asset-axis-tag">{card.axis}</span>
                          <strong>{card.label || card.axis}</strong>
                        </div>
                        <div className="kb-dim-card-media">
                          {card.uri ? (
                            <img
                              src={demo ? card.uri : boardMediaUrl(card.uri)}
                              alt={card.label || card.axis}
                            />
                          ) : (
                            <div className="kb-dim-card-empty">
                              <ImageIcon size={20} />
                            </div>
                          )}
                        </div>
                        <div className="kb-dim-card-foot">
                          <select
                            className={`board-asset-status-sel is-${card.status}`}
                            value={card.status}
                            disabled={demo}
                            onChange={(e) =>
                              void handleCardStatusChange(
                                card.id,
                                card.axis,
                                e.target.value as DimensionCardStatus,
                              )
                            }
                          >
                            <option value="raw">{t("Raw", "原图")}</option>
                            <option value="blueprint">{t("Blueprint", "底稿")}</option>
                            <option value="washed">{t("Washed", "白底卡")}</option>
                            <option value="locked">{t("Locked", "锁定")}</option>
                          </select>
                          <button
                            type="button"
                            className="kb-dim-icon-btn"
                            title={t("Delete card", "删除卡")}
                            disabled={demo}
                            onClick={() => void handleDeleteCard(card.id)}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    ))}
                </div>
              </div>

              <div className="kb-section-box">
                <div className="kb-section-head">
                  <strong>{t("Category Special Modifications", "品类专项约束")}</strong>
                </div>
                <div className="kb-mods-grid">
                  <label>
                    <span>{t("Preserve 1:1 Details", "严格保留细节")}</span>
                    <input
                      type="text"
                      value={editPreserve}
                      disabled={demo}
                      onChange={(e) => setEditPreserve(e.target.value)}
                    />
                  </label>
                  <label>
                    <span>{t("Avoid / Drift Risks", "避免跑偏项")}</span>
                    <input
                      type="text"
                      value={editAvoid}
                      disabled={demo}
                      onChange={(e) => setEditAvoid(e.target.value)}
                    />
                  </label>
                  <label>
                    <span>{t("Wash Notes", "洗卡标准")}</span>
                    <textarea
                      rows={2}
                      value={editWashNotes}
                      disabled={demo}
                      onChange={(e) => setEditWashNotes(e.target.value)}
                    />
                  </label>
                  <label>
                    <span>{t("Anti-Clay-Bleed Clause", "防白模串味约束")}</span>
                    <textarea
                      rows={2}
                      value={editAntiBleed}
                      disabled={demo}
                      onChange={(e) => setEditAntiBleed(e.target.value)}
                    />
                  </label>
                </div>
              </div>

              <div className="board-asset-assembly-strip">
                <span className="board-asset-assembly-label">
                  {t("Synthesis Order", "合图顺序")}
                </span>
                {selected.assembly.ordered_reference_cards.length ? (
                  <div className="board-asset-assembly-chain">
                    {selected.assembly.ordered_reference_cards.map((card, i) => (
                      <span key={`${card.axis}-${i}`} className="board-asset-order-chip">
                        <strong>{i + 1}</strong>
                        {card.axis}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="board-asset-assembly-empty">
                    {t("Upload or render cards to assemble deterministic references.", "上传维度卡或生成底稿后自动锁定合图顺序。")}
                  </span>
                )}
              </div>
            </div>
          ) : (
            <div className="kb-empty-pane">
              <Layers size={22} />
              <span>{t("Select a reusable asset to inspect its Dimension Cards.", "选择左侧资产以查看或编辑维度卡。")}</span>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
