import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileText,
  LayoutTemplate,
  Maximize2,
  Music,
  Image,
  LoaderCircle,
  Play,
  Plus,
  RefreshCw,
  ThumbsDown,
  ThumbsUp,
  Upload,
  X,
} from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
import { Button } from "./ui/button";
import { IconButton } from "./console-controls";
import { api, type Run, type RunMedia } from "../data";
import { useI18n } from "../i18n";
import {
  cancelGenerationRequest,
  createRunGenerationRequest,
  fetchAigcPreferences,
  fetchRunGenerationRequests,
  formatProvenanceLabel,
  reassignGenerationRequest,
  recordArtifactTrustVote,
  uploadRunArtifact,
  type AigcPreferencesOverview,
  type MediaGenerationRequest,
} from "../media-models";
export type MediaPreviewOptions = {
  complete?: boolean;
  onSelect?: (media: RunMedia) => void;
};
type OpenPreview = (
  run: Run,
  media: RunMedia,
  trigger: HTMLElement,
  options?: MediaPreviewOptions,
) => void;
function useSelectedMediaScroll(index: number) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = ref.current,
      selected = container?.children[index] as HTMLElement | undefined;
    if (!container || !selected) return;
    const left = selected.offsetLeft,
      right = left + selected.offsetWidth;
    if (left < container.scrollLeft) container.scrollLeft = left - 10;
    else if (right > container.scrollLeft + container.clientWidth)
      container.scrollLeft = right - container.clientWidth + 10;
  }, [index]);
  return ref;
}

export function mediaFor(run: Run): RunMedia[] {
  return (
    run.media_previews ??
    (run.image ? [{ uri: run.image, kind: "image", source: "input" }] : [])
  );
}
export function mediaUrl(uri: string, demo: boolean) {
  if (/^https?:\/\//i.test(uri)) return uri;
  return demo && uri.startsWith("/")
    ? uri
    : `/api/media?path=${encodeURIComponent(uri)}`;
}
function MediaContent({
  media,
  demo,
  full = false,
  showError = false,
}: {
  media: RunMedia;
  demo: boolean;
  full?: boolean;
  showError?: boolean;
}) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false),
    [visible, setVisible] = useState(full),
    ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    setFailed(false);
  }, [media.uri]);
  useEffect(() => {
    if (full || media.kind !== "video" || !ref.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "80px" },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [full, media.kind]);
  return (
    <span ref={ref} className={`media-content ${full ? "full" : ""}`}>
      {failed ? (
        <span className="media-fallback">
          <Image size={full ? 32 : 18} />
          {(full || showError) && (
            <span>{t("Media could not load", "媒体无法加载")}</span>
          )}
        </span>
      ) : media.kind === "image" ? (
        <img
          src={mediaUrl(media.uri, demo)}
          alt={full ? t("Task media", "任务媒体素材") : ""}
          loading={full ? "eager" : "lazy"}
          decoding="async"
          onError={() => setFailed(true)}
        />
      ) : media.kind === "audio" ? (
        full ? (
          <div className="media-audio-stage">
            <Music size={34} />
            <span className="muted">{media.uri.split("/").pop()}</span>
            <audio controls src={mediaUrl(media.uri, demo)} />
          </div>
        ) : (
          <span className="media-fallback">
            <Music size={18} />
          </span>
        )
      ) : media.kind === "file" ? (
        full ? (
          <div className="media-file-stage">
            <FileText size={36} />
            <strong>{media.uri.split("/").pop()}</strong>
            <span className="muted">{media.mime_type || media.modality || "file"}</span>
            <a
              className="aigc-open-link"
              href={mediaUrl(media.uri, demo)}
              target="_blank"
              rel="noreferrer"
            >
              {t("Download / Open file", "下载 / 打开文件")}
            </a>
          </div>
        ) : (
          <span className="media-fallback">
            <FileText size={18} />
          </span>
        )
      ) : (
        <>
          {visible && (
            <video
              key={media.uri}
              src={mediaUrl(media.uri, demo)}
              controls={full}
              muted={!full}
              playsInline
              preload="metadata"
              onError={() => setFailed(true)}
              onLoadedMetadata={(event) => {
                if (!full && Number.isFinite(event.currentTarget.duration))
                  event.currentTarget.currentTime = Math.min(
                    0.1,
                    event.currentTarget.duration / 2,
                  );
              }}
            />
          )}
          {!full && (
            <span className="video-indicator">
              <Play size={15} fill="currentColor" />
            </span>
          )}
        </>
      )}
    </span>
  );
}
export function RunMediaStrip({
  run,
  demo,
  open,
}: {
  run: Run;
  demo: boolean;
  open: (run: Run, media: RunMedia, trigger: HTMLElement) => void;
}) {
  const { t, locale } = useI18n();
  const media = mediaFor(run),
    count = run.media_count ?? media.length;
  if (!media.length)
    return (
      <span
        className="empty-media"
        aria-label={t("No media", "暂无媒体")}
        title={t("No media", "暂无媒体")}
      >
        <Image size={14} />
        <span>{t("No media", "暂无媒体")}</span>
      </span>
    );
  return (
    <div className="run-media-strip">
      {media.slice(0, 3).map((item, i) => (
        <button
          key={`${item.kind}-${item.uri}`}
          type="button"
          className="run-media-thumb"
          aria-label={
            locale === "zh"
              ? `预览 ${run.name || run.product_code} ${item.kind === "video" ? "视频" : "图片"} ${i + 1}，共 ${count} 份媒体`
              : `Preview ${run.name || run.product_code} ${item.kind === "video" ? "video" : "image"} ${i + 1} of ${count}`
          }
          onClick={(event) => open(run, item, event.currentTarget)}
        >
          <MediaContent media={item} demo={demo} />
          {i === 0 && count > 1 && (
            <span className="mobile-media-count">{count}</span>
          )}
          {i === 2 && count > 3 && (
            <span className="more-media-count">+{count - 3}</span>
          )}
        </button>
      ))}
    </div>
  );
}
export function RunMediaGallery({
  run,
  initial,
  demo,
  close,
  trigger,
  complete = false,
  onSelect,
  saveTemplate,
  editVideo,
  onChanged,
  notify,
}: {
  run: Run;
  initial: RunMedia;
  demo: boolean;
  close: () => void;
  trigger: HTMLElement | null;
  complete?: boolean;
  onSelect?: (media: RunMedia) => void;
  saveTemplate?: (run: Run, media: RunMedia) => void;
  editVideo?: (run: Run, media: RunMedia) => void;
  onChanged?: () => void;
  notify?: (text: string) => void;
}) {
  const { t, locale } = useI18n();
  const [items, setItems] = useState(() => mediaFor(run)),
    [uri, setUri] = useState(initial.uri),
    [loading, setLoading] = useState(!demo && !complete),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0);
  const [redrawOpen, setRedrawOpen] = useState(false);
  const [redrawChoice, setRedrawChoice] = useState<string>("__auto__");
  const [redrawCustomModel, setRedrawCustomModel] = useState("");
  const [redrawPrompt, setRedrawPrompt] = useState("");
  const [redrawBusy, setRedrawBusy] = useState(false);
  const [trustBusy, setTrustBusy] = useState(false);
  const [aigcPrefs, setAigcPrefs] = useState<AigcPreferencesOverview | null>(null);
  const index = Math.max(
      0,
      items.findIndex((item) => item.uri === uri),
    ),
    active = items[index];
  const filmstrip = useSelectedMediaScroll(index);
  useEffect(() => {
    if (demo || (complete && retry === 0)) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    api<{ media_previews: RunMedia[] }>(
      `/runs/${encodeURIComponent(run.id)}/media`,
      { signal: controller.signal },
    )
      .then((result) => setItems(result.media_previews))
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [demo, run.id, retry, complete]);
  useEffect(() => {
    if (demo || !redrawOpen) return;
    let cancelled = false;
    fetchAigcPreferences()
      .then((data) => {
        if (!cancelled) setAigcPrefs(data);
      })
      .catch(() => {
        if (!cancelled) setAigcPrefs(null);
      });
    return () => {
      cancelled = true;
    };
  }, [demo, redrawOpen]);
  const provenanceLabel = formatProvenanceLabel(active?.provenance, locale);
  async function handleTrustVote(verdict: "approved" | "needs_redraw") {
    if (!active || demo || trustBusy) return;
    setTrustBusy(true);
    try {
      await recordArtifactTrustVote(run.id, {
        artifact_uri: active.uri,
        verdict,
        artifact_id: active.asset_id || null,
      });
      setItems((prev) =>
        prev.map((item) =>
          item.uri === active.uri ? { ...item, trust_status: verdict } : item,
        ),
      );
      onChanged?.();
      notify?.(
        verdict === "approved"
          ? t("Marked approved (added to shop trust scorecard)", "已标记「满意」（计入本店模型信任榜）")
          : t("Marked needs redraw (recorded on trust scorecard)", "已标记「需重绘」（已记录到信任榜）"),
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setTrustBusy(false);
    }
  }
  async function submitRedraw(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!active || !redrawPrompt.trim()) return;
    setRedrawBusy(true);
    setError("");
    try {
      const payload: Record<string, unknown> = {
        prompt: redrawPrompt.trim(),
        modality: active.modality || (active.kind === "file" ? "document" : active.kind),
        request_kind: "redraw",
        source_asset_uri: active.uri,
        source_asset_id: active.asset_id || null,
        pin_to_board: true,
        allow_any_actor: true,
      };
      if (redrawChoice.startsWith("engine:")) {
        const eng = aigcPrefs?.engines.find((e) => e.id === redrawChoice.slice(7));
        if (eng) {
          payload.preferred_engine = eng.engine_hint || eng.name;
          payload.preferred_model = eng.model_label || eng.name;
        }
      } else if (redrawChoice.startsWith("observed:")) {
        payload.preferred_model = redrawChoice.slice(9);
      } else if (redrawChoice === "__custom__") {
        const cleanCustom = redrawCustomModel.trim();
        if (!cleanCustom) {
          throw new Error(t("Enter a model or tool name", "请输入模型或工具名称"));
        }
        payload.preferred_model = cleanCustom;
      } else if (active.provenance?.generator_actor && !["unknown", "human"].includes(active.provenance.generator_actor)) {
        payload.preferred_actor = active.provenance.generator_actor;
        payload.allow_any_actor = false;
      }
      const res = await createRunGenerationRequest(run.id, payload);
      setRedrawOpen(false);
      setRedrawPrompt("");
      onChanged?.();
      if (res.generated && typeof res.generated.uri === "string") {
        setUri(res.generated.uri);
        setRetry((r) => r + 1);
        notify?.(t("Redraw completed and pinned to board", "重绘完成并已贴入白板"));
      } else {
        const target =
          res.request.preferred_model ||
          res.request.preferred_engine ||
          res.request.preferred_actor ||
          t("Auto / Handoff Packet", "Auto / 交接指令包");
        notify?.(
          t(
            `Work order created (${target}) — open Outputs & Requests to copy packet or drop result`,
            `已生成重绘请求（${target}）——可在「成品与请求」面板复制指令包或拖回成品`,
          ),
        );
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRedrawBusy(false);
    }
  }
  const touch = useRef<{ x: number; y: number } | null>(null);
  function choose(media: RunMedia) {
    setUri(media.uri);
    onSelect?.(media);
  }
  function select(offset: number) {
    if (items.length)
      choose(items[(index + offset + items.length) % items.length]);
  }
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="media-gallery-overlay" />
        <Dialog.Content
          className="media-gallery"
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (trigger?.isConnected) trigger.focus();
            else document.getElementById("task-search")?.focus();
          }}
          onKeyDown={(event) => {
            if ((event.target as HTMLElement).closest("video")) return;
            if (event.key === "ArrowRight") {
              event.preventDefault();
              select(1);
            }
            if (event.key === "ArrowLeft") {
              event.preventDefault();
              select(-1);
            }
          }}
        >
          <div className="media-gallery-header">
            <div>
              <Dialog.Title asChild>
                <p>{run.name || run.product_code || t("Task media", "任务媒体")}</p>
              </Dialog.Title>
              <span>
                {active?.source === "generated"
                  ? t("Generated assets", "生成素材")
                  : t("Reference assets", "参考素材")}
                {provenanceLabel ? ` · ${provenanceLabel}` : ""}
                {demo ? t(" · Demo", " · 演示") : ""}
              </span>
            </div>
            <div className="gallery-actions">
              {!demo && active?.source === "generated" && (
                <div className="aigc-trust-buttons" role="group" aria-label={t("Trust rating", "信任评分")}>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={trustBusy}
                    className={`aigc-trust-btn${active.trust_status === "approved" ? " active-approve" : ""}`}
                    onClick={() => void handleTrustVote("approved")}
                  >
                    <ThumbsUp size={13} />
                    {t("Approve", "满意")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={trustBusy}
                    className={`aigc-trust-btn${active.trust_status === "needs_redraw" ? " active-redraw" : ""}`}
                    onClick={() => void handleTrustVote("needs_redraw")}
                  >
                    <ThumbsDown size={13} />
                    {t("Needs Redraw", "需重绘")}
                  </Button>
                </div>
              )}
              {!demo && active && (
                <Button
                  variant={redrawOpen ? "default" : "outline"}
                  onClick={() => setRedrawOpen((v) => !v)}
                  data-testid="redraw-media"
                >
                  <RefreshCw size={14} />
                  {t("Redraw / Iterate", "重绘 / 迭代")}
                </Button>
              )}
              {!demo && editVideo && active?.kind === "video" && <Button variant="outline" onClick={() => editVideo(run, active)} data-testid="edit-video">{t("Edit video", "编辑视频")}</Button>}
              {!demo && saveTemplate && active?.kind === "image" && (
                <Button
                  variant="outline"
                  onClick={() => saveTemplate(run, active)}
                  data-testid="save-brand-template"
                >
                  <LayoutTemplate size={14} />
                  {t("Save as brand template", "存为品牌模板")}
                </Button>
              )}
              <Dialog.Close asChild>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t("Close media preview", "关闭媒体预览")}
                >
                  <X size={19} />
                </Button>
              </Dialog.Close>
            </div>
          </div>
          {error && (
            <div className="gallery-error" role="alert">
              <span>{error || t("Could not load the media list", "媒体列表加载失败")}</span>
              <Button variant="outline" onClick={() => setRetry((r) => r + 1)}>
                {t("Retry", "重试")}
              </Button>
            </div>
          )}
          {!demo && redrawOpen && active && (
            <form className="gallery-redraw-panel" onSubmit={submitRedraw}>
              <div className="gallery-redraw-head">
                <strong>{t("Redraw / iterate on this asset", "基于当前素材重绘 / 迭代")}</strong>
                <span className="muted">
                  {t(
                    "Pick Auto or any preferred tool/model. Crispy creates a portable Work Order with a copyable Handoff Packet.",
                    "选择 Auto 或任意偏好模型/工具，Crispy 会生成可由 Agent 认领或手动拖回结果的交接请求。",
                  )}
                </span>
              </div>
              <div className="gallery-redraw-fields">
                <input
                  required
                  value={redrawPrompt}
                  placeholder={t(
                    "Describe what to change or regenerate…",
                    "描述修改要求或新的生成提示词…",
                  )}
                  onChange={(e) => setRedrawPrompt(e.target.value)}
                />
                <select
                  aria-label={t("Preferred model or tool", "指定模型或工具")}
                  value={redrawChoice}
                  onChange={(e) => setRedrawChoice(e.target.value)}
                >
                  <option value="__auto__">
                    {t("Auto (Agent / Original creator)", "Auto（Agent / 原出品方）")}
                  </option>
                  {(aigcPrefs?.engines || []).map((eng) => (
                    <option key={eng.id} value={`engine:${eng.id}`}>
                      {eng.name}
                    </option>
                  ))}
                  {(aigcPrefs?.observed_models || [])
                    .filter(
                      (o) =>
                        !(aigcPrefs?.engines || []).some(
                          (e) => e.model_label === o.model_label || e.name === o.model_label,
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
                  <option value="__custom__">
                    {t("Other model name…", "其他模型名称…")}
                  </option>
                </select>
                {redrawChoice === "__custom__" && (
                  <input
                    value={redrawCustomModel}
                    placeholder={t(
                      "Type any model name (e.g. Seedance 2, Flux.2)",
                      "输入任意模型名（如 Seedance 2、Flux.2）",
                    )}
                    onChange={(e) => setRedrawCustomModel(e.target.value)}
                  />
                )}
                <Button type="submit" disabled={redrawBusy}>
                  {redrawBusy && <LoaderCircle size={13} className="spin" />}
                  {t("Create request", "提交请求")}
                </Button>
              </div>
            </form>
          )}
          <div
            className="media-gallery-stage"
            onTouchStart={(event) => {
              if (event.touches.length !== 1) {
                touch.current = null;
                return;
              }
              if (active?.kind === "video") return;
              const point = event.touches[0];
              if (point) touch.current = { x: point.clientX, y: point.clientY };
            }}
            onTouchMove={(event) => {
              if (event.touches.length !== 1) touch.current = null;
            }}
            onTouchCancel={() => {
              touch.current = null;
            }}
            onTouchEnd={(event) => {
              const start = touch.current;
              touch.current = null;
              const end = event.changedTouches[0];
              if (!start || !end || active?.kind === "video") return;
              const dx = end.clientX - start.x,
                dy = end.clientY - start.y;
              if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4)
                select(dx < 0 ? 1 : -1);
            }}
          >
            {active ? (
              <MediaContent key={active.uri} media={active} demo={demo} full />
            ) : (
              <span className="muted">
                {loading
                  ? t("Loading media", "正在加载媒体")
                  : t("No media", "暂无媒体")}
              </span>
            )}
          </div>
          <div className="media-gallery-toolbar">
            <span aria-live="polite" aria-atomic="true">
              {loading ? (
                <>
                  <LoaderCircle size={13} className="spin" />
                  {t("Loading media list", "加载媒体列表")}
                </>
              ) : (
                `${items.length ? index + 1 : 0} / ${items.length}`
              )}
            </span>
            <div>
              <IconButton
                icon={ChevronLeft}
                label={t("Previous media", "上一份媒体")}
                disabled={items.length < 2}
                onClick={() => select(-1)}
              />
              <IconButton
                icon={ChevronRight}
                label={t("Next media", "下一份媒体")}
                disabled={items.length < 2}
                onClick={() => select(1)}
              />
            </div>
          </div>
          {items.length > 1 && (
            <div
              className="gallery-filmstrip"
              role="group"
              ref={filmstrip}
              aria-label={t("Choose media", "选择媒体")}
            >
              {items.map((item, i) => (
                <button
                  key={`${item.kind}-${item.uri}`}
                  type="button"
                  aria-label={t(`View media ${i + 1}`, `查看媒体 ${i + 1}`)}
                  aria-pressed={index === i}
                  className={index === i ? "active" : ""}
                  onClick={() => choose(item)}
                >
                  <MediaContent media={item} demo={demo} />
                </button>
              ))}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function TaskAssetWidget({
  run,
  demo,
  refreshKey = 0,
  open,
}: {
  run: Run;
  demo: boolean;
  refreshKey?: number;
  open: OpenPreview;
}) {
  const { t, locale } = useI18n();
  const [items, setItems] = useState(() => mediaFor(run)),
    [uri, setUri] = useState(() => mediaFor(run)[0]?.uri || ""),
    [loading, setLoading] = useState(!demo),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0),
    [complete, setComplete] = useState(demo),
    [expanded, setExpanded] = useState(false);
  const strip = useRef<HTMLDivElement>(null),
    index = Math.max(
      0,
      items.findIndex((item) => item.uri === uri),
    ),
    active = items[index],
    generated = items.filter((item) => item.source === "generated").length;
  useEffect(() => {
    if (demo) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    api<{ media_previews: RunMedia[] }>(
      `/runs/${encodeURIComponent(run.id)}/media`,
      { signal: controller.signal },
    )
      .then((result) => {
        setItems(result.media_previews);
        setComplete(true);
      })
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [demo, run.id, refreshKey, retry]);
  useEffect(() => {
    if (!expanded) return;
    const container = strip.current,
      selected = container?.children[index] as HTMLElement | undefined;
    if (!container || !selected) return;
    const left = selected.offsetLeft,
      right = left + selected.offsetWidth;
    if (left < container.scrollLeft) container.scrollLeft = left - 10;
    else if (right > container.scrollLeft + container.clientWidth)
      container.scrollLeft = right - container.clientWidth + 10;
  }, [index, expanded]);
  function enlarge(media: RunMedia, trigger: HTMLElement) {
    open(
      { ...run, media_previews: items, media_count: items.length },
      media,
      trigger,
      { complete, onSelect: (item) => setUri(item.uri) },
    );
  }
  const meta = loading
    ? t("Loading assets", "正在加载素材")
    : items.length
      ? t(
          `${items.length} assets${generated ? ` · ${generated} generated` : ""}`,
          `${items.length} 个素材${generated ? ` · ${generated} 个生成` : ""}`,
        )
      : t("No media assets", "暂无媒体素材");
  return (
    <section
      className="task-asset-widget"
      data-expanded={expanded}
      aria-label={t("Task assets", "任务素材")}
    >
      <div className="task-asset-bar">
        <button
          type="button"
          className="task-asset-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          <span className="task-asset-icon" aria-hidden="true">
            {loading ? (
              <LoaderCircle size={14} className="spin" />
            ) : (
              <Image size={14} />
            )}
          </span>
          <span className="task-asset-title">
            {t("Task assets", "任务素材")}
          </span>
          <span className="task-asset-meta" aria-live="polite">
            {meta}
          </span>
          <ChevronDown size={14} className="task-asset-chevron" />
        </button>
        {items.length > 0 && (
          <div
            className="task-asset-thumbs"
            role="group"
            aria-label={t("Task asset thumbnails", "任务素材缩略图")}
          >
            {items.slice(0, 6).map((item, i) => (
              <button
                type="button"
                key={`${item.kind}-${item.uri}`}
                className={`task-asset-thumb${index === i ? " active" : ""}`}
                aria-label={t(
                  `Open task asset ${i + 1}`,
                  `打开任务素材 ${i + 1}`,
                )}
                onClick={(event) => {
                  setUri(item.uri);
                  enlarge(item, event.currentTarget);
                }}
              >
                <MediaContent media={item} demo={demo} />
              </button>
            ))}
            {items.length > 6 && (
              <span className="task-asset-more">+{items.length - 6}</span>
            )}
          </div>
        )}
      </div>
      {error && (
        <div className="gallery-error" role="alert">
          <span>{t("Media could not load", "媒体加载失败")}</span>
          <Button variant="outline" onClick={() => setRetry((r) => r + 1)}>
            {t("Retry", "重试")}
          </Button>
        </div>
      )}
      {expanded &&
        (active ? (
          <div className="task-asset-body">
            <button
              type="button"
              className="task-asset-preview"
              aria-label={t(
                `Enlarge ${active.kind === "video" ? "video" : "image"} ${index + 1}`,
                `放大查看${active.kind === "video" ? "视频" : "图片"} ${index + 1}`,
              )}
              onClick={(event) => enlarge(active, event.currentTarget)}
            >
              <MediaContent key={active.uri} media={active} demo={demo} showError />
              <span className="detail-media-expand">
                <Maximize2 size={17} />
              </span>
            </button>
            <div
              className="task-asset-strip"
              role="group"
              ref={strip}
              aria-label={t("Task asset thumbnails", "任务素材缩略图")}
            >
              {items.map((item, i) => (
                <button
                  type="button"
                  key={`${item.kind}-${item.uri}`}
                  className={index === i ? "active" : ""}
                  aria-label={t(
                    `Choose task asset ${i + 1}`,
                    `选择任务素材 ${i + 1}`,
                  )}
                  aria-pressed={index === i}
                  onClick={() => setUri(item.uri)}
                >
                  <MediaContent media={item} demo={demo} />
                  <span>{i + 1}</span>
                </button>
              ))}
            </div>
            <div className="reference-footer">
              <Image size={14} />
              <span>
                {`${active.source === "generated" ? t("Generated assets", "生成素材") : t("Reference assets", "参考素材")}${active.kind === "video" ? t(" · Video", " · 视频") : ""}${formatProvenanceLabel(active.provenance, locale) ? ` · ${formatProvenanceLabel(active.provenance, locale)}` : ""}${demo ? t(" · Demo", " · 演示") : ""}`}
              </span>
              {!demo && active.source === "generated" && (
                <div className="aigc-trust-buttons" style={{ marginLeft: "auto" }}>
                  <Button
                    type="button"
                    variant="outline"
                    className={`aigc-trust-btn${active.trust_status === "approved" ? " active-approve" : ""}`}
                    onClick={() => {
                      void recordArtifactTrustVote(run.id, {
                        artifact_uri: active.uri,
                        verdict: "approved",
                        artifact_id: active.asset_id || null,
                      }).then(() => {
                        setItems((prev) =>
                          prev.map((it) =>
                            it.uri === active.uri ? { ...it, trust_status: "approved" } : it,
                          ),
                        );
                      });
                    }}
                  >
                    <ThumbsUp size={12} />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className={`aigc-trust-btn${active.trust_status === "needs_redraw" ? " active-redraw" : ""}`}
                    onClick={() => {
                      void recordArtifactTrustVote(run.id, {
                        artifact_uri: active.uri,
                        verdict: "needs_redraw",
                        artifact_id: active.asset_id || null,
                      }).then(() => {
                        setItems((prev) =>
                          prev.map((it) =>
                            it.uri === active.uri ? { ...it, trust_status: "needs_redraw" } : it,
                          ),
                        );
                      });
                    }}
                  >
                    <ThumbsDown size={12} />
                  </Button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="material-empty">
            {loading ? (
              <LoaderCircle className="spin" size={24} />
            ) : (
              <Image size={24} />
            )}
            <span>
              {loading
                ? t("Loading assets", "正在加载素材")
                : t("No media assets", "暂无媒体素材")}
            </span>
          </div>
        ))}
    </section>
  );
}

export function PendingRedrawPanel({
  runId,
  demo,
  refreshKey = 0,
  notify,
  onUpdated,
}: {
  runId: string;
  demo: boolean;
  refreshKey?: number;
  notify: (text: string) => void;
  onUpdated: () => void;
}) {
  const { t } = useI18n();
  const [requests, setRequests] = useState<MediaGenerationRequest[]>([]);
  const [aigcPrefs, setAigcPrefs] = useState<AigcPreferencesOverview | null>(null);
  const [busyId, setBusyId] = useState("");
  const [copiedReqId, setCopiedReqId] = useState("");
  const [previewOpenId, setPreviewOpenId] = useState("");
  const [dragOverId, setDragOverId] = useState("");
  const [usedModelByReq, setUsedModelByReq] = useState<Record<string, string>>({});

  // New request composer state
  const [composerOpen, setComposerOpen] = useState(false);
  const [newPrompt, setNewPrompt] = useState("");
  const [newModality, setNewModality] = useState("image");
  const [newCustomModality, setNewCustomModality] = useState("");
  const [newChoice, setNewChoice] = useState("__auto__");
  const [newCustomModel, setNewCustomModel] = useState("");
  const [newSize, setNewSize] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (demo) {
      setRequests([]);
      return;
    }
    let cancelled = false;
    Promise.all([
      fetchRunGenerationRequests(runId),
      fetchAigcPreferences().catch(() => null),
    ])
      .then(([reqs, prefs]) => {
        if (cancelled) return;
        setRequests(
          reqs.filter((r) =>
            ["pending", "claimed", "failed"].includes(r.status),
          ),
        );
        setAigcPrefs(prefs);
      })
      .catch(() => {
        if (!cancelled) setRequests([]);
      });
    return () => {
      cancelled = true;
    };
  }, [runId, demo, refreshKey]);

  useEffect(() => {
    if (!copiedReqId) return;
    const timer = window.setTimeout(() => setCopiedReqId(""), 1800);
    return () => window.clearTimeout(timer);
  }, [copiedReqId]);

  async function handleCreateRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newPrompt.trim() || demo) return;
    const resolvedMod =
      newModality === "custom"
        ? newCustomModality.trim().toLowerCase() || "other"
        : newModality;
    const payload: Record<string, unknown> = {
      prompt: newPrompt.trim(),
      modality: resolvedMod,
      request_kind: "generate",
      size: newSize.trim() || null,
      allow_any_actor: true,
      pin_to_board: true,
    };
    if (newChoice.startsWith("engine:")) {
      const eng = aigcPrefs?.engines.find((e) => e.id === newChoice.slice(7));
      if (eng) {
        payload.preferred_engine = eng.engine_hint || eng.name;
        payload.preferred_model = eng.model_label || eng.name;
      }
    } else if (newChoice.startsWith("observed:")) {
      payload.preferred_model = newChoice.slice(9);
    } else if (newChoice === "__custom__" && newCustomModel.trim()) {
      payload.preferred_model = newCustomModel.trim();
    }
    setCreating(true);
    try {
      await createRunGenerationRequest(runId, payload);
      setNewPrompt("");
      setNewCustomModel("");
      setComposerOpen(false);
      notify(t("Generation request created", "已创建生成请求"));
      onUpdated();
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setCreating(false);
    }
  }

  function handleCopyPacket(req: MediaGenerationRequest) {
    const markdown =
      req.handoff_packet?.markdown ||
      `# Crispy Work Order\n- Modality: ${req.modality}\n- Model: ${req.preferred_model || req.preferred_engine || "Auto"}\n\n${req.prompt}`;
    void navigator.clipboard.writeText(markdown).then(
      () => {
        setCopiedReqId(req.id);
        notify(t("Handoff packet copied — paste into any tool or agent", "已复制交接指令包——可粘贴到任意网页工具或 Agent"));
      },
      () => notify(t("Copy failed", "复制失败")),
    );
  }

  async function handleUploadFulfill(req: MediaGenerationRequest, file: File) {
    setBusyId(req.id);
    try {
      const modelUsed =
        (usedModelByReq[req.id] ?? req.preferred_model ?? req.preferred_engine ?? "").trim();
      await uploadRunArtifact(runId, file, {
        fulfills_request_id: req.id,
        source_asset_uri: req.source_asset_uri,
        modality: req.modality,
        engine: req.preferred_engine || "human:handoff",
        model_label: modelUsed || undefined,
        prompt: req.prompt,
        pin_to_board: true,
      });
      notify(t("Result uploaded & pinned to board", "成品已上传并贴入白板"));
      onUpdated();
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusyId("");
    }
  }

  async function handleOpenAny(req: MediaGenerationRequest) {
    setBusyId(req.id);
    try {
      await reassignGenerationRequest(req.id, { allow_any_actor: true });
      notify(t("Opened request to any Agent", "已放开为任意 Agent 可认领"));
      onUpdated();
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusyId("");
    }
  }

  async function handleCancel(req: MediaGenerationRequest) {
    setBusyId(req.id);
    try {
      await cancelGenerationRequest(req.id);
      notify(t("Request cancelled", "已取消请求"));
      onUpdated();
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusyId("");
    }
  }

  const allEngines = aigcPrefs?.engines || [];
  const allObserved = aigcPrefs?.observed_models || [];

  return (
    <section
      className="surface pending-redraw-panel"
      aria-label={t("Work orders & handoffs", "生成请求与交接")}
    >
      <div className="section-toolbar">
        <p>
          {t("Generation Requests", "生成请求与交接")}{" "}
          <span className="muted">{requests.length}</span>
        </p>
        {!demo && (
          <Button
            type="button"
            variant={composerOpen ? "default" : "outline"}
            onClick={() => setComposerOpen((v) => !v)}
          >
            <Plus size={13} />
            {t("New Request", "新建请求")}
          </Button>
        )}
      </div>

      {composerOpen && !demo && (
        <form className="aigc-request-composer" onSubmit={handleCreateRequest}>
          <textarea
            required
            rows={2}
            value={newPrompt}
            placeholder={t(
              "Describe what you want generated (image, video, audio, 3D…)",
              "描述你想生成的内容（图片、视频、音频、3D 等）…",
            )}
            onChange={(e) => setNewPrompt(e.target.value)}
          />
          <div className="aigc-composer-row">
            <select
              aria-label={t("Output type", "输出类型")}
              value={newModality}
              onChange={(e) => setNewModality(e.target.value)}
            >
              <option value="image">{t("Image", "图片")}</option>
              <option value="video">{t("Video", "视频")}</option>
              <option value="audio">{t("Audio", "音频")}</option>
              <option value="3d">3D</option>
              <option value="custom">{t("Custom…", "自定义…")}</option>
            </select>
            {newModality === "custom" && (
              <input
                value={newCustomModality}
                placeholder="html / doc"
                onChange={(e) => setNewCustomModality(e.target.value)}
              />
            )}
            <select
              aria-label={t("Preferred model", "首选模型/工具")}
              value={newChoice}
              onChange={(e) => setNewChoice(e.target.value)}
            >
              <option value="__auto__">{t("Auto (Agent decides)", "Auto（Agent 自动）")}</option>
              {allEngines.map((eng) => (
                <option key={eng.id} value={`engine:${eng.id}`}>
                  {eng.name} ({eng.modality})
                </option>
              ))}
              {allObserved
                .filter(
                  (o) =>
                    !allEngines.some(
                      (e) => e.model_label === o.model_label || e.name === o.model_label,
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
              <option value="__custom__">{t("Type model name…", "输入模型名…")}</option>
            </select>
            {newChoice === "__custom__" && (
              <input
                value={newCustomModel}
                placeholder={t("Model name", "模型名")}
                onChange={(e) => setNewCustomModel(e.target.value)}
              />
            )}
            <select
              aria-label={t("Size or ratio", "尺寸 / 比例")}
              value={newSize}
              onChange={(e) => setNewSize(e.target.value)}
            >
              <option value="">{t("Size: Auto", "尺寸：自动")}</option>
              <option value="1:1">1:1</option>
              <option value="3:4">3:4</option>
              <option value="4:5">4:5</option>
              <option value="9:16">9:16</option>
              <option value="16:9">16:9</option>
            </select>
          </div>
          <div className="aigc-composer-actions">
            <Button type="button" variant="outline" onClick={() => setComposerOpen(false)}>
              {t("Cancel", "取消")}
            </Button>
            <Button type="submit" disabled={creating}>
              {creating && <LoaderCircle size={13} className="spin" />}
              {t("Create Work Order", "生成请求单")}
            </Button>
          </div>
        </form>
      )}

      {requests.length === 0 ? (
        <p className="muted aigc-requests-empty">
          {t(
            "No pending requests. Click New Request to ask your agent or generate a copyable handoff packet for any external tool.",
            "暂无待处理请求。点击「新建请求」即可派发给 Agent，或生成交接指令包到外部网页工具使用。",
          )}
        </p>
      ) : (
        <div className="pending-redraw-list">
          {requests.map((req) => {
            const isBusy = busyId === req.id;
            const targetModel = req.preferred_model || req.preferred_engine || t("Auto", "Auto");
            const packetOpen = previewOpenId === req.id;
            const dropActive = dragOverId === req.id;
            return (
              <div key={req.id} className="pending-redraw-item">
                <div className="pending-redraw-info">
                  <div className="pending-redraw-meta">
                    <span className="media-badge">{req.modality}</span>
                    <span className="media-badge">{targetModel}</span>
                    <span className={`media-badge ${req.status === "failed" ? "warn" : "primary"}`}>
                      {req.status === "claimed"
                        ? t(`Claimed by ${req.claimed_by}`, `已由 ${req.claimed_by} 认领`)
                        : req.status === "failed"
                          ? t("Failed", "失败")
                          : req.allow_any_actor
                            ? t("Pending · Any / Handoff", "待完成 · 任意认领 / 手动交接")
                            : t(
                                `Pending · ${req.preferred_actor || "Agent"}`,
                                `待完成 · ${req.preferred_actor || "Agent"}`,
                              )}
                    </span>
                  </div>
                  <p>{req.prompt}</p>
                  {req.error_message && (
                    <small className="error-text">{req.error_message}</small>
                  )}
                </div>

                <div className="aigc-handoff-bar">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => handleCopyPacket(req)}
                  >
                    {copiedReqId === req.id ? <Check size={13} /> : <Copy size={13} />}
                    {copiedReqId === req.id
                      ? t("Packet copied", "已复制指令包")
                      : t("Copy Handoff Packet", "复制交接指令包")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setPreviewOpenId(packetOpen ? "" : req.id)}
                  >
                    {packetOpen ? t("Hide Packet", "收起") : t("Preview Packet", "预览指令包")}
                  </Button>
                  {!req.allow_any_actor && req.status === "pending" && (
                    <Button
                      variant="outline"
                      disabled={isBusy}
                      onClick={() => void handleOpenAny(req)}
                    >
                      {t("Open to any Agent", "放开认领")}
                    </Button>
                  )}
                  <IconButton
                    icon={X}
                    label={t("Cancel request", "取消请求")}
                    disabled={isBusy}
                    onClick={() => void handleCancel(req)}
                  />
                </div>

                {packetOpen && req.handoff_packet?.markdown && (
                  <pre className="aigc-packet-preview">{req.handoff_packet.markdown}</pre>
                )}

                <div
                  className={`aigc-dropzone${dropActive ? " drag-active" : ""}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverId(req.id);
                  }}
                  onDragLeave={() => setDragOverId("")}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOverId("");
                    const file = e.dataTransfer.files?.[0];
                    if (file && !isBusy) {
                      void handleUploadFulfill(req, file);
                    }
                  }}
                >
                  <input
                    type="text"
                    className="aigc-model-receipt-input"
                    aria-label={t("Model used", "实际所用模型")}
                    value={usedModelByReq[req.id] ?? req.preferred_model ?? req.preferred_engine ?? ""}
                    placeholder={t("Model used (e.g. Midjourney v7, Seedance 2)", "实际模型名（如 Midjourney、Seedance 2）")}
                    onChange={(e) =>
                      setUsedModelByReq((prev) => ({
                        ...prev,
                        [req.id]: e.target.value,
                      }))
                    }
                  />
                  <label className="aigc-upload-trigger">
                    {isBusy ? <LoaderCircle size={13} className="spin" /> : <Upload size={13} />}
                    <span>
                      {t("Drop result or upload file", "拖入成品或点击上传")}
                    </span>
                    <input
                      type="file"
                      accept="*/*"
                      disabled={isBusy}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.currentTarget.value = "";
                        if (file) void handleUploadFulfill(req, file);
                      }}
                    />
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
