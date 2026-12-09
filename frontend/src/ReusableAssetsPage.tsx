import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Image as ImageIcon,
  Layers,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  Ruler,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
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
  type AssetDimensionCardRecord,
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

const STATUS_ORDER: DimensionCardStatus[] = ["raw", "blueprint", "washed", "locked"];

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

  const [editingMeta, setEditingMeta] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");

  const [busyAction, setBusyAction] = useState(false);
  const [lightboxCard, setLightboxCard] = useState<AssetDimensionCardRecord | null>(null);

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

  useEffect(() => {
    if (!lightboxCard) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLightboxCard(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxCard]);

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
    setEditingMeta(false);
    if (!selected) return;
    setEditName(selected.name);
    setEditDesc(selected.description || "");
  }, [selected?.id]);

  function statusLabel(status: DimensionCardStatus): string {
    if (status === "blueprint") return t("Blueprint", "底稿");
    if (status === "washed") return t("Washed", "白底卡");
    if (status === "locked") return t("Locked", "锁定");
    return t("Raw", "原图");
  }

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
      });
      setAssets((prev) => [created, ...prev]);
      setSelectedId(created.id);
      setCreating(false);
      setNewName("");
      notify(t(`Created "${created.name}".`, `已创建「${created.name}」。`));
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSaveMeta() {
    if (!selected || demo) return;
    setBusyAction(true);
    try {
      const updated = await updateReusableAsset(selected.id, {
        name: editName.trim() || selected.name,
        description: editDesc.trim(),
      });
      setAssets((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      setEditingMeta(false);
      notify(t("Updated asset info.", "已更新资产信息。"));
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
      const res = await generateAssetBlueprint(selected.id, {});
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

  async function handleCycleCardStatus(card: AssetDimensionCardRecord) {
    if (!selected || demo) return;
    const nextStatus = STATUS_ORDER[(STATUS_ORDER.indexOf(card.status) + 1) % STATUS_ORDER.length];
    try {
      const res = await saveDimensionCard(selected.id, {
        card_id: card.id,
        axis: card.axis,
        status: nextStatus,
      });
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

  const metricEntries = selected
    ? Object.entries(selected.metric_spec || {}).filter(
        ([, val]) => val !== null && val !== undefined && val !== "",
      )
    : [];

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
                  {assets.filter((a) => key === "all" || a.category === key).length}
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
            placeholder={t("Asset name (e.g. Ceramic Mug, Corgi Milo, Bike X2)", "资产名称（如：陶瓷杯、柯基 Milo、单车 X2）")}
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
                  "No reusable assets yet. Create one or save from a task board.",
                  "暂无维度资产，新建或从任务白板「存库」后在此展示。",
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
                  {editingMeta ? (
                    <div className="kb-inline-edit-box">
                      <input
                        type="text"
                        className="kb-detail-name-input"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                      />
                      <textarea
                        className="kb-detail-desc"
                        rows={2}
                        placeholder={t("Asset notes…", "资产说明…")}
                        value={editDesc}
                        onChange={(e) => setEditDesc(e.target.value)}
                      />
                      <div className="kb-inline-edit-actions">
                        <Button
                          variant="outline"
                          disabled={busyAction}
                          onClick={() => {
                            setEditingMeta(false);
                            setEditName(selected.name);
                            setEditDesc(selected.description || "");
                          }}
                        >
                          {t("Cancel", "取消")}
                        </Button>
                        <Button disabled={busyAction} onClick={() => void handleSaveMeta()}>
                          <Check size={13} />
                          {t("Save", "保存")}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <p className="kb-detail-title">{selected.name}</p>
                      <div className="kb-detail-badges">
                        <span className="kb-pill is-cat">
                          {zh ? selectedProfile.label_zh : selectedProfile.label_en}
                        </span>
                        <span className="kb-pill">
                          {selected.scope === "shared"
                            ? t("Shared Workspace", "全局共享")
                            : t("Shop Project", "店铺项目")}
                        </span>
                        {selected.tags.map((tag) => (
                          <span key={tag} className="kb-pill">
                            #{tag}
                          </span>
                        ))}
                        {demo ? <span className="kb-pill">{t("Demo data", "演示数据")}</span> : null}
                      </div>
                      {selected.description ? (
                        <p className="kb-detail-summary">{selected.description}</p>
                      ) : null}
                    </>
                  )}
                </div>
                {!editingMeta ? (
                  <div className="kb-detail-actions">
                    {!demo ? (
                      <IconButton
                        icon={Pencil}
                        label={t("Edit asset info", "编辑资产信息")}
                        onClick={() => {
                          setEditName(selected.name);
                          setEditDesc(selected.description || "");
                          setEditingMeta(true);
                        }}
                      />
                    ) : null}
                    <IconButton
                      icon={Trash2}
                      label={t("Delete asset", "删除资产")}
                      disabled={demo || busyAction}
                      onClick={() => void handleDeleteAsset()}
                    />
                  </div>
                ) : null}
              </div>

              <div className="kb-section-box">
                <div className="kb-section-head">
                  <strong>
                    <Layers size={14} />
                    {t("Dimension Cards", "维度卡画廊")}
                  </strong>
                  <Button
                    variant="outline"
                    disabled={demo || busyAction}
                    onClick={() => void handleRenderBlueprint()}
                  >
                    {busyAction ? <LoaderCircle size={13} className="spin" /> : <Ruler size={13} />}
                    {t("Render Blueprint", "生成比例底稿")}
                  </Button>
                </div>

                {selected.assembly.requires_structural_fusion ? (
                  <div className="board-asset-fusion-warn" role="status">
                    <AlertTriangle size={13} />
                    <span>
                      {t(
                        "Both geometry & pose cards exist: fuse 2→1 into a `fused_structure` card before final synthesis.",
                        "同时存在尺寸白模与姿态卡：合图前需先 2→1 融合为 fused_structure 卡片。",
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
                        {card?.uri ? (
                          <button
                            type="button"
                            className="kb-dim-card-media is-clickable"
                            onClick={() => setLightboxCard(card)}
                            title={t("Inspect card", "查看大图")}
                          >
                            <img
                              src={demo ? card.uri : boardMediaUrl(card.uri)}
                              alt={card.label || slot.axis}
                            />
                          </button>
                        ) : (
                          <div className="kb-dim-card-media">
                            <div className="kb-dim-card-empty">
                              <ImageIcon size={20} />
                              <span>{zh ? slot.description_zh : slot.description_en}</span>
                            </div>
                          </div>
                        )}
                        <div className="kb-dim-card-foot">
                          {card ? (
                            <>
                              <button
                                type="button"
                                className={`board-asset-status-chip is-${card.status}`}
                                title={t("Click to cycle status", "点击切换状态")}
                                disabled={demo}
                                onClick={() => void handleCycleCardStatus(card)}
                              >
                                {statusLabel(card.status)}
                              </button>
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
                        {card.uri ? (
                          <button
                            type="button"
                            className="kb-dim-card-media is-clickable"
                            onClick={() => setLightboxCard(card)}
                            title={t("Inspect card", "查看大图")}
                          >
                            <img
                              src={demo ? card.uri : boardMediaUrl(card.uri)}
                              alt={card.label || card.axis}
                            />
                          </button>
                        ) : (
                          <div className="kb-dim-card-media">
                            <div className="kb-dim-card-empty">
                              <ImageIcon size={20} />
                            </div>
                          </div>
                        )}
                        <div className="kb-dim-card-foot">
                          <button
                            type="button"
                            className={`board-asset-status-chip is-${card.status}`}
                            title={t("Click to cycle status", "点击切换状态")}
                            disabled={demo}
                            onClick={() => void handleCycleCardStatus(card)}
                          >
                            {statusLabel(card.status)}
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
                        </div>
                      </div>
                    ))}
                </div>
              </div>

              {metricEntries.length ? (
                <div className="kb-section-box">
                  <div className="kb-section-head">
                    <strong>
                      <Ruler size={14} />
                      {t("Metric Specification", "物理尺度参数")}
                    </strong>
                  </div>
                  <div className="kb-metric-chips">
                    {metricEntries.map(([key, val]) => (
                      <span key={key} className="kb-metric-chip">
                        <strong>{key}</strong>
                        <span>{String(val)}</span>
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="kb-section-box">
                <div className="kb-section-head">
                  <strong>{t("Category Special Modifications", "品类专项约束")}</strong>
                </div>
                <dl className="kb-mods-dl">
                  {selected.special_modifications.preserve_details ? (
                    <>
                      <dt>{t("Preserve", "必须锁死")}</dt>
                      <dd>{selected.special_modifications.preserve_details}</dd>
                    </>
                  ) : null}
                  {selected.special_modifications.avoid ? (
                    <>
                      <dt>{t("Avoid", "避免跑偏")}</dt>
                      <dd>{selected.special_modifications.avoid}</dd>
                    </>
                  ) : null}
                  {selected.special_modifications.wash_notes ? (
                    <>
                      <dt>{t("Wash", "洗卡标准")}</dt>
                      <dd>{selected.special_modifications.wash_notes}</dd>
                    </>
                  ) : null}
                  {selected.special_modifications.anti_bleed_clause ? (
                    <>
                      <dt>{t("Anti-Bleed", "防白模串味")}</dt>
                      <dd>{selected.special_modifications.anti_bleed_clause}</dd>
                    </>
                  ) : null}
                </dl>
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
                    {t("Upload cards or render a blueprint to lock synthesis order.", "上传维度卡或生成比例底稿后自动锁定合图顺序。")}
                  </span>
                )}
              </div>
            </div>
          ) : (
            <div className="kb-empty-pane">
              <Layers size={22} />
              <span>{t("Select a reusable asset to inspect its Dimension Cards.", "选择左侧资产以查看维度卡。")}</span>
            </div>
          )}
        </section>
      </div>

      {lightboxCard ? (
        <div
          className="kb-lightbox-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={lightboxCard.label || lightboxCard.axis}
          onClick={(event) => {
            if (event.target === event.currentTarget) setLightboxCard(null);
          }}
        >
          <div className="kb-lightbox-card">
            <div className="kb-lightbox-head">
              <div>
                <span className="board-asset-axis-tag">{lightboxCard.axis}</span>
                <strong>{lightboxCard.label || lightboxCard.axis}</strong>
              </div>
              <button
                type="button"
                className="kb-dim-icon-btn"
                aria-label={t("Close preview", "关闭预览")}
                onClick={() => setLightboxCard(null)}
              >
                <X size={14} />
              </button>
            </div>
            <div className="kb-lightbox-media">
              <img
                src={demo ? lightboxCard.uri : boardMediaUrl(lightboxCard.uri)}
                alt={lightboxCard.label || lightboxCard.axis}
              />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
