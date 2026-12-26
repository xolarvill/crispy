import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Tooltip from "@radix-ui/react-tooltip";
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Images,
  LoaderCircle,
  Maximize2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Button } from "./ui/button";
import { Field, IconButton } from "./console-controls";
import { AnimatedSelection } from "./polish";
import { useI18n } from "../i18n";
import {
  createInspiration,
  deleteInspiration,
  demoDefaultInspirations,
  extractCategories,
  extractTags,
  fetchInspirations,
  filterInspirations,
  getItemMediaList,
  importInspirationsBundle,
  inspirationExportUrl,
  resetDefaultInspirations,
  resolveInspirationMediaUrl,
  updateInspiration,
  uploadInspirationMedia,
  type InspirationDraft,
  type InspirationItem,
  type InspirationMediaItem,
  type InspirationMediaType,
} from "../inspirations-data";

type EditorState = {
  id: string | null;
  title: string;
  media_items: InspirationMediaItem[];
  draftMediaUrl: string;
  draftMediaType: InspirationMediaType;
  draftPosterUrl: string;
  prompt: string;
  category: string;
  tagsText: string;
  credit_name: string;
  model: string;
  credit_url: string;
  notes: string;
};

function emptyEditor(defaultCategory = ""): EditorState {
  return {
    id: null,
    title: "",
    media_items: [],
    draftMediaUrl: "",
    draftMediaType: "image",
    draftPosterUrl: "",
    prompt: "",
    category: defaultCategory,
    tagsText: "",
    credit_name: "",
    model: "",
    credit_url: "",
    notes: "",
  };
}

function itemToEditor(item: InspirationItem): EditorState {
  return {
    id: item.id,
    title: item.title,
    media_items: getItemMediaList(item),
    draftMediaUrl: "",
    draftMediaType: item.media_type,
    draftPosterUrl: "",
    prompt: item.prompt,
    category: item.category,
    tagsText: item.tags.join(", "),
    credit_name: item.credit_name,
    model: item.model ?? "",
    credit_url: item.credit_url,
    notes: item.notes,
  };
}

function parseTagsInput(raw: string): string[] {
  return raw
    .split(/[,，\n]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function MediaPreviewThumb({
  media,
  title,
  reduced,
}: {
  media: InspirationMediaItem | undefined;
  title: string;
  reduced: boolean;
}) {
  const { t } = useI18n();
  const [broken, setBroken] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const src = resolveInspirationMediaUrl(media?.media_url);
  const poster = resolveInspirationMediaUrl(media?.poster_url);

  useEffect(() => {
    setBroken(false);
  }, [media?.media_url, media?.media_type]);

  if (!media || !src || broken) {
    return (
      <div className="inspiration-media-fallback">
        {media?.media_type === "video" ? <Film size={24} /> : <ImageIcon size={24} />}
        <span>{t("No media preview", "暂无媒体预览")}</span>
      </div>
    );
  }

  if (media.media_type === "video") {
    return (
      <video
        key={media.media_url}
        ref={videoRef}
        src={src}
        poster={poster || undefined}
        muted
        loop
        playsInline
        preload="metadata"
        onError={() => setBroken(true)}
        onMouseEnter={() => {
          if (!reduced) void videoRef.current?.play().catch(() => {});
        }}
        onMouseLeave={() => {
          if (videoRef.current) {
            videoRef.current.pause();
            videoRef.current.currentTime = 0;
          }
        }}
      />
    );
  }

  return (
    <img
      key={media.media_url}
      src={src}
      alt={title}
      loading="lazy"
      onError={() => setBroken(true)}
    />
  );
}

export function InspirationLibrary({
  mode,
  demo,
  notify,
  onPickPrompt,
}: {
  mode: "manage" | "picker";
  demo: boolean;
  notify?: (message: string) => void;
  onPickPrompt?: (item: InspirationItem) => void;
}) {
  const { t, locale } = useI18n();
  const reduced = useReducedMotion() ?? false;
  const searchInputId = useId();
  const categoryListId = useId();

  const [items, setItems] = useState<InspirationItem[]>(() =>
    demo ? demoDefaultInspirations(locale) : [],
  );
  const [loading, setLoading] = useState(!demo);
  const [error, setError] = useState("");
  const [hasCustomizedDefaults, setHasCustomizedDefaults] = useState(false);

  const [category, setCategory] = useState("all");
  const [mediaType, setMediaType] = useState<"all" | InspirationMediaType>("all");
  const [query, setQuery] = useState("");
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [tagsExpanded, setTagsExpanded] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [cardMediaIndex, setCardMediaIndex] = useState<Record<string, number>>({});

  const [lightboxItem, setLightboxItem] = useState<InspirationItem | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState(0);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [editorBusy, setEditorBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [editorError, setEditorError] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const [importingBundle, setImportingBundle] = useState(false);
  const bundleInputRef = useRef<HTMLInputElement>(null);

  const loadLive = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError("");
      try {
        const res = await fetchInspirations(signal);
        setItems(res.items);
        setHasCustomizedDefaults(res.has_customized_defaults);
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setError((err as Error).message);
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (demo) {
      setItems(demoDefaultInspirations(locale));
      setHasCustomizedDefaults(false);
      setLoading(false);
      setError("");
      return;
    }
    const controller = new AbortController();
    void loadLive(controller.signal);
    return () => controller.abort();
  }, [demo, locale, loadLive]);

  useEffect(() => {
    if (mode !== "manage") return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        document.getElementById(searchInputId)?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, searchInputId]);

  useEffect(() => {
    if (!copiedId) return;
    const timer = window.setTimeout(() => setCopiedId(null), 1800);
    return () => window.clearTimeout(timer);
  }, [copiedId]);

  const categories = useMemo(() => extractCategories(items), [items]);
  const allTags = useMemo(() => extractTags(items), [items]);

  const toggleTag = useCallback((tag: string) => {
    const key = tag.trim().toLowerCase();
    if (!key) return;
    setSelectedTags((prev) =>
      prev.some((existing) => existing.toLowerCase() === key)
        ? prev.filter((existing) => existing.toLowerCase() !== key)
        : [...prev, tag.trim()],
    );
  }, []);

  const quickTags = useMemo(() => {
    const selectedKeys = new Set(selectedTags.map((tag) => tag.toLowerCase()));
    const q = query.trim().toLowerCase();
    const matched = q
      ? allTags.filter(
          (entry) =>
            entry.tag.toLowerCase().includes(q) || selectedKeys.has(entry.tag.toLowerCase()),
        )
      : allTags;
    return [...matched].sort((a, b) => {
      const aSelected = selectedKeys.has(a.tag.toLowerCase()) ? 1 : 0;
      const bSelected = selectedKeys.has(b.tag.toLowerCase()) ? 1 : 0;
      return bSelected - aSelected || b.count - a.count || a.tag.localeCompare(b.tag);
    });
  }, [allTags, query, selectedTags]);

  const COLLAPSED_TAG_LIMIT = 10;
  const visibleTagLimit = Math.max(COLLAPSED_TAG_LIMIT, selectedTags.length);
  const visibleQuickTags = tagsExpanded ? quickTags : quickTags.slice(0, visibleTagLimit);
  const hiddenTagCount = Math.max(0, quickTags.length - visibleQuickTags.length);

  useEffect(() => {
    if (category !== "all" && !categories.includes(category)) {
      setCategory("all");
    }
  }, [categories, category]);

  const visibleItems = useMemo(
    () => filterInspirations(items, { category, mediaType, query, tags: selectedTags }),
    [items, category, mediaType, query, selectedTags],
  );

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    let visibleTotal = 0;
    for (const item of items) {
      if (item.is_hidden) continue;
      visibleTotal += 1;
      counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
    }
    return { counts, visibleTotal };
  }, [items]);

  async function copyPrompt(item: InspirationItem) {
    try {
      await navigator.clipboard.writeText(item.prompt);
      setCopiedId(item.id);
      notify?.(t("Prompt copied", "已复制提示词"));
    } catch {
      notify?.(t("Copy failed — open detail to select text", "复制失败，请打开详情手动复制"));
    }
  }

  function openCreateModal() {
    setEditorError("");
    setEditor(emptyEditor(category !== "all" ? category : categories[0] || ""));
  }

  function openEditModal(item: InspirationItem) {
    setEditorError("");
    setEditor(itemToEditor(item));
  }

  const lightboxMedia = useMemo(
    () => (lightboxItem ? getItemMediaList(lightboxItem) : []),
    [lightboxItem],
  );

  const stepLightbox = useCallback(
    (delta: number) => {
      if (!lightboxItem || lightboxMedia.length <= 1) return;
      const next = (lightboxIndex + delta + lightboxMedia.length) % lightboxMedia.length;
      setLightboxIndex(next);
      setCardMediaIndex((prev) => ({ ...prev, [lightboxItem.id]: next }));
    },
    [lightboxItem, lightboxIndex, lightboxMedia.length],
  );

  useEffect(() => {
    if (!lightboxItem || lightboxMedia.length <= 1) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        stepLightbox(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        stepLightbox(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxItem, lightboxMedia.length, stepLightbox]);

  async function handleFilesUpload(fileList: FileList | null) {
    if (!fileList || !fileList.length || !editor) return;
    const selectedFiles = Array.from(fileList);
    setEditorError("");

    if (demo) {
      const added: InspirationMediaItem[] = selectedFiles.map((file) => ({
        media_type: file.type.startsWith("video/") ? "video" : "image",
        media_url: URL.createObjectURL(file),
        poster_url: "",
      }));
      setEditor((prev) =>
        prev
          ? {
              ...prev,
              media_items: [...prev.media_items, ...added].slice(0, 20),
              title: prev.title || selectedFiles[0].name.replace(/\.[^.]+$/, ""),
            }
          : prev,
      );
      return;
    }

    setUploading(true);
    try {
      const uploaded: InspirationMediaItem[] = [];
      for (const file of selectedFiles) {
        const result = await uploadInspirationMedia(file);
        uploaded.push({
          media_type: result.media_type,
          media_url: result.media_url,
          poster_url: "",
        });
      }
      setEditor((prev) =>
        prev
          ? {
              ...prev,
              media_items: [...prev.media_items, ...uploaded].slice(0, 20),
              title: prev.title || selectedFiles[0].name.replace(/\.[^.]+$/, ""),
            }
          : prev,
      );
    } catch (err) {
      setEditorError((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  function appendDraftMediaUrl() {
    if (!editor) return;
    const cleanUrl = editor.draftMediaUrl.trim();
    if (!cleanUrl) return;
    const nextItem: InspirationMediaItem = {
      media_type: editor.draftMediaType,
      media_url: cleanUrl,
      poster_url: editor.draftMediaType === "video" ? editor.draftPosterUrl.trim() : "",
    };
    setEditor((prev) => {
      if (!prev) return prev;
      const exists = prev.media_items.some(
        (m) => m.media_type === nextItem.media_type && m.media_url === nextItem.media_url,
      );
      return {
        ...prev,
        media_items: exists ? prev.media_items : [...prev.media_items, nextItem].slice(0, 20),
        draftMediaUrl: "",
        draftPosterUrl: "",
      };
    });
  }

  async function handleSaveEditor(event: FormEvent) {
    event.preventDefault();
    if (!editor || editorBusy) return;
    const pendingUrl = editor.draftMediaUrl.trim();
    let mediaItems = [...editor.media_items];
    if (pendingUrl) {
      const candidate: InspirationMediaItem = {
        media_type: editor.draftMediaType,
        media_url: pendingUrl,
        poster_url: editor.draftMediaType === "video" ? editor.draftPosterUrl.trim() : "",
      };
      if (
        !mediaItems.some(
          (m) => m.media_type === candidate.media_type && m.media_url === candidate.media_url,
        )
      ) {
        mediaItems = [...mediaItems, candidate].slice(0, 20);
      }
    }
    const primary = mediaItems[0];
    const draft: InspirationDraft = {
      title: editor.title.trim(),
      media_type: primary?.media_type ?? editor.draftMediaType ?? "image",
      media_url: primary?.media_url ?? "",
      poster_url: primary?.poster_url ?? "",
      media_items: mediaItems,
      prompt: editor.prompt.trim(),
      category: editor.category.trim() || t("General", "未分类"),
      tags: parseTagsInput(editor.tagsText),
      credit_name: editor.credit_name.trim(),
      model: editor.model.trim(),
      credit_url: editor.credit_url.trim(),
      notes: editor.notes.trim(),
    };
    if (!draft.title) {
      setEditorError(t("Title is required", "标题为必填项"));
      return;
    }

    if (demo) {
      const now = new Date().toISOString();
      if (editor.id) {
        setItems((prev) =>
          prev.map((row) =>
            row.id === editor.id
              ? {
                  ...row,
                  ...draft,
                  media_count: draft.media_items.length,
                  is_customized: row.is_default ? true : row.is_customized,
                  updated_at: now,
                }
              : row,
          ),
        );
        if (items.some((row) => row.id === editor.id && row.is_default)) {
          setHasCustomizedDefaults(true);
        }
      } else {
        const created: InspirationItem = {
          id: `demo-custom-${Date.now()}`,
          seed_key: null,
          is_default: false,
          is_customized: false,
          is_hidden: false,
          sort_order: 100,
          created_at: now,
          updated_at: now,
          media_count: draft.media_items.length,
          ...draft,
        };
        setItems((prev) => [created, ...prev]);
      }
      setEditor(null);
      notify?.(t("Inspiration saved (demo)", "已保存灵感（演示模式）"));
      return;
    }

    setEditorBusy(true);
    setEditorError("");
    try {
      if (editor.id) {
        await updateInspiration(editor.id, draft);
        notify?.(t("Inspiration updated", "灵感已更新"));
      } else {
        await createInspiration(draft);
        notify?.(t("Inspiration added", "已添加到灵感库"));
      }
      setEditor(null);
      await loadLive();
    } catch (err) {
      setEditorError((err as Error).message);
    } finally {
      setEditorBusy(false);
    }
  }

  async function handleDelete(item: InspirationItem) {
    if (demo) {
      setItems((prev) =>
        item.is_default
          ? prev.map((row) =>
              row.id === item.id
                ? { ...row, is_hidden: true, is_customized: true }
                : row,
            )
          : prev.filter((row) => row.id !== item.id),
      );
      if (item.is_default) setHasCustomizedDefaults(true);
      if (lightboxItem?.id === item.id) setLightboxItem(null);
      notify?.(
        item.is_default
          ? t("Default item hidden", "已隐藏该默认素材")
          : t("Inspiration deleted", "已删除素材"),
      );
      return;
    }
    try {
      await deleteInspiration(item.id);
      if (lightboxItem?.id === item.id) setLightboxItem(null);
      await loadLive();
      notify?.(
        item.is_default
          ? t("Default item hidden — reset defaults to restore", "已隐藏默认素材，可随时恢复默认")
          : t("Inspiration deleted", "已删除素材"),
      );
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleResetDefaults() {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setConfirmReset(false);
    if (demo) {
      const defaults = demoDefaultInspirations(locale);
      setItems((prev) => [
        ...defaults,
        ...prev.filter((row) => !row.is_default),
      ]);
      setHasCustomizedDefaults(false);
      notify?.(t("Default inspirations restored", "已恢复默认灵感库"));
      return;
    }
    try {
      const res = await resetDefaultInspirations();
      setItems(res.items);
      setHasCustomizedDefaults(res.has_customized_defaults);
      notify?.(t("Default inspirations restored", "已恢复默认灵感库"));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleImportBundleFile(file: File | undefined) {
    if (!file || demo || importingBundle) return;
    setImportingBundle(true);
    setError("");
    try {
      const res = await importInspirationsBundle(file, "update_newer");
      await loadLive();
      const s = res.summary;
      notify?.(
        t(
          `Imported: +${s.created_count} new, ${s.updated_count} updated, ${s.skipped_count} skipped`,
          `导入完成：新增 ${s.created_count}，更新 ${s.updated_count}，跳过 ${s.skipped_count}`,
        ),
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setImportingBundle(false);
      if (bundleInputRef.current) bundleInputRef.current.value = "";
    }
  }

  function handleExportBundle() {
    if (demo) return;
    const link = document.createElement("a");
    link.href = inspirationExportUrl();
    link.download = "crispy-inspirations.zip";
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  const editorPreviewMedia = editor ? editor.media_items[0] : undefined;
  const activeLightboxMedia = lightboxMedia[lightboxIndex] ?? lightboxMedia[0];
  const cardMotion = reduced
    ? {}
    : {
        layout: true,
        initial: { opacity: 0, y: 8, scale: 0.985 },
        animate: { opacity: 1, y: 0, scale: 1 },
        exit: { opacity: 0, y: -6, scale: 0.985 },
        transition: { duration: 0.18, ease: [0.22, 1, 0.36, 1] as const },
      };

  return (
    <div
      className={`inspiration-library ${
        mode === "picker" ? "inspiration-library-picker" : "inspiration-library-manage"
      }`}
    >
      {error && (
        <div className="alert" role="alert">
          <span>{error}</span>
          <Button variant="outline" onClick={() => void loadLive()}>
            <RefreshCw size={14} />
            {t("Retry", "重试")}
          </Button>
        </div>
      )}

      <div className="inspiration-controls">
        <div
          className="inspiration-category-bar"
          role="tablist"
          aria-label={t("Inspiration categories", "灵感分类")}
        >
          <AnimatedSelection active={category}>
            <button
              type="button"
              data-selection-id="all"
              className={category === "all" ? "active" : ""}
              aria-pressed={category === "all"}
              onClick={() => setCategory("all")}
            >
              {t("All", "全部")}
              <span>{categoryCounts.visibleTotal}</span>
            </button>
            {categories.map((cat) => (
              <button
                type="button"
                key={cat}
                data-selection-id={cat}
                className={category === cat ? "active" : ""}
                aria-pressed={category === cat}
                onClick={() => setCategory(cat)}
              >
                {cat}
                <span>{categoryCounts.counts.get(cat) ?? 0}</span>
              </button>
            ))}
          </AnimatedSelection>
        </div>

        {mode === "manage" && (
          <div className="inspiration-header-actions">
            {!demo && (
              <>
                <input
                  ref={bundleInputRef}
                  type="file"
                  accept=".zip,application/zip"
                  style={{ display: "none" }}
                  onChange={(event) => void handleImportBundleFile(event.target.files?.[0])}
                />
                <Button
                  variant="outline"
                  onClick={handleExportBundle}
                  title={t("Export portable .zip bundle", "导出跨设备 .zip 灵感包")}
                >
                  <Download size={14} />
                  {t("Export", "导出")}
                </Button>
                <Button
                  variant="outline"
                  disabled={importingBundle}
                  onClick={() => bundleInputRef.current?.click()}
                  title={t("Import portable .zip bundle", "导入跨设备 .zip 灵感包")}
                >
                  {importingBundle ? (
                    <LoaderCircle size={14} className="spin" />
                  ) : (
                    <Upload size={14} />
                  )}
                  {t("Import", "导入")}
                </Button>
              </>
            )}
            {hasCustomizedDefaults && (
              <Button
                variant="outline"
                onClick={() => void handleResetDefaults()}
                onBlur={() => setConfirmReset(false)}
              >
                <RotateCcw size={14} />
                {confirmReset
                  ? t("Click again to confirm reset", "再次点击确认恢复默认")
                  : t("Reset defaults", "恢复默认")}
              </Button>
            )}
            <Button onClick={openCreateModal}>
              <Plus size={14} />
              {t("Add inspiration", "新增素材")}
            </Button>
          </div>
        )}
      </div>

      <section className="surface inspiration-surface" aria-busy={loading}>
        <div className="inspiration-toolbar">
          <div className="inspiration-search-box">
            <Search size={16} />
            {selectedTags.map((tag) => (
              <span key={tag} className="inspiration-active-tag">
                #{tag}
                <button
                  type="button"
                  aria-label={t(`Remove tag ${tag}`, `移除标签 ${tag}`)}
                  onClick={() => toggleTag(tag)}
                >
                  <X size={11} />
                </button>
              </span>
            ))}
            <input
              id={searchInputId}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Backspace" && !query && selectedTags.length > 0) {
                  setSelectedTags((prev) => prev.slice(0, -1));
                }
              }}
              placeholder={
                selectedTags.length > 0
                  ? t("Filter further or press Backspace…", "继续输入关键词，或按退格清除标签…")
                  : t(
                      "Search title, prompt, tags, credit or notes",
                      "快速查找标题、提示词、标签、出处或备注",
                    )
              }
              aria-label={t("Search inspirations", "搜索灵感库")}
            />
            {query || selectedTags.length > 0 ? (
              <button
                type="button"
                className="inspiration-search-clear"
                aria-label={t("Clear search and tags", "清空搜索与标签")}
                onClick={() => {
                  setQuery("");
                  setSelectedTags([]);
                }}
              >
                <X size={14} />
              </button>
            ) : (
              mode === "manage" && <kbd>⌘ K</kbd>
            )}
          </div>

          <div className="toolbar-right">
            <div
              className="inspiration-media-filter"
              role="group"
              aria-label={t("Media type", "媒体类型")}
            >
              <AnimatedSelection active={mediaType}>
                <button
                  type="button"
                  data-selection-id="all"
                  className={mediaType === "all" ? "active" : ""}
                  aria-pressed={mediaType === "all"}
                  onClick={() => setMediaType("all")}
                >
                  {t("All", "全部")}
                </button>
                <button
                  type="button"
                  data-selection-id="image"
                  className={mediaType === "image" ? "active" : ""}
                  aria-pressed={mediaType === "image"}
                  onClick={() => setMediaType("image")}
                >
                  <ImageIcon size={13} />
                  {t("Image", "图片")}
                </button>
                <button
                  type="button"
                  data-selection-id="video"
                  className={mediaType === "video" ? "active" : ""}
                  aria-pressed={mediaType === "video"}
                  onClick={() => setMediaType("video")}
                >
                  <Film size={13} />
                  {t("Video", "视频")}
                </button>
              </AnimatedSelection>
            </div>

            {!demo && (
              <IconButton
                icon={RefreshCw}
                label={t("Refresh inspirations", "刷新灵感库")}
                disabled={loading}
                onClick={() => void loadLive()}
              />
            )}
          </div>
        </div>

        {quickTags.length > 0 && (
          <div
            className={`inspiration-quick-tags${tagsExpanded ? " is-expanded" : ""}`}
            role="group"
            aria-label={t("Quick tag filters", "标签快速筛选")}
          >
            <span className="inspiration-quick-tags-label">
              <Tag size={12} />
              {t("Tags:", "标签：")}
            </span>
            {visibleQuickTags.map(({ tag, count }) => {
              const active = selectedTags.some(
                (selected) => selected.toLowerCase() === tag.toLowerCase(),
              );
              return (
                <button
                  key={tag}
                  type="button"
                  className={`inspiration-quick-tag ${active ? "active" : ""}`}
                  aria-pressed={active}
                  onClick={() => toggleTag(tag)}
                >
                  #{tag}
                  <span>{count}</span>
                </button>
              );
            })}
            {hiddenTagCount > 0 && (
              <button
                type="button"
                className="inspiration-quick-tag-toggle"
                aria-expanded={false}
                onClick={() => setTagsExpanded(true)}
              >
                {t(`+${hiddenTagCount} more`, `+${hiddenTagCount} 更多标签`)}
              </button>
            )}
            {tagsExpanded && quickTags.length > visibleTagLimit && (
              <button
                type="button"
                className="inspiration-quick-tag-toggle"
                aria-expanded={true}
                onClick={() => setTagsExpanded(false)}
              >
                {t("Show less", "收起标签")}
              </button>
            )}
          </div>
        )}

        {loading && !items.length ? (
          <div className="inspiration-empty">
            <LoaderCircle size={20} className="spin" />
            <p>{t("Loading inspirations…", "正在加载灵感库…")}</p>
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="inspiration-empty">
            <Sparkles size={22} />
            <p>{t("No matching inspirations", "没有找到匹配的素材")}</p>
            <small>
              {query || category !== "all" || mediaType !== "all" || selectedTags.length > 0
                ? t("Try clearing your search, tags, or category filter.", "试试清空搜索关键词、标签或切换分类筛选。")
                : t("Add your first image or video prompt reference.", "点击上方“新增素材”，收藏你的第一条媒体与提示词灵感。")}
            </small>
            {(query || category !== "all" || mediaType !== "all" || selectedTags.length > 0) && (
              <Button
                variant="outline"
                onClick={() => {
                  setQuery("");
                  setSelectedTags([]);
                  setCategory("all");
                  setMediaType("all");
                }}
              >
                {t("Reset filters", "重置筛选")}
              </Button>
            )}
          </div>
        ) : (
          <div className="inspiration-grid">
            <AnimatePresence mode="popLayout" initial={false}>
              {visibleItems.map((item) => {
                const isCopied = copiedId === item.id;
                const hasPrompt = Boolean(item.prompt.trim());
                const mediaList = getItemMediaList(item);
                const rawSlideIdx = cardMediaIndex[item.id] ?? 0;
                const activeIdx = mediaList.length > 0 ? Math.min(rawSlideIdx, mediaList.length - 1) : 0;
                const activeMedia = mediaList[activeIdx];
                const copyLabel = isCopied
                  ? t("Copied", "已复制")
                  : t("Copy prompt", "复制 Prompt");
                const setSlide = (nextIdx: number) => {
                  if (mediaList.length <= 1) return;
                  const wrapped = (nextIdx + mediaList.length) % mediaList.length;
                  setCardMediaIndex((prev) => ({ ...prev, [item.id]: wrapped }));
                };
                return (
                  <motion.article
                    key={item.id}
                    className="inspiration-card"
                    {...cardMotion}
                  >
                    {/* Top: Media display (single or multi-asset switcher, contain without crop) */}
                    <div className="inspiration-card-media-wrap">
                      <button
                        type="button"
                        className="inspiration-card-media"
                        onClick={() => {
                          setLightboxIndex(activeIdx);
                          setLightboxItem(item);
                        }}
                        aria-label={t(`Preview ${item.title}`, `预览 ${item.title}`)}
                      >
                        <MediaPreviewThumb
                          media={activeMedia}
                          title={item.title}
                          reduced={reduced}
                        />
                        {activeMedia?.media_type === "video" && (
                          <span className="inspiration-media-badge">
                            <Film size={11} />
                            {t("Video", "视频")}
                          </span>
                        )}
                        {mediaList.length > 1 && (
                          <span className="inspiration-media-count">
                            <Images size={11} />
                            {activeIdx + 1} / {mediaList.length}
                          </span>
                        )}
                        <span className="inspiration-media-expand" aria-hidden="true">
                          <Maximize2 size={13} />
                        </span>
                      </button>

                      {mediaList.length > 1 && (
                        <>
                          <button
                            type="button"
                            className="inspiration-media-nav prev"
                            aria-label={t("Previous media", "上一张素材")}
                            onClick={(event) => {
                              event.stopPropagation();
                              setSlide(activeIdx - 1);
                            }}
                          >
                            <ChevronLeft size={15} />
                          </button>
                          <button
                            type="button"
                            className="inspiration-media-nav next"
                            aria-label={t("Next media", "下一张素材")}
                            onClick={(event) => {
                              event.stopPropagation();
                              setSlide(activeIdx + 1);
                            }}
                          >
                            <ChevronRight size={15} />
                          </button>
                          <div
                            className="inspiration-media-dots"
                            role="group"
                            aria-label={t("Select media slide", "切换素材")}
                          >
                            {mediaList.map((entry, idx) => (
                              <button
                                key={`${entry.media_url}-${idx}`}
                                type="button"
                                className={idx === activeIdx ? "active" : ""}
                                aria-label={t(`Media ${idx + 1}`, `第 ${idx + 1} 个素材`)}
                                aria-pressed={idx === activeIdx}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setSlide(idx);
                                }}
                              />
                            ))}
                          </div>
                        </>
                      )}
                    </div>

                    {/* Middle: Title + Prompt + bottom-right compact Copy icon (or prompt-free visual state) */}
                    <div className="inspiration-card-prompt-section">
                      <div className="inspiration-card-head">
                        <span className="inspiration-card-title" title={item.title}>
                          {item.title}
                        </span>
                        {item.is_default && (
                          <span className="inspiration-source-pill">
                            {item.is_customized
                              ? t("Edited default", "已改默认")
                              : t("Default", "内置")}
                          </span>
                        )}
                      </div>

                      {hasPrompt ? (
                        <div className="inspiration-prompt-box">
                          <p className="inspiration-prompt-text" title={item.prompt}>
                            {item.prompt}
                          </p>
                          <Tooltip.Root>
                            <Tooltip.Trigger asChild>
                              <button
                                type="button"
                                className={`inspiration-prompt-copy ${isCopied ? "copied" : ""}`}
                                aria-label={copyLabel}
                                onClick={() => void copyPrompt(item)}
                              >
                                {isCopied ? <Check size={13} /> : <Copy size={13} />}
                              </button>
                            </Tooltip.Trigger>
                            <Tooltip.Portal>
                              <Tooltip.Content className="tooltip" sideOffset={6}>
                                {copyLabel}
                                <Tooltip.Arrow />
                              </Tooltip.Content>
                            </Tooltip.Portal>
                          </Tooltip.Root>
                        </div>
                      ) : (
                        <div className="inspiration-prompt-empty">
                          <span>{t("Visual reference · no prompt yet", "纯视觉参考 · 暂无 Prompt")}</span>
                          {mode === "manage" && (
                            <button
                              type="button"
                              className="inspiration-prompt-add-btn"
                              onClick={() => openEditModal(item)}
                            >
                              <Plus size={12} />
                              {t("Add prompt", "补充 Prompt")}
                            </button>
                          )}
                        </div>
                      )}

                      {mode === "picker" && onPickPrompt && (
                        <div className="inspiration-card-actions">
                          <Button
                            disabled={!hasPrompt}
                            variant={hasPrompt ? "default" : "outline"}
                            onClick={() => hasPrompt && onPickPrompt(item)}
                          >
                            <Sparkles size={13} />
                            {hasPrompt
                              ? t("Use prompt", "选用提示词")
                              : t("No prompt yet", "暂无可填入的提示词")}
                          </Button>
                        </div>
                      )}
                    </div>

                    {/* Bottom: Metadata — Category, Single-line Tags (+N), Credits, Manage actions */}
                    <footer className="inspiration-card-footer">
                      <div className="inspiration-tag-row">
                        <span className="inspiration-category-chip">{item.category}</span>
                        {item.tags.slice(0, 2).map((tag) => {
                          const isTagSelected = selectedTags.some(
                            (selected) => selected.toLowerCase() === tag.toLowerCase(),
                          );
                          return (
                            <button
                              key={tag}
                              type="button"
                              className={`inspiration-tag-chip ${isTagSelected ? "active" : ""}`}
                              aria-pressed={isTagSelected}
                              onClick={() => toggleTag(tag)}
                            >
                              #{tag}
                            </button>
                          );
                        })}
                        {item.tags.length > 2 && (
                          <span
                            className="inspiration-tag-more"
                            title={item.tags.slice(2).map((tag) => `#${tag}`).join(" ")}
                          >
                            +{item.tags.length - 2}
                          </span>
                        )}
                        {item.model && (
                          <span
                            className="inspiration-model-chip"
                            title={`${t("Model: ", "模型：")}${item.model}`}
                          >
                            {item.model}
                          </span>
                        )}
                      </div>
                      <div className="inspiration-meta-row">
                        <div className="inspiration-credit">
                          {item.credit_name || item.credit_url ? (
                            item.credit_url ? (
                              <a
                                href={item.credit_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={item.credit_url}
                              >
                                <ExternalLink size={11} style={{ flexShrink: 0 }} />
                                <span className="inspiration-credit-text">
                                  {item.credit_name || item.credit_url}
                                </span>
                              </a>
                            ) : (
                              <span>
                                {t("Credit: ", "出处：")}
                                {item.credit_name}
                              </span>
                            )
                          ) : (
                            <span>{t("No credit noted", "未标注出处")}</span>
                          )}
                        </div>

                        {mode === "manage" && (
                          <div className="inspiration-manage-buttons">
                            <IconButton
                              icon={Pencil}
                              label={t(`Edit ${item.title}`, `编辑 ${item.title}`)}
                              onClick={() => openEditModal(item)}
                            />
                            <IconButton
                              icon={Trash2}
                              label={
                                item.is_default
                                  ? t(`Hide ${item.title}`, `隐藏 ${item.title}`)
                                  : t(`Delete ${item.title}`, `删除 ${item.title}`)
                              }
                              onClick={() => void handleDelete(item)}
                            />
                          </div>
                        )}
                      </div>
                    </footer>
                  </motion.article>
                );
              })}
            </AnimatePresence>
          </div>
        )}
      </section>

      {/* Lightbox detail modal */}
      <Dialog.Root
        open={Boolean(lightboxItem)}
        onOpenChange={(open) => {
          if (!open) setLightboxItem(null);
        }}
      >
        <AnimatePresence>
          {lightboxItem && (
            <Dialog.Portal forceMount>
              <Dialog.Overlay asChild>
                <motion.div
                  className="inspiration-dialog-overlay"
                  initial={reduced ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={reduced ? { opacity: 0 } : { opacity: 0 }}
                  transition={{ duration: reduced ? 0 : 0.16 }}
                />
              </Dialog.Overlay>
              <div className="inspiration-modal-shell">
                <Dialog.Content asChild>
                  <motion.div
                    className="inspiration-lightbox"
                    initial={reduced ? false : { opacity: 0, scale: 0.97, y: 8 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 8 }}
                    transition={{ duration: reduced ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <div className="inspiration-modal-head">
                      <div>
                        <Dialog.Title className="inspiration-drawer-title">
                          {lightboxItem.title}
                        </Dialog.Title>
                        <Dialog.Description className="inspiration-drawer-desc">
                          {lightboxItem.category}
                          {lightboxItem.credit_name ? ` · ${lightboxItem.credit_name}` : ""}
                          {lightboxItem.model
                            ? ` · ${t("Model: ", "模型：")}${lightboxItem.model}`
                            : ""}
                          {lightboxMedia.length > 1
                            ? ` · ${lightboxIndex + 1} / ${lightboxMedia.length}`
                            : ""}
                        </Dialog.Description>
                      </div>
                      <Dialog.Close asChild>
                        <IconButton icon={X} label={t("Close preview", "关闭预览")} />
                      </Dialog.Close>
                    </div>

                    <div className="inspiration-lightbox-body">
                      <div className="inspiration-lightbox-stage-wrap">
                        <div className="inspiration-lightbox-stage">
                          {activeLightboxMedia &&
                          resolveInspirationMediaUrl(activeLightboxMedia.media_url) ? (
                            activeLightboxMedia.media_type === "video" ? (
                              <video
                                key={activeLightboxMedia.media_url}
                                src={resolveInspirationMediaUrl(activeLightboxMedia.media_url)}
                                poster={
                                  resolveInspirationMediaUrl(activeLightboxMedia.poster_url) ||
                                  undefined
                                }
                                controls
                                autoPlay={!reduced}
                                playsInline
                              />
                            ) : (
                              <img
                                key={activeLightboxMedia.media_url}
                                src={resolveInspirationMediaUrl(activeLightboxMedia.media_url)}
                                alt={`${lightboxItem.title} (${lightboxIndex + 1})`}
                              />
                            )
                          ) : (
                            <div className="inspiration-media-fallback">
                              <ImageIcon size={28} />
                              <span>{t("No media attached", "未附带媒体文件")}</span>
                            </div>
                          )}

                          {lightboxMedia.length > 1 && (
                            <>
                              <button
                                type="button"
                                className="inspiration-media-nav prev"
                                aria-label={t("Previous media", "上一张素材")}
                                onClick={() => stepLightbox(-1)}
                              >
                                <ChevronLeft size={16} />
                              </button>
                              <button
                                type="button"
                                className="inspiration-media-nav next"
                                aria-label={t("Next media", "下一张素材")}
                                onClick={() => stepLightbox(1)}
                              >
                                <ChevronRight size={16} />
                              </button>
                            </>
                          )}
                        </div>

                        {lightboxMedia.length > 1 && (
                          <div
                            className="inspiration-lightbox-filmstrip"
                            role="group"
                            aria-label={t("Attached media", "包含素材")}
                          >
                            {lightboxMedia.map((entry, idx) => (
                              <button
                                key={`${entry.media_url}-${idx}`}
                                type="button"
                                className={`inspiration-lightbox-thumb ${idx === lightboxIndex ? "active" : ""}`}
                                aria-label={t(`View media ${idx + 1}`, `查看第 ${idx + 1} 个素材`)}
                                aria-pressed={idx === lightboxIndex}
                                onClick={() => {
                                  setLightboxIndex(idx);
                                  setCardMediaIndex((prev) => ({
                                    ...prev,
                                    [lightboxItem.id]: idx,
                                  }));
                                }}
                              >
                                {entry.media_type === "video" ? (
                                  <>
                                    {entry.poster_url ? (
                                      <img
                                        src={resolveInspirationMediaUrl(entry.poster_url)}
                                        alt=""
                                      />
                                    ) : (
                                      <video
                                        src={resolveInspirationMediaUrl(entry.media_url)}
                                        muted
                                        preload="metadata"
                                      />
                                    )}
                                    <span className="inspiration-lightbox-thumb-badge">
                                      <Film size={9} />
                                    </span>
                                  </>
                                ) : (
                                  <img
                                    src={resolveInspirationMediaUrl(entry.media_url)}
                                    alt=""
                                  />
                                )}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="inspiration-lightbox-info">
                        <div className="inspiration-tag-row">
                          <span className="inspiration-category-chip">
                            {lightboxItem.category}
                          </span>
                          {lightboxItem.tags.map((tag) => (
                            <span key={tag} className="inspiration-tag-chip">
                              #{tag}
                            </span>
                          ))}
                        </div>

                        {lightboxItem.prompt.trim() ? (
                          <div className="inspiration-lightbox-prompt">
                            {lightboxItem.prompt}
                          </div>
                        ) : (
                          <div className="inspiration-prompt-empty">
                            <span>
                              {t(
                                "Visual reference · no prompt yet. Edit anytime to add a summarized prompt.",
                                "纯视觉参考 · 暂无 Prompt，可随时编辑补充总结。",
                              )}
                            </span>
                            {mode === "manage" && (
                              <button
                                type="button"
                                className="inspiration-prompt-add-btn"
                                onClick={() => {
                                  const target = lightboxItem;
                                  setLightboxItem(null);
                                  openEditModal(target);
                                }}
                              >
                                <Plus size={12} />
                                {t("Add prompt", "补充 Prompt")}
                              </button>
                            )}
                          </div>
                        )}

                        {lightboxItem.notes && (
                          <p className="muted">{lightboxItem.notes}</p>
                        )}

                        <div className="inspiration-credit">
                          {lightboxItem.credit_url ? (
                            <a
                              href={lightboxItem.credit_url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <ExternalLink size={12} style={{ display: "inline", marginRight: 5 }} />
                              {lightboxItem.credit_name || lightboxItem.credit_url}
                            </a>
                          ) : (
                            <span>
                              {lightboxItem.credit_name
                                ? `${t("Credit: ", "出处：")}${lightboxItem.credit_name}`
                                : t("No credit noted", "未标注出处")}
                            </span>
                          )}
                          {lightboxItem.model && (
                            <span>{`${t("Model: ", "模型：")}${lightboxItem.model}`}</span>
                          )}
                        </div>

                        {Boolean(lightboxItem.prompt.trim()) && (
                          <div className="inspiration-card-actions">
                            {mode === "picker" && onPickPrompt && (
                              <Button
                                onClick={() => {
                                  const picked = lightboxItem;
                                  setLightboxItem(null);
                                  onPickPrompt(picked);
                                }}
                              >
                                <Sparkles size={14} />
                                {t("Use prompt", "选用提示词")}
                              </Button>
                            )}
                            <Button
                              variant={mode === "picker" ? "outline" : "default"}
                              onClick={() => void copyPrompt(lightboxItem)}
                            >
                              {copiedId === lightboxItem.id ? (
                                <Check size={14} />
                              ) : (
                                <Copy size={14} />
                              )}
                              {copiedId === lightboxItem.id
                                ? t("Copied", "已复制")
                                : t("Copy prompt", "复制 Prompt")}
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  </motion.div>
                </Dialog.Content>
              </div>
            </Dialog.Portal>
          )}
        </AnimatePresence>
      </Dialog.Root>

      {/* Saver Create / Edit Modal */}
      <Dialog.Root
        open={Boolean(editor)}
        onOpenChange={(open) => {
          if (!open && !editorBusy) setEditor(null);
        }}
      >
        <AnimatePresence>
          {editor && (
            <Dialog.Portal forceMount>
              <Dialog.Overlay asChild>
                <motion.div
                  className="inspiration-dialog-overlay"
                  initial={reduced ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={reduced ? { opacity: 0 } : { opacity: 0 }}
                  transition={{ duration: reduced ? 0 : 0.16 }}
                />
              </Dialog.Overlay>
              <div className="inspiration-modal-shell">
                <Dialog.Content asChild>
                  <motion.div
                    className="inspiration-editor-dialog"
                    initial={reduced ? false : { opacity: 0, scale: 0.97, y: 8 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 8 }}
                    transition={{ duration: reduced ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <div className="inspiration-modal-head">
                      <div>
                        <Dialog.Title className="inspiration-drawer-title">
                          {editor.id
                            ? t("Edit inspiration", "编辑灵感素材")
                            : t("Save new inspiration", "保存新灵感")}
                        </Dialog.Title>
                        <Dialog.Description className="inspiration-drawer-desc">
                          {t(
                            "Media on top, reusable prompt in the middle, credits and tags below.",
                            "上方媒体素材，中间提示词，下方出处、标签与备注。",
                          )}
                        </Dialog.Description>
                      </div>
                      <Dialog.Close asChild>
                        <IconButton
                          icon={X}
                          label={t("Close editor", "关闭编辑")}
                          disabled={editorBusy}
                        />
                      </Dialog.Close>
                    </div>

                    <form className="inspiration-editor-form" onSubmit={handleSaveEditor}>
                      {editorError && (
                        <div className="alert" role="alert">
                          <span>{editorError}</span>
                        </div>
                      )}

                      <div className="inspiration-editor-media-bar">
                        <div className="inspiration-editor-preview">
                          {editorPreviewMedia &&
                          resolveInspirationMediaUrl(editorPreviewMedia.media_url) ? (
                            editorPreviewMedia.media_type === "video" ? (
                              <video
                                src={resolveInspirationMediaUrl(editorPreviewMedia.media_url)}
                                poster={
                                  resolveInspirationMediaUrl(editorPreviewMedia.poster_url) ||
                                  undefined
                                }
                                muted
                                loop
                                playsInline
                                controls
                              />
                            ) : (
                              <img
                                src={resolveInspirationMediaUrl(editorPreviewMedia.media_url)}
                                alt={editor.title || "preview"}
                              />
                            )
                          ) : (
                            <span>{t("Cover preview", "封面预览")}</span>
                          )}
                        </div>

                        <div style={{ display: "grid", gap: 10 }}>
                          <div className="inspiration-upload-row">
                            <label className="inspiration-upload-button">
                              {uploading ? (
                                <LoaderCircle size={14} className="spin" />
                              ) : (
                                <Upload size={14} />
                              )}
                              <span>
                                {uploading
                                  ? t("Uploading…", "正在上传…")
                                  : t(
                                      "Upload images / videos (multi-select)",
                                      "上传本地图片 / 视频（可多选）",
                                    )}
                              </span>
                              <input
                                type="file"
                                multiple
                                accept="image/png,image/jpeg,image/webp,image/gif,image/avif,video/mp4,video/quicktime,video/webm,video/x-m4v"
                                disabled={uploading || editorBusy}
                                onChange={(event) => {
                                  void handleFilesUpload(event.target.files);
                                  event.target.value = "";
                                }}
                              />
                            </label>
                            <span className="muted">
                              {t(
                                `${editor.media_items.length} / 20 attached`,
                                `已添加 ${editor.media_items.length} / 20 个素材`,
                              )}
                            </span>
                          </div>

                          <div className="inspiration-editor-url-add">
                            <Field label={t("Add media URL", "添加媒体链接")}>
                              <input
                                type="text"
                                value={editor.draftMediaUrl}
                                onChange={(event) =>
                                  setEditor((prev) =>
                                    prev ? { ...prev, draftMediaUrl: event.target.value } : prev,
                                  )
                                }
                                onKeyDown={(event) => {
                                  if (event.key === "Enter" && editor.draftMediaUrl.trim()) {
                                    event.preventDefault();
                                    appendDraftMediaUrl();
                                  }
                                }}
                                placeholder={t(
                                  "https://... paste URL and click Add",
                                  "粘贴图片/视频 URL 后点右侧添加",
                                )}
                              />
                            </Field>

                            <select
                              aria-label={t("Media type", "媒体类型")}
                              value={editor.draftMediaType}
                              onChange={(event) =>
                                setEditor((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        draftMediaType: event.target.value as InspirationMediaType,
                                      }
                                    : prev,
                                )
                              }
                              style={{
                                border: "1px solid var(--border)",
                                borderRadius: 8,
                                padding: "8px 10px",
                                background: "#fff",
                                fontSize: 12,
                              }}
                            >
                              <option value="image">{t("Image", "图片")}</option>
                              <option value="video">{t("Video", "视频")}</option>
                            </select>

                            <Button
                              type="button"
                              variant="outline"
                              disabled={!editor.draftMediaUrl.trim()}
                              onClick={appendDraftMediaUrl}
                            >
                              <Plus size={14} />
                              {t("Add", "添加")}
                            </Button>
                          </div>

                          {editor.draftMediaType === "video" && (
                            <Field label={t("Video poster URL (optional)", "视频封面链接（可选）")}>
                              <input
                                type="text"
                                value={editor.draftPosterUrl}
                                onChange={(event) =>
                                  setEditor((prev) =>
                                    prev ? { ...prev, draftPosterUrl: event.target.value } : prev,
                                  )
                                }
                                placeholder="https://..."
                              />
                            </Field>
                          )}
                        </div>
                      </div>

                      {editor.media_items.length > 0 && (
                        <div className="inspiration-editor-media-list">
                          {editor.media_items.map((media, idx) => (
                            <div
                              key={`${media.media_url}-${idx}`}
                              className={`inspiration-editor-media-tile ${idx === 0 ? "cover" : ""}`}
                            >
                              <div className="inspiration-editor-media-tile-box">
                                {media.media_type === "video" ? (
                                  <video
                                    src={resolveInspirationMediaUrl(media.media_url)}
                                    poster={
                                      resolveInspirationMediaUrl(media.poster_url) || undefined
                                    }
                                    muted
                                    preload="metadata"
                                  />
                                ) : (
                                  <img
                                    src={resolveInspirationMediaUrl(media.media_url)}
                                    alt={`media-${idx + 1}`}
                                  />
                                )}
                                {idx === 0 && (
                                  <span className="inspiration-editor-cover-pill">
                                    {t("Cover", "封面")}
                                  </span>
                                )}
                              </div>
                              <div className="inspiration-editor-tile-actions">
                                {idx > 0 ? (
                                  <button
                                    type="button"
                                    title={t("Move left / set earlier", "前移")}
                                    aria-label={t("Move left", "前移")}
                                    onClick={() =>
                                      setEditor((prev) => {
                                        if (!prev) return prev;
                                        const next = [...prev.media_items];
                                        [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                                        return { ...prev, media_items: next };
                                      })
                                    }
                                  >
                                    <ArrowLeft size={11} />
                                  </button>
                                ) : (
                                  <span className="muted" style={{ fontSize: 10 }}>
                                    #1
                                  </span>
                                )}
                                <button
                                  type="button"
                                  title={t("Remove media", "移除")}
                                  aria-label={t("Remove media", "移除")}
                                  onClick={() =>
                                    setEditor((prev) =>
                                      prev
                                        ? {
                                            ...prev,
                                            media_items: prev.media_items.filter(
                                              (_, i) => i !== idx,
                                            ),
                                          }
                                        : prev,
                                    )
                                  }
                                >
                                  <X size={11} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="inspiration-editor-grid">
                        <Field label={t("Title", "标题")}>
                          <input
                            type="text"
                            required
                            maxLength={160}
                            value={editor.title}
                            onChange={(event) =>
                              setEditor((prev) =>
                                prev ? { ...prev, title: event.target.value } : prev,
                              )
                            }
                            placeholder={t("e.g. Moody ceramic close-up", "例如：暗调陶瓷材质特写")}
                          />
                        </Field>

                        <Field label={t("Category", "分类")}>
                          <input
                            type="text"
                            list={categoryListId}
                            maxLength={64}
                            value={editor.category}
                            onChange={(event) =>
                              setEditor((prev) =>
                                prev ? { ...prev, category: event.target.value } : prev,
                              )
                            }
                            placeholder={t("Choose or enter category", "选择或输入新分类")}
                          />
                        </Field>
                      </div>

                      <datalist id={categoryListId}>
                        {categories.map((cat) => (
                          <option key={cat} value={cat} />
                        ))}
                      </datalist>

                      <Field label={t("Prompt (optional)", "提示词 Prompt（可选）")}>
                        <textarea
                          rows={5}
                          maxLength={32000}
                          value={editor.prompt}
                          onChange={(event) =>
                            setEditor((prev) =>
                              prev ? { ...prev, prompt: event.target.value } : prev,
                            )
                          }
                          placeholder={t(
                            "Optional — leave blank for visual-only references and add later…",
                            "可选：纯视觉参考（如海报、3D 图）可先留空，后续再补充总结…",
                          )}
                        />
                      </Field>

                      <div className="inspiration-editor-grid">
                        <Field label={t("Credit / author", "原图/原视频出处")}>
                          <input
                            type="text"
                            maxLength={160}
                            value={editor.credit_name}
                            onChange={(event) =>
                              setEditor((prev) =>
                                prev ? { ...prev, credit_name: event.target.value } : prev,
                              )
                            }
                            placeholder={t("e.g. @studio / Midjourney", "例如：@摄影师 / 网站名称")}
                          />
                        </Field>

                        <Field label={t("Model (optional)", "生成模型（可选）")}>
                          <input
                            type="text"
                            maxLength={160}
                            value={editor.model}
                            onChange={(event) =>
                              setEditor((prev) =>
                                prev ? { ...prev, model: event.target.value } : prev,
                              )
                            }
                            placeholder={t("e.g. Midjourney v6 / Flux / Sora", "例如 Midjourney v6 / Flux / Sora")}
                          />
                        </Field>

                        <Field label={t("Source URL (optional)", "出处链接（可选）")}>
                          <input
                            type="text"
                            maxLength={1024}
                            value={editor.credit_url}
                            onChange={(event) =>
                              setEditor((prev) =>
                                prev ? { ...prev, credit_url: event.target.value } : prev,
                              )
                            }
                            placeholder="https://..."
                          />
                        </Field>
                      </div>

                      <div className="inspiration-editor-grid">
                        <Field label={t("Tags (comma separated)", "标签（逗号分隔）")}>
                          <input
                            type="text"
                            value={editor.tagsText}
                            onChange={(event) =>
                              setEditor((prev) =>
                                prev ? { ...prev, tagsText: event.target.value } : prev,
                              )
                            }
                            placeholder={t("e.g. studio, 3:4, warm light", "例如：柔光, 3:4, 质感")}
                          />
                        </Field>

                        <Field label={t("Notes / annotation", "备注说明")}>
                          <input
                            type="text"
                            maxLength={2000}
                            value={editor.notes}
                            onChange={(event) =>
                              setEditor((prev) =>
                                prev ? { ...prev, notes: event.target.value } : prev,
                              )
                            }
                            placeholder={t("When to use this style…", "适用场景或使用注意点…")}
                          />
                        </Field>
                      </div>

                      <div className="inspiration-editor-footer">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={editorBusy}
                          onClick={() => setEditor(null)}
                        >
                          {t("Cancel", "取消")}
                        </Button>
                        <Button type="submit" disabled={editorBusy || uploading}>
                          {editorBusy && <LoaderCircle size={14} className="spin" />}
                          {editor.id ? t("Save changes", "保存修改") : t("Save inspiration", "保存素材")}
                        </Button>
                      </div>
                    </form>
                  </motion.div>
                </Dialog.Content>
              </div>
            </Dialog.Portal>
          )}
        </AnimatePresence>
      </Dialog.Root>
    </div>
  );
}
