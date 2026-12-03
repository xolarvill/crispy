import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LayoutTemplate,
  Maximize2,
  Image,
  LoaderCircle,
  Play,
  RefreshCw,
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
  fetchMediaModels,
  fetchRunGenerationRequests,
  formatProvenanceLabel,
  isHarnessNativeProvenance,
  reassignGenerationRequest,
  type MediaGenerationRequest,
  type MediaModelProfile,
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
  const [redrawMode, setRedrawMode] = useState<"default" | "handoff" | "builtin">("default");
  const [redrawPrompt, setRedrawPrompt] = useState("");
  const [handoffActor, setHandoffActor] = useState("");
  const [targetProfileId, setTargetProfileId] = useState("");
  const [redrawBusy, setRedrawBusy] = useState(false);
  const [redrawModels, setRedrawModels] = useState<MediaModelProfile[]>([]);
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
    fetchMediaModels("image", true)
      .then((list) => {
        if (cancelled) return;
        setRedrawModels(list);
        if (!targetProfileId && list.length) {
          const def = list.find((m) => m.is_default) || list[0];
          if (def) setTargetProfileId(def.id);
        }
      })
      .catch(() => {
        if (!cancelled) setRedrawModels([]);
      });
    return () => {
      cancelled = true;
    };
  }, [demo, redrawOpen]);
  const provenanceLabel = formatProvenanceLabel(active?.provenance, locale);
  const defaultIsHarness = isHarnessNativeProvenance(active?.provenance);
  async function submitRedraw(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!active || !redrawPrompt.trim()) return;
    setRedrawBusy(true);
    setError("");
    try {
      const payload: Record<string, unknown> = {
        prompt: redrawPrompt.trim(),
        request_kind: "redraw",
        source_asset_uri: active.uri,
        source_asset_id: active.asset_id || null,
        pin_to_board: true,
      };
      if (redrawMode === "handoff") {
        const cleanActor = handoffActor.trim();
        if (cleanActor) {
          payload.preferred_actor = cleanActor;
          payload.allow_any_actor = false;
        } else {
          payload.allow_any_actor = true;
        }
      } else if (redrawMode === "builtin") {
        if (!targetProfileId) {
          throw new Error(
            t("Choose a custom image model first", "请先选择一个自定义生图模型"),
          );
        }
        payload.target_profile_id = targetProfileId;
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
          res.request.preferred_actor ||
          t("any available Agent", "任意可用 Agent");
        notify?.(
          t(
            `Redraw queued for ${target} to claim`,
            `已生成重绘请求，等待 ${target} 认领`,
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
              {!demo && active?.kind === "image" && (
                <Button
                  variant={redrawOpen ? "default" : "outline"}
                  onClick={() => setRedrawOpen((v) => !v)}
                  data-testid="redraw-media"
                >
                  <RefreshCw size={14} />
                  {t("Redraw", "重绘")}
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
          {!demo && redrawOpen && active?.kind === "image" && (
            <form className="gallery-redraw-panel" onSubmit={submitRedraw}>
              <div className="gallery-redraw-head">
                <strong>{t("Redraw / iterate on this image", "基于当前图片重绘 / 迭代")}</strong>
                <span className="muted">
                  {defaultIsHarness
                    ? t(
                        `Default assigns to original creator (${active.provenance?.generator_actor || "Harness"}) to claim.`,
                        `默认派回原出品方（${active.provenance?.generator_actor || "Harness"}）认领重绘。`,
                      )
                    : t(
                        "Default re-runs immediately using the original model / configured fallback.",
                        "默认使用原出品模型或已配置的内置/网关模型立即重绘。",
                      )}
                </span>
              </div>
              <div className="gallery-redraw-fields">
                <input
                  required
                  value={redrawPrompt}
                  placeholder={t(
                    "Describe what to change or regenerate…",
                    "描述修改要求或新的生图提示词…",
                  )}
                  onChange={(e) => setRedrawPrompt(e.target.value)}
                />
                <select
                  value={redrawMode}
                  onChange={(e) =>
                    setRedrawMode(
                      e.target.value as "default" | "handoff" | "builtin",
                    )
                  }
                >
                  <option value="default">
                    {t("Default (original creator)", "默认（原出品方重绘）")}
                  </option>
                  <option value="handoff">
                    {t("Hand off to another Agent", "转交其他 Agent 认领")}
                  </option>
                  <option value="builtin" disabled={!redrawModels.length}>
                    {t("Run now with custom model", "改用自定义模型立即重绘")}
                  </option>
                </select>
                {redrawMode === "handoff" && (
                  <input
                    value={handoffActor}
                    placeholder={t(
                      "Actor (optional, blank = any)",
                      "指定 Agent（可选，留空=任意认领）",
                    )}
                    onChange={(e) => setHandoffActor(e.target.value)}
                  />
                )}
                {redrawMode === "builtin" && (
                  <select
                    value={targetProfileId}
                    onChange={(e) => setTargetProfileId(e.target.value)}
                  >
                    {redrawModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.model_name})
                      </option>
                    ))}
                  </select>
                )}
                <Button type="submit" disabled={redrawBusy}>
                  {redrawBusy && <LoaderCircle size={13} className="spin" />}
                  {t("Submit", "提交重绘")}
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
  const [models, setModels] = useState<MediaModelProfile[]>([]);
  const [selectedModel, setSelectedModel] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState("");

  useEffect(() => {
    if (demo) {
      setRequests([]);
      return;
    }
    let cancelled = false;
    Promise.all([
      fetchRunGenerationRequests(runId),
      fetchMediaModels("image", true),
    ])
      .then(([reqs, list]) => {
        if (cancelled) return;
        setRequests(
          reqs.filter((r) =>
            ["pending", "claimed", "failed"].includes(r.status),
          ),
        );
        setModels(list);
      })
      .catch(() => {
        if (!cancelled) setRequests([]);
      });
    return () => {
      cancelled = true;
    };
  }, [runId, demo, refreshKey]);

  if (!requests.length) return null;

  const defaultModelId =
    (models.find((m) => m.is_default) || models[0])?.id || "";

  async function handleOpenAny(req: MediaGenerationRequest) {
    setBusyId(req.id);
    try {
      await reassignGenerationRequest(req.id, { allow_any_actor: true });
      notify(t("Opened redraw request to any Agent", "已放开为任意 Agent 可认领"));
      onUpdated();
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusyId("");
    }
  }

  async function handleRunModel(req: MediaGenerationRequest) {
    const profileId = selectedModel[req.id] || defaultModelId;
    if (!profileId) return;
    setBusyId(req.id);
    try {
      await reassignGenerationRequest(req.id, { target_profile_id: profileId });
      notify(t("Redraw completed and pinned to board", "重绘完成并已贴入白板"));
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
      notify(t("Redraw request cancelled", "已取消重绘请求"));
      onUpdated();
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusyId("");
    }
  }

  return (
    <section
      className="surface pending-redraw-panel"
      aria-label={t("Pending redraw requests", "待处理重绘请求")}
    >
      <div className="section-toolbar">
        <p>
          {t("Pending redraw requests", "待认领 / 待处理重绘")}{" "}
          <span className="muted">{requests.length}</span>
        </p>
      </div>
      <div className="pending-redraw-list">
        {requests.map((req) => {
          const isBusy = busyId === req.id;
          const activeModelId = selectedModel[req.id] || defaultModelId;
          return (
            <div key={req.id} className="pending-redraw-item">
              <div className="pending-redraw-info">
                <div className="pending-redraw-meta">
                  <span className={`media-badge ${req.status === "failed" ? "warn" : "primary"}`}>
                    {req.status === "claimed"
                      ? t(`Claimed by ${req.claimed_by}`, `已由 ${req.claimed_by} 认领`)
                      : req.status === "failed"
                        ? t("Failed", "失败")
                        : req.allow_any_actor
                          ? t("Pending · Any Agent", "待认领 · 任意 Agent")
                          : t(
                              `Pending · ${req.preferred_actor || "Agent"}`,
                              `待认领 · ${req.preferred_actor || "Agent"}`,
                            )}
                  </span>
                </div>
                <p>{req.prompt}</p>
                {req.error_message && (
                  <small className="error-text">{req.error_message}</small>
                )}
              </div>
              <div className="pending-redraw-actions">
                {!req.allow_any_actor && req.status === "pending" && (
                  <Button
                    variant="outline"
                    disabled={isBusy}
                    onClick={() => void handleOpenAny(req)}
                  >
                    {t("Open to any Agent", "放开认领")}
                  </Button>
                )}
                {models.length > 0 && (
                  <div className="pending-redraw-run">
                    <select
                      value={activeModelId}
                      disabled={isBusy}
                      onChange={(e) =>
                        setSelectedModel((prev) => ({
                          ...prev,
                          [req.id]: e.target.value,
                        }))
                      }
                    >
                      {models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                    <Button
                      variant="outline"
                      disabled={isBusy}
                      onClick={() => void handleRunModel(req)}
                    >
                      {isBusy ? (
                        <LoaderCircle size={13} className="spin" />
                      ) : (
                        t("Run now", "改用模型重绘")
                      )}
                    </Button>
                  </div>
                )}
                <IconButton
                  icon={X}
                  label={t("Cancel request", "取消请求")}
                  disabled={isBusy}
                  onClick={() => void handleCancel(req)}
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
