/**
 * The instruction board workspace: a shared canvas where the operator marks
 * run assets, boxes regions, draws relations and writes literal direction for
 * the agents. Saves write the canonical document back to the server; the
 * server compiles it into the prompt digest shown in the side panel.
 */
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  createShapeId,
  DefaultColorStyle,
  DefaultDashStyle,
  renderPlaintextFromRichText,
  Tldraw,
  useValue,
  type Editor,
  type TLShape,
  type TLShapeId,
} from "tldraw";
import {
  inferBriefMediaHue,
  paletteForNode,
  TURN_LEGEND_STEPS,
} from "./board-visual";
import { BriefCardPreviewCard } from "./components/BriefCardPreview";
import "tldraw/tldraw.css";
import {
  AlignHorizontalSpaceAround,
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Bot,
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  FilePlus2,
  Frame,
  Hand,
  History,
  Image as ImageIcon,
  Layers,
  LayoutTemplate,
  LoaderCircle,
  Maximize2,
  Minimize2,
  MousePointer2,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Redo2,
  RefreshCw,
  Save,
  Scaling,
  Search,
  Sparkles,
  SquareDashed,
  StickyNote,
  Trash2,
  Type as TypeIcon,
  Undo2,
  Upload,
  Video,
  Wrench,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Button } from "./components/ui/button";
import { useI18n } from "./i18n";
import { api, type RunMedia } from "./data";
import {
  getItemMediaList,
  resolveInspirationMediaUrl,
  type InspirationItem,
  type InspirationListResponse,
} from "./inspirations-data";
import {
  circledMark,
  compileBoard,
  createBoardDoc,
  deleteBoardDoc,
  fetchBoardAssets,
  fetchBoardDoc,
  fetchBoardDocEvents,
  fetchBoardDocRevision,
  fetchBoardDocRevisions,
  fetchBoardTabs,
  isVideoUri,
  mediaUrl,
  newBoardId,
  renameBoardDoc,
  saveBoard,
  saveBoardDoc,
  type BoardBriefField,
  type BoardDocRevisionItem,
  type BoardEvent,
  type BoardItem,
  type BoardPayload,
  type BoardRole,
  type BoardScene,
  type BoardTab,
  type BriefSection,
} from "./boards";
import {
  ASSET_SHAPE,
  BRIEF_CARD_WIDTH,
  BRIEF_SHAPE,
  REGION_SHAPE,
  REGION_TOOL,
  STAGE_SHAPE,
  boardShapeUtils,
  boardTools,
  metaOf,
} from "./board-shapes";
import { loadScene, readScene } from "./board-mapping";
import {
  defaultCameraLightingState,
  mergeCameraLightingIntoFields,
} from "./camera-lighting";
import {
  ASSET_CATEGORY_PROFILES,
  compactMetricSpecText,
  compactSpecialModText,
  createReusableAsset,
  defaultSlotsForCategory,
  fetchReusableAssets,
  mergeAssetLockIntoFields,
  saveDimensionCard,
  updateReusableAsset,
  type AssetLockState,
  type ReusableAssetRecord,
} from "./dimension-lock";
import type { BoardVideoLayer, VideoTarget } from "./video-data";

export type BoardTarget = {
  runId: string;
  title?: string;
};

const MAX_MARK = 99;
const SNAPSHOT_BUDGET = 2_900_000;
const VideoStudio = lazy(() => import("./VideoEditor"));

const ROLES: { value: BoardRole; en: string; zh: string }[] = [
  { value: "source", en: "Source", zh: "主体素材" },
  { value: "reference", en: "Reference", zh: "参考" },
  { value: "style", en: "Style", zh: "风格" },
  { value: "output", en: "Output", zh: "输出目标" },
];

function serializeComparableScene(scene: BoardScene): string {
  return JSON.stringify({
    version: scene.version,
    goal: scene.goal,
    goal_created_by: scene.goal_created_by,
    items: scene.items,
    links: scene.links,
  });
}

function emptyScene(): BoardScene {
  return {
    version: 1,
    goal: "",
    items: [],
    links: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  };
}

/** Swap the canvas to another document; loadScene only ever adds shapes. */
function replaceScene(editor: Editor, scene: BoardScene) {
  const existing = [...editor.getCurrentPageShapeIds()];
  if (existing.length) editor.deleteShapes(existing);
  loadScene(editor, scene);
}

function shortHash(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }
  return (hash >>> 0).toString(36);
}

function formatAssetLabel(
  media: RunMedia,
  index: number,
  caption: string | undefined,
  t: (en: string, zh: string) => string,
): string {
  const cleanedCaption = (caption || "").trim();
  if (cleanedCaption) return cleanedCaption;
  const filename = (media.uri.split(/[\\/]/).pop() || "").trim();
  const stem = filename.replace(/\.[^.]+$/, "");
  const looksOpaqueHash =
    (/^[0-9a-f]{16,}$/i.test(stem) && /\d/.test(stem)) ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/i.test(stem);
  if (!filename || looksOpaqueHash) {
    return media.source === "generated"
      ? t(`Generated ${index + 1}`, `生成素材 ${index + 1}`)
      : t(`Reference ${index + 1}`, `参考素材 ${index + 1}`);
  }
  return filename;
}

function safeRichTextPreview(editor: Editor | null, shape: TLShape): string {
  if (!editor) return "";
  try {
    const richText = (shape.props as { richText?: unknown }).richText;
    if (!richText) return "";
    return renderPlaintextFromRichText(
      editor,
      richText as Parameters<typeof renderPlaintextFromRichText>[1],
    )
      .replace(/\s+/g, " ")
      .trim();
  } catch {
    return "";
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("image failed"));
    image.src = src;
  });
}

function nextNumberedName(
  existingNames: Iterable<string>,
  rawName: string,
  fallbackBase: string,
  alwaysNumber = false,
): string {
  const used = new Set<string>();
  for (const name of existingNames) {
    const trimmed = name.trim();
    if (trimmed) used.add(trimmed.toLowerCase());
  }
  const trimmed = rawName.trim();
  const hasNumberSuffix = /\s+\d+$/.test(trimmed);
  const base =
    (trimmed || fallbackBase).replace(/\s+\d+$/, "").trim() || fallbackBase;
  if (!trimmed || alwaysNumber) {
    let n = 1;
    while (used.has(`${base} ${n}`.toLowerCase())) n += 1;
    return `${base} ${n}`;
  }
  if (!used.has(trimmed.toLowerCase())) return trimmed;
  let n = hasNumberSuffix ? 1 : 2;
  while (used.has(`${base} ${n}`.toLowerCase())) n += 1;
  return `${base} ${n}`;
}

function nextMark(editor: Editor) {
  const used = new Set(
    editor
      .getCurrentPageShapes()
      .filter((shape) => shape.type === ASSET_SHAPE)
      .map((shape) => Number((shape.props as { mark?: number }).mark ?? 0)),
  );
  for (let mark = 1; mark <= MAX_MARK; mark += 1) {
    if (!used.has(mark)) return mark;
  }
  return null;
}

const ASSET_GAP = 40;

type AssetEntry = { shape: TLShape; bounds: NonNullable<ReturnType<Editor["getShapePageBounds"]>> };

function assetEntries(editor: Editor): AssetEntry[] {
  const entries: AssetEntry[] = [];
  for (const shape of editor.getCurrentPageShapes()) {
    if (shape.type !== ASSET_SHAPE) continue;
    const bounds = editor.getShapePageBounds(shape);
    if (bounds) entries.push({ shape, bounds });
  }
  return entries;
}

function unionOf(entries: AssetEntry[]) {
  const boxes = entries.map((entry) => entry.bounds);
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  const maxX = Math.max(...boxes.map((box) => box.maxX));
  const maxY = Math.max(...boxes.map((box) => box.maxY));
  return { x, y, w: maxX - x, h: maxY - y };
}

/** New assets join a single horizontal row, so they never cover each other. */
function nextAssetPosition(editor: Editor, width: number, height: number) {
  const viewport = editor.getViewportPageBounds();
  const entries = assetEntries(editor);
  if (!entries.length) {
    return {
      x: viewport.center.x - width / 2,
      y: viewport.center.y - height / 2,
    };
  }
  return {
    x: Math.max(...entries.map((entry) => entry.bounds.maxX)) + ASSET_GAP,
    y: Math.min(...entries.map((entry) => entry.bounds.y)),
  };
}

/** Arrange selected assets (or all assets when fewer than 2 are selected)
 * into clean horizontal rows, keeping parent frames isolated. */
function tidyAssets(editor: Editor) {
  const selectedAssets = editor
    .getSelectedShapes()
    .filter((shape) => shape.type === ASSET_SHAPE);
  const selectedIdSet =
    selectedAssets.length >= 2
      ? new Set(selectedAssets.map((shape) => shape.id))
      : null;

  const entries = assetEntries(editor).filter(
    ({ shape }) => !selectedIdSet || selectedIdSet.has(shape.id),
  );
  if (entries.length < 2) return;

  const byParent = new Map<TLShape["parentId"], AssetEntry[]>();
  for (const entry of entries) {
    const group = byParent.get(entry.shape.parentId) ?? [];
    group.push(entry);
    byParent.set(entry.shape.parentId, group);
  }

  const groups = [...byParent.values()].filter((group) => group.length >= 2);
  if (!groups.length) return;

  const arrangedIds = new Set<TLShapeId>();
  editor.run(() => {
    for (const group of groups) {
      group.sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
      const startX = group[0].bounds.x;
      const top = Math.min(...group.map((entry) => entry.bounds.y));
      let cursor = startX;
      for (const { shape, bounds } of group) {
        arrangedIds.add(shape.id);
        const dx = cursor - bounds.x;
        const dy = top - bounds.y;
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
          editor.updateShape({
            id: shape.id,
            type: shape.type,
            x: shape.x + dx,
            y: shape.y + dy,
          });
        }
        cursor += bounds.w + ASSET_GAP;
      }
    }
  });

  const arranged = assetEntries(editor).filter(({ shape }) =>
    arrangedIds.has(shape.id),
  );
  if (arranged.length) {
    editor.zoomToBounds(unionOf(arranged), {
      inset: 100,
      animation: { duration: 220 },
    });
  }
}

async function exportSnapshot(editor: Editor) {
  const ids = [...editor.getCurrentPageShapeIds()];
  if (!ids.length) return "";
  const attempts = [
    { pixelRatio: 1.5, quality: 0.8 },
    { pixelRatio: 1, quality: 0.6 },
  ];
  for (const attempt of attempts) {
    try {
      const { url } = await editor.toImageDataUrl(ids, {
        format: "jpeg",
        background: true,
        ...attempt,
      });
      if (url.length <= SNAPSHOT_BUDGET) return url;
    } catch {
      /* A video frame or a cross-origin image can make rasterizing fail. */
    }
  }
  return "";
}

export function InstructionBoard({
  target,
  close,
  notify,
  embedded = false,
  demo = false,
  demoScene,
  onBoardSaved,
  onMediaChanged,
}: {
  target: BoardTarget;
  close?: () => void;
  notify?: (message: string) => void;
  embedded?: boolean;
  demo?: boolean;
  demoScene?: BoardScene;
  onBoardSaved?: (payload: BoardPayload) => void;
  onMediaChanged?: () => void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [loading, setLoading] = useState(!demo);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [board, setBoard] = useState<BoardPayload | null>(null);
  const [title, setTitle] = useState(target.title ?? "");
  const [goal, setGoal] = useState("");
  const [dirty, setDirty] = useState(false);
  const [autoSaveState, setAutoSaveState] = useState<
    "idle" | "pending" | "saving" | "saved" | "paused_region" | "conflict" | "error"
  >("idle");
  const [digest, setDigest] = useState("");
  const [trace, setTrace] = useState<BoardEvent[]>([]);
  const [traceError, setTraceError] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem("crispy:board-sidebar-width"));
      if (Number.isFinite(saved) && saved >= 220 && saved <= 560) {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 312;
  });
  const [sidebarResizing, setSidebarResizing] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  const SIDEBAR_DEFAULT_WIDTH = 312;
  const SIDEBAR_MIN_WIDTH = 220;
  const SIDEBAR_MAX_WIDTH = 560;
  const SIDEBAR_WIDTH_STORAGE_KEY = "crispy:board-sidebar-width";

  const startSidebarResize = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();
      const startX = event.clientX;
      const startWidth = sidebarWidth;
      const maxWidth = Math.max(
        SIDEBAR_MIN_WIDTH,
        Math.min(SIDEBAR_MAX_WIDTH, (bodyRef.current?.clientWidth ?? 1200) - 360),
      );
      let latestWidth = startWidth;
      setSidebarResizing(true);
      const prevCursor = document.body.style.cursor;
      const prevUserSelect = document.body.style.userSelect;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";

      const onMove = (moveEvent: PointerEvent) => {
        const next = Math.round(
          Math.max(SIDEBAR_MIN_WIDTH, Math.min(maxWidth, startWidth + (moveEvent.clientX - startX))),
        );
        latestWidth = next;
        setSidebarWidth(next);
      };

      const onEnd = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onEnd);
        window.removeEventListener("pointercancel", onEnd);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevUserSelect;
        setSidebarResizing(false);
        try {
          window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(latestWidth));
        } catch {
          // ignore storage errors
        }
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onEnd);
      window.addEventListener("pointercancel", onEnd);
    },
    [sidebarWidth],
  );
  const [sidebarTab, setSidebarTab] = useState<"board" | "assets" | "agent">("board");
  const [assetFilter, setAssetFilter] = useState<"all" | "on_board" | "unused">("all");
  const [inspectorDismissedId, setInspectorDismissedId] = useState<TLShapeId | null>(null);
  const [assets, setAssets] = useState<RunMedia[]>([]);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [inspirationPickerOpen, setInspirationPickerOpen] = useState(false);
  const [inspirationItems, setInspirationItems] = useState<InspirationItem[]>([]);
  const [inspirationLoading, setInspirationLoading] = useState(false);
  const [inspirationQuery, setInspirationQuery] = useState("");
  const [kbPickerModal, setKbPickerModal] = useState<{
    shapeId: TLShapeId;
    state: AssetLockState;
  } | null>(null);
  const [kbAssets, setKbAssets] = useState<ReusableAssetRecord[]>([]);
  const [kbLoading, setKbLoading] = useState(false);
  const [kbQuery, setKbQuery] = useState("");
  const [kbPromoteModal, setKbPromoteModal] = useState<{
    shapeId: TLShapeId;
    state: AssetLockState;
    name: string;
    scope: "project" | "shared";
    busy: boolean;
  } | null>(null);
  const [deletingAssetUri, setDeletingAssetUri] = useState<string | null>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<TLShape[]>([]);
  const [composition, setComposition] = useState<VideoTarget | null>(null);
  const compositionTrigger = useRef<HTMLButtonElement>(null);
  const [version, setVersion] = useState(0);
  const [focusedRegion, setFocusedRegion] = useState<TLShapeId | null>(null);
  const [tabs, setTabs] = useState<BoardTab[]>([]);
  const [activeBoardId, setActiveBoardId] = useState<string | null>(null);
  const [tabMenuOpen, setTabMenuOpen] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<BoardDocRevisionItem[]>([]);
  const [historyBusy, setHistoryBusy] = useState(false);

  const titleRef = useRef(title);
  const goalRef = useRef(goal);
  const dirtyRef = useRef(false);
  const busyRef = useRef(false);
  const internalRef = useRef(false);
  const expectedRevisionRef = useRef<number | null>(null);
  const unmanagedRef = useRef<BoardItem[]>([]);
  const loadedEditorRef = useRef<Editor | null>(null);
  const loadedBoardKeyRef = useRef<string | null>(null);
  const frameRef = useRef(0);
  const dirtyCheckRef = useRef(0);
  const autoSaveTimerRef = useRef(0);
  const suppressAutoSaveRef = useRef(false);
  const savedSceneRef = useRef("");
  const savedTitleRef = useRef("");
  const lastRemoteRevisionRef = useRef<number | null>(null);
  const isEditingOrInteracting = useValue(
    "board auto save busy",
    () =>
      editor
        ? Boolean(editor.getEditingShapeId()) ||
          editor.isInAny(
            "select.translating",
            "select.resizing",
            "select.rotating",
            "select.brushing",
            "draw.drawing",
            "arrow.pointing",
            "frame.pointing",
            "board-region-tool.pointing",
          )
        : false,
    [editor],
  );

  useEffect(() => {
    titleRef.current = title;
  }, [title]);
  useEffect(() => {
    goalRef.current = goal;
  }, [goal]);
  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  /** Swap the active document into the workspace state. */
  const applyBoard = useCallback(
    (payload: BoardPayload | null) => {
      setBoard(payload);
      setTitle(payload ? payload.title || (target.title ?? "") : (target.title ?? ""));
      setGoal(payload?.scene.goal || "");
      setDigest(payload?.compiled?.digest || "");
      setHistoryOpen(false);
      setFocusedRegion(null);
      expectedRevisionRef.current = payload ? payload.revision : null;
      unmanagedRef.current = [];
      lastRemoteRevisionRef.current = null;
      suppressAutoSaveRef.current = false;
      dirtyRef.current = false;
      setDirty(false);
      setAutoSaveState(payload && payload.revision > 0 ? "saved" : "idle");
    },
    [target.title],
  );

  /** Apply a revision another writer saved while this board is open. */
  const applyRemoteBoard = useCallback(
    (payload: BoardPayload) => {
      if (!editor) return;
      internalRef.current = true;
      try {
        editor.run(() => replaceScene(editor, payload.scene), {
          history: "ignore",
        });
      } finally {
        internalRef.current = false;
      }
      // Undo must not step back into a scene the agent has already replaced.
      editor.clearHistory();
      editor.selectNone();
      loadedEditorRef.current = editor;
      loadedBoardKeyRef.current = payload.id;
      applyBoard(payload);
      savedSceneRef.current = serializeComparableScene(
        readScene(editor, {
          goal: payload.scene.goal,
          unmanaged: [],
        }).scene,
      );
      savedTitleRef.current = (payload.title || "").trim();
      setTabs((current) =>
        current.map((tab) =>
          tab.id === payload.id
            ? { ...tab, revision: payload.revision, updated_at: payload.updated_at ?? tab.updated_at }
            : tab,
        ),
      );
      setVersion((value) => value + 1);
      setNotice(
        t(
          `Agent updated this board · r${payload.revision}`,
          `Agent 已更新白板 · 第 ${payload.revision} 版`,
        ),
      );
    },
    [applyBoard, editor, t],
  );

  const confirmDiscard = useCallback(() => {
    if (!dirtyRef.current) return true;
    return window.confirm(
      t(
        "Discard the unsaved changes on this board?",
        "放弃白板上未保存的修改？",
      ),
    );
  }, [t]);

  const scheduleRender = useCallback(() => {
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      setVersion((value) => value + 1);
    });
  }, []);

  // Canvas bookkeeping (label measurement, binding updates) can touch the
  // store right after a save without changing what the board means. Compare
  // the document with the saved scene before showing "changes since".
  const scheduleDirtyCheck = useCallback(() => {
    if (dirtyCheckRef.current) window.clearTimeout(dirtyCheckRef.current);
    dirtyCheckRef.current = window.setTimeout(() => {
      if (!editor || !savedSceneRef.current) return;
      try {
        const { scene } = readScene(editor, {
          goal: goalRef.current,
          unmanaged: unmanagedRef.current,
        });
        const same =
          serializeComparableScene(scene) === savedSceneRef.current &&
          titleRef.current.trim() === savedTitleRef.current;
        dirtyRef.current = !same;
        setDirty(!same);
        if (same && !busyRef.current) {
          setAutoSaveState(expectedRevisionRef.current ? "saved" : "idle");
        }
      } catch {
        // Keep the change marked dirty if the document cannot be read.
      }
    }, 300);
  }, [editor]);

  const loadTrace = useCallback(async () => {
    if (demo || !activeBoardId) {
      setTrace([]);
      setTraceError("");
      return;
    }
    try {
      setTrace(await fetchBoardDocEvents(target.runId, activeBoardId));
      setTraceError("");
    } catch (eventError) {
      setTraceError((eventError as Error).message);
    }
  }, [activeBoardId, demo, target.runId]);

  // Poll while the board is open so a stage or MCP agent that reads/edits it shows up live.
  useEffect(() => {
    if (demo) return;
    void loadTrace();
    const intervalMs = sidebarTab === "agent" ? 4000 : 8000;
    const timer = window.setInterval(() => void loadTrace(), intervalMs);
    return () => window.clearInterval(timer);
  }, [demo, loadTrace, sidebarTab]);

  // Poll the open document so a stage agent's canvas writes appear live.
  // Never replace unsaved local work: show a conflict notice instead.
  useEffect(() => {
    if (demo || !editor || loading || error || !activeBoardId) return;
    let cancelled = false;
    const checkRemote = async () => {
      if (busyRef.current || editor.getEditingShapeId()) return;
      try {
        const payload = await fetchBoardDoc(target.runId, activeBoardId);
        if (cancelled || !payload) return;
        const current = expectedRevisionRef.current ?? 0;
        if (payload.revision <= current) return;
        // Unsaved local work wins: keep the canvas and warn instead of
        // replacing it, but still learn that a newer revision exists.
        if (dirtyRef.current || busyRef.current || editor.getEditingShapeId()) {
          if (lastRemoteRevisionRef.current !== payload.revision) {
            lastRemoteRevisionRef.current = payload.revision;
            setNotice(
              t(
                `Agent updated this board · r${payload.revision}. Save your edits first to avoid a conflict.`,
                `Agent 已更新白板 · 第 ${payload.revision} 版。先保存本地修改，避免冲突。`,
              ),
            );
          }
          return;
        }
        applyRemoteBoard(payload);
      } catch {
        // A poll failure is not worth interrupting the operator.
      }
    };
    const timer = window.setInterval(() => void checkRemote(), 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    activeBoardId,
    applyRemoteBoard,
    demo,
    editor,
    error,
    loading,
    t,
    target.runId,
  ]);

  useEffect(() => {
    if (demo) {
      const scene = demoScene ?? emptyScene();
      const synthetic: BoardPayload = {
        id: `demo-board-${target.runId}`,
        run_id: target.runId,
        workspace_id: "demo",
        title: target.title || "Brief & Canvas",
        revision: 1,
        stage_scope: null,
        snapshot_uri: "",
        scene,
        compiled: {
          revision: 1,
          digest: "",
          brief_cards: [],
          assets: [],
          regions: [],
          links: [],
          stage_nodes: [],
          snapshot_uri: "",
        },
        created_at: null,
        updated_at: null,
      };
      setTabs([
        {
          id: synthetic.id,
          run_id: target.runId,
          title: synthetic.title,
          revision: 1,
          stage_scope: null,
          is_current: true,
          created_at: null,
          updated_at: null,
        },
      ]);
      setActiveBoardId(synthetic.id);
      applyBoard(synthetic);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError("");
    Promise.all([
      fetchBoardTabs(target.runId),
      fetchBoardAssets(target.runId).catch(() => [] as RunMedia[]),
    ])
      .then(async ([tabList, media]) => {
        if (cancelled) return;
        setTabs(tabList);
        setAssets(media);
        const chosen =
          tabList.find((tab) => tab.is_current) ??
          [...tabList].reverse().find((tab) => tab.revision > 0) ??
          tabList[tabList.length - 1] ??
          null;
        if (!chosen) {
          applyBoard(null);
          return;
        }
        try {
          const payload = await fetchBoardDoc(target.runId, chosen.id);
          if (cancelled) return;
          setActiveBoardId(payload.id);
          applyBoard(payload);
        } catch (docError) {
          if (!cancelled) setError((docError as Error).message);
        }
      })
      .catch((loadError: Error) => {
        if (!cancelled) setError(loadError.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [applyBoard, demo, demoScene, target.runId, target.title]);

  // Load the active document into the mounted editor. Switching tabs swaps the
  // scene and resets history so undo cannot reach into another board.
  useEffect(() => {
    if (!editor || loading || error) return;
    const boardKey = board?.id ?? "new";
    if (loadedEditorRef.current === editor && loadedBoardKeyRef.current === boardKey) {
      return;
    }
    const switching = loadedBoardKeyRef.current !== null;
    loadedEditorRef.current = editor;
    loadedBoardKeyRef.current = boardKey;

    const scene = board?.scene ?? emptyScene();
    // Programmatic load events must not read as operator edits.
    internalRef.current = true;
    try {
      if (switching) {
        replaceScene(editor, scene);
        // Undo must not reach back into another tab's document.
        editor.clearHistory();
      } else {
        loadScene(editor, scene);
      }
    } finally {
      internalRef.current = false;
    }
    editor.selectNone();
    // A fresh document is, by definition, in sync with what the server has.
    savedSceneRef.current = serializeComparableScene(
      readScene(editor, {
        goal: goalRef.current,
        unmanaged: unmanagedRef.current,
      }).scene,
    );
    savedTitleRef.current = titleRef.current.trim();
    // The store listeners below are registered after the load, so tick the
    // sidebar once to reflect the shapes that were just created.
    setVersion((value) => value + 1);
  }, [editor, loading, error, board]);

  // Track operator edits for the dirty flag. This must live in its own effect:
  // a remote agent save refreshes `board`, which re-runs the loader above but
  // must not tear these listeners down with it.
  useEffect(() => {
    if (!editor || loading || error) return;
    const offBeforeCreate = editor.sideEffects.registerBeforeCreateHandler(
      "shape",
      (shape, source) => {
        if (source !== "user" || internalRef.current) return shape;
        if (shape.type === "frame") {
          const props = shape.props as { name?: string };
          const raw = String(props.name ?? "");
          const existingNames = editor
            .getCurrentPageShapes()
            .filter((s) => s.type === "frame" && s.id !== shape.id)
            .map((s) => String((s.props as { name?: string }).name || ""));
          const nextName = nextNumberedName(
            existingNames,
            raw,
            t("Frame", "画框"),
            !raw.trim(),
          );
          if (nextName !== raw) {
            return { ...shape, props: { ...shape.props, name: nextName } };
          }
        } else if (shape.type === BRIEF_SHAPE) {
          const props = shape.props as { title?: string };
          const raw = String(props.title ?? "");
          const existingTitles = editor
            .getCurrentPageShapes()
            .filter((s) => s.type === BRIEF_SHAPE && s.id !== shape.id)
            .map((s) => String((s.props as { title?: string }).title || ""));
          const nextTitle = nextNumberedName(
            existingTitles,
            raw,
            t("Requirement Card", "需求卡片"),
            !raw.trim(),
          );
          if (nextTitle !== raw) {
            return { ...shape, props: { ...shape.props, title: nextTitle } };
          }
        }
        return shape;
      },
    );
    const offDocument = editor.store.listen(
      (entry) => {
        if (entry.source !== "user") return;
        if (!internalRef.current) {
          suppressAutoSaveRef.current = false;
          dirtyRef.current = true;
          setDirty(true);
          setAutoSaveState("pending");
          scheduleDirtyCheck();
        }
        scheduleRender();
      },
      { scope: "document" },
    );
    const offSession = editor.store.listen(
      () => {
        const shapes = editor
          .getSelectedShapeIds()
          .map((id) => editor.getShape(id))
          .filter((shape): shape is TLShape => Boolean(shape));
        setSelected(shapes);
      },
      { scope: "session", source: "all" },
    );
    return () => {
      offBeforeCreate();
      offDocument();
      offSession();
    };
  }, [editor, loading, error, scheduleRender, scheduleDirtyCheck, t]);

  useEffect(() => {
    const onNotice = (event: Event) => {
      setNotice((event as CustomEvent<string>).detail || "");
    };
    const onFocusRegion = (event: Event) => {
      setFocusedRegion((event as CustomEvent<TLShapeId>).detail ?? null);
    };
    window.addEventListener("crispy-board-notice", onNotice);
    window.addEventListener("crispy-board-focus-region", onFocusRegion);
    return () => {
      window.removeEventListener("crispy-board-notice", onNotice);
      window.removeEventListener("crispy-board-focus-region", onFocusRegion);
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (embedded && !expanded) {
      return () => {
        if (dirtyCheckRef.current) window.clearTimeout(dirtyCheckRef.current);
        if (autoSaveTimerRef.current) window.clearTimeout(autoSaveTimerRef.current);
      };
    }
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
      if (dirtyCheckRef.current) window.clearTimeout(dirtyCheckRef.current);
      if (autoSaveTimerRef.current) window.clearTimeout(autoSaveTimerRef.current);
    };
  }, [embedded, expanded]);

  const saveNow = useCallback(async (options: { auto?: boolean } = {}) => {
    const isAuto = Boolean(options.auto);
    if (!editor || busyRef.current) return;
    if (isAuto) {
      if (
        editor.getEditingShapeId() ||
        editor.isInAny(
          "select.translating",
          "select.resizing",
          "select.rotating",
          "select.brushing",
          "draw.drawing",
          "arrow.pointing",
          "frame.pointing",
          "board-region-tool.pointing",
        )
      ) {
        return;
      }
    } else {
      suppressAutoSaveRef.current = false;
      // Commit an in-progress text or label edit first; otherwise its final
      // store update lands after the snapshot and marks the board dirty again.
      if (editor.getEditingShapeId()) {
        (document.activeElement as HTMLElement | null)?.blur();
        editor.setEditingShape(null);
      }
    }
    const emptyRegions = editor
      .getCurrentPageShapes()
      .filter(
        (shape) =>
          shape.type === REGION_SHAPE &&
          !String((shape.props as { note?: string }).note ?? "").trim(),
      );
    if (emptyRegions.length) {
      if (isAuto) {
        setAutoSaveState("paused_region");
        return;
      }
      editor.select(emptyRegions[0].id);
      fitShape(editor, emptyRegions[0]);
      setFocusedRegion(emptyRegions[0].id);
      setNotice(
        t(
          "Every marked area needs one sentence: what should change there?",
          "每个框选区域都要写一句话：这里要怎么改？",
        ),
      );
      return;
    }

    const { scene, warnings, assignments } = readScene(editor, {
      goal: goalRef.current,
      unmanaged: unmanagedRef.current,
    });
    if (
      isAuto &&
      (!board || board.revision === 0) &&
      scene.items.length === 0 &&
      !scene.goal.trim()
    ) {
      return;
    }

    setBusy(true);
    setAutoSaveState("saving");
    if (!isAuto) setNotice("");
    try {
      const marks = scene.items
        .filter((item) => item.type === "asset")
        .map((item) => item.mark);
      if (new Set(marks).size !== marks.length) {
        throw new Error(
          t(
            "Two assets share the same number. Give each asset its own number.",
            "有两个素材用了同一个编号，请给每个素材不同的编号。",
          ),
        );
      }
      const comparableAttempt = serializeComparableScene(scene);
      const titleAttempt = titleRef.current.trim();
      const snapshot = await exportSnapshot(editor);
      if (demo) {
        const nextRevision = (board?.revision ?? 0) + 1;
        const saved: BoardPayload = {
          id: board?.id ?? `demo-board-${target.runId}`,
          run_id: target.runId,
          workspace_id: "demo",
          title: titleAttempt || "Brief & Canvas",
          revision: nextRevision,
          stage_scope: null,
          snapshot_uri: snapshot,
          scene,
          compiled: {
            revision: nextRevision,
            digest: scene.goal || "",
            brief_cards: [],
            assets: [],
            regions: [],
            links: [],
            stage_nodes: [],
            snapshot_uri: snapshot,
          },
          created_at: board?.created_at ?? new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        expectedRevisionRef.current = nextRevision;
        loadedEditorRef.current = editor;
        loadedBoardKeyRef.current = saved.id;
        setActiveBoardId(saved.id);
        savedSceneRef.current = comparableAttempt;
        savedTitleRef.current = saved.title;
        setBoard(saved);
        const latestComparable = serializeComparableScene(
          readScene(editor, {
            goal: goalRef.current,
            unmanaged: unmanagedRef.current,
          }).scene,
        );
        const stillDirty =
          latestComparable !== savedSceneRef.current ||
          titleRef.current.trim() !== savedTitleRef.current;
        dirtyRef.current = stillDirty;
        setDirty(stillDirty);
        setAutoSaveState(stillDirty ? "pending" : "saved");
        onBoardSaved?.(saved);
        if (!isAuto) {
          notify?.(
            t(
              `Demo board saved · revision ${saved.revision}`,
              `演示白板已保存 · 第 ${saved.revision} 版`,
            ),
          );
          setNotice(t("Saved locally in demo mode.", "已在演示模式下保存。"));
        }
        return;
      }
      const payload = {
        scene,
        title: titleAttempt,
        actor: "human",
        expected_revision: expectedRevisionRef.current,
        snapshot,
      };
      const saved = activeBoardId
        ? await saveBoardDoc(target.runId, activeBoardId, payload)
        : await saveBoard(target.runId, payload);
      expectedRevisionRef.current = saved.revision;
      // The canvas already holds this document, so remember it as loaded and
      // keep the selection the operator had before saving.
      loadedEditorRef.current = editor;
      loadedBoardKeyRef.current = saved.id;
      setActiveBoardId(saved.id);
      savedSceneRef.current = comparableAttempt;
      const savedTitle = saved.title || titleAttempt;
      titleRef.current = savedTitle;
      savedTitleRef.current = savedTitle;
      setTitle(savedTitle);
      setBoard(saved);
      setDigest(saved.compiled?.digest || "");
      void fetchBoardDocEvents(target.runId, saved.id)
        .then(setTrace)
        .catch((traceError: Error) => setTraceError(traceError.message));
      void fetchBoardTabs(target.runId).then(setTabs).catch(() => undefined);

      if (assignments.length) {
        internalRef.current = true;
        editor.run(
          () => {
            for (const [shapeId, id, key] of assignments) {
              const shape = editor.getShape(shapeId);
              if (!shape) continue;
              const meta = shape.meta as { boardId?: string; linkId?: string };
              if (meta[key]) continue;
              editor.updateShape({
                id: shapeId,
                type: shape.type,
                meta: { ...shape.meta, [key]: id },
              });
            }
          },
          { history: "ignore" },
        );
        internalRef.current = false;
      }

      const latestComparable = serializeComparableScene(
        readScene(editor, {
          goal: goalRef.current,
          unmanaged: unmanagedRef.current,
        }).scene,
      );
      const stillDirty =
        latestComparable !== savedSceneRef.current ||
        titleRef.current.trim() !== savedTitleRef.current;
      dirtyRef.current = stillDirty;
      setDirty(stillDirty);
      setAutoSaveState(stillDirty ? "pending" : "saved");

      if (!isAuto) {
        notify?.(
          t(
            `Instruction board saved · revision ${saved.revision}`,
            `指令白板已保存 · 第 ${saved.revision} 版`,
          ),
        );
      }
      onBoardSaved?.(saved);
      if (warnings.length) {
        setNotice(warnings[0]);
      } else if (!isAuto) {
        setNotice(t("Saved. Your agent will read the latest brief and snapshot.", "已保存，agent 将读取最新的需求卡与画布快照。"));
      }
    } catch (saveError) {
      const message = (saveError as Error).message;
      const status = (saveError as Error & { status?: number }).status;
      if (status === 409) {
        suppressAutoSaveRef.current = true;
        setAutoSaveState("conflict");
        setNotice(
          t(
            "Someone saved a newer revision. Save manually or reopen the board to get the latest.",
            "白板已被更新到更新的版本。请手动保存或重新打开以获取最新版本。",
          ),
        );
      } else {
        setAutoSaveState("error");
        setNotice(message);
      }
    } finally {
      setBusy(false);
    }
  }, [activeBoardId, board, demo, editor, notify, onBoardSaved, t, target.runId]);

  useEffect(() => {
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = 0;
    }
    if (
      !dirty ||
      busy ||
      loading ||
      Boolean(error) ||
      !editor ||
      suppressAutoSaveRef.current ||
      isEditingOrInteracting
    ) {
      return;
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = 0;
      void saveNow({ auto: true });
    }, 1400);
    return () => {
      if (autoSaveTimerRef.current) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = 0;
      }
    };
  }, [dirty, busy, loading, error, editor, version, goal, title, isEditingOrInteracting, saveNow]);

  useEffect(() => {
    if (composition) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void saveNow();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [composition, saveNow]);

  const closeBoard = useCallback(async () => {
    if (!close) return;
    if (dirtyRef.current && !suppressAutoSaveRef.current) {
      await saveNow({ auto: true });
    }
    if (
      dirtyRef.current &&
      !window.confirm(
        t(
          "Discard the unsaved changes on this board?",
          "放弃白板上未保存的修改？",
        ),
      )
    ) {
      return;
    }
    close();
  }, [close, saveNow, t]);

  const openTab = useCallback(
    async (tab: BoardTab) => {
      if (tab.id === activeBoardId || busyRef.current) return;
      if (dirtyRef.current && !suppressAutoSaveRef.current) {
        await saveNow({ auto: true });
      }
      if (!confirmDiscard()) return;
      setBusy(true);
      setTabMenuOpen(false);
      try {
        const payload = await fetchBoardDoc(target.runId, tab.id);
        setActiveBoardId(payload.id);
        applyBoard(payload);
      } catch (switchError) {
        setNotice((switchError as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [activeBoardId, applyBoard, confirmDiscard, saveNow, target.runId],
  );

  const addTab = useCallback(
    async (kind: "duplicate" | "blank") => {
      if (busyRef.current) return;
      if (dirtyRef.current && !suppressAutoSaveRef.current) {
        await saveNow({ auto: true });
      }
      if (!confirmDiscard()) return;
      setBusy(true);
      setTabMenuOpen(false);
      try {
        const current = tabs.find((tab) => tab.id === activeBoardId);
        const base = current?.title || board?.title || "";
        const title =
          kind === "duplicate" && base
            ? t(`${base} copy`, `${base} 副本`)
            : "";
        const payload = await createBoardDoc(target.runId, {
          ...(kind === "duplicate" && activeBoardId
            ? { source_board_id: activeBoardId, title }
            : {}),
        });
        setTabs(await fetchBoardTabs(target.runId));
        setActiveBoardId(payload.id);
        applyBoard(payload);
        setNotice(
          kind === "duplicate" && activeBoardId
            ? t("Copied this board into a new tab.", "已复制到新的白板标签页。")
            : t("Opened a new board tab.", "已新建白板标签页。"),
        );
      } catch (tabError) {
        setNotice((tabError as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [activeBoardId, applyBoard, board?.title, confirmDiscard, saveNow, t, tabs, target.runId],
  );

  const removeTab = useCallback(
    async (tab: BoardTab) => {
      if (busyRef.current) return;
      const question =
        tab.revision > 0
          ? t(
              "Delete this board tab and all of its saved versions?",
              "删除这个白板标签页和它的所有已保存版本？",
            )
          : t("Delete this empty board tab?", "删除这个空白白板标签页？");
      if (!window.confirm(question)) return;
      setBusy(true);
      try {
        await deleteBoardDoc(target.runId, tab.id);
        const tabList = await fetchBoardTabs(target.runId);
        setTabs(tabList);
        if (tab.id !== activeBoardId) return;
        const next =
          tabList.find((candidate) => candidate.is_current) ??
          [...tabList].reverse().find((candidate) => candidate.revision > 0) ??
          tabList[tabList.length - 1] ??
          null;
        if (next) {
          const payload = await fetchBoardDoc(target.runId, next.id);
          setActiveBoardId(payload.id);
          applyBoard(payload);
        } else {
          setActiveBoardId(null);
          applyBoard(null);
        }
      } catch (tabError) {
        setNotice((tabError as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [activeBoardId, applyBoard, t, target.runId],
  );

  function startRename(tab: BoardTab) {
    setTabMenuOpen(false);
    setHistoryOpen(false);
    setRenamingId(tab.id);
    setRenameValue(tab.title);
  }

  const commitRename = useCallback(async () => {
    const boardId = renamingId;
    if (!boardId) return;
    const nextTitle = renameValue.trim();
    setRenamingId(null);
    const previous = tabs.find((tab) => tab.id === boardId);
    if (!previous || previous.title === nextTitle) return;
    try {
      const saved = await renameBoardDoc(target.runId, boardId, nextTitle);
      setTabs((list) =>
        list.map((tab) =>
          tab.id === boardId ? { ...tab, title: saved.title } : tab,
        ),
      );
      if (boardId === activeBoardId) {
        titleRef.current = saved.title;
        savedTitleRef.current = saved.title;
        setTitle(saved.title);
        setBoard((current) =>
          current && current.id === boardId
            ? { ...current, title: saved.title }
            : current,
        );
        scheduleDirtyCheck();
      }
    } catch (renameError) {
      setNotice((renameError as Error).message);
    }
  }, [
    activeBoardId,
    renameValue,
    renamingId,
    scheduleDirtyCheck,
    tabs,
    target.runId,
  ]);

  const toggleHistory = useCallback(async () => {
    if (!activeBoardId) return;
    if (historyOpen) {
      setHistoryOpen(false);
      return;
    }
    setTabMenuOpen(false);
    setHistoryOpen(true);
    setHistoryBusy(true);
    try {
      setHistory(await fetchBoardDocRevisions(target.runId, activeBoardId));
    } catch (historyError) {
      setNotice((historyError as Error).message);
    } finally {
      setHistoryBusy(false);
    }
  }, [activeBoardId, historyOpen, target.runId]);

  const restoreRevision = useCallback(
    async (item: BoardDocRevisionItem) => {
      if (!editor || !activeBoardId) return;
      if (
        dirtyRef.current &&
        !window.confirm(
          t(
            "Replace the unsaved changes on this board with this version?",
            "用这个版本替换白板上未保存的修改？",
          ),
        )
      ) {
        return;
      }
      try {
        const revision = await fetchBoardDocRevision(
          target.runId,
          activeBoardId,
          item.revision,
        );
        replaceScene(editor, revision.scene);
        editor.selectNone();
        setGoal(revision.scene.goal || "");
        setHistoryOpen(false);
        suppressAutoSaveRef.current = true;
        dirtyRef.current = true;
        setDirty(true);
        setAutoSaveState("pending");
        setNotice(
          t(
            `Loaded r${item.revision} as an unsaved draft. Save to make it the current version.`,
            `已把第 ${item.revision} 版载入为未保存草稿，保存后才会成为当前版本。`,
          ),
        );
      } catch (revisionError) {
        setNotice((revisionError as Error).message);
      }
    },
    [activeBoardId, editor, t, target.runId],
  );

  // Close the tab menu and version popover when clicking elsewhere.
  useEffect(() => {
    if (!tabMenuOpen && !historyOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".board-tabbar")) return;
      setTabMenuOpen(false);
      setHistoryOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [historyOpen, tabMenuOpen]);

  async function addAsset(media: RunMedia, role: BoardRole = "source") {
    if (!editor) return false;
    const existing = editor
      .getCurrentPageShapes()
      .find(
        (shape) =>
          shape.type === ASSET_SHAPE &&
          (shape.props as { uri?: string }).uri === media.uri,
      );
    if (existing) {
      editor.select(existing.id);
      fitShape(editor, existing);
      return true;
    }
    const mark = nextMark(editor);
    if (mark === null) {
      setNotice(t("The board is full (99 numbered assets).", "白板素材已达上限（99 个编号）。"));
      return false;
    }
    const video = isVideoUri(media.uri);
    let width = 360;
    let height = 202;
    if (!video) {
      try {
        const image = await loadImage(mediaUrl(media.uri));
        const scale = Math.min(
          1,
          380 / Math.max(image.naturalWidth, image.naturalHeight),
        );
        width = Math.max(80, Math.round(image.naturalWidth * scale));
        height = Math.max(80, Math.round(image.naturalHeight * scale));
      } catch {
        width = 320;
        height = 400;
      }
    }
    const viewport = editor.getViewportPageBounds();
    const { x, y } = nextAssetPosition(editor, width, height);
    const shapeId = createShapeId();
    editor.createShape({
      id: shapeId,
      type: ASSET_SHAPE,
      x,
      y,
      meta: { boardKind: "asset", boardId: newBoardId("a") },
      props: {
        w: width,
        h: height,
        uri: media.uri,
        assetId: `m_${shortHash(media.uri)}`,
        mark,
        role,
        caption: "",
        mediaKind: video ? "video" : "image",
      },
    });
    editor.select(shapeId);
    // If the row now runs past the visible area, pull back so the new asset is
    // visible without the user having to hunt for it.
    const visible =
      x >= viewport.minX + 8 &&
      y >= viewport.minY + 8 &&
      x + width <= viewport.maxX - 8 &&
      y + height <= viewport.maxY - 8;
    if (!visible) {
      editor.zoomToBounds(unionOf(assetEntries(editor)), {
        inset: 100,
        animation: { duration: 220 },
      });
    }
    return true;
  }

  async function pinVideoOutput(uri: string) {
    const output: RunMedia = { uri, kind: "video", source: "generated" };
    if (!(await addAsset(output, "output"))) {
      throw new Error(t("There is no space for another board asset.", "白板已满，无法放入成片。"));
    }
    setAssets((current) => current.some((asset) => asset.uri === uri) ? current : [...current, output]);
    setNotice(t("Video added. Save the board to keep it in this layout.", "成片已放回白板，保存白板即可保留。"));
  }

  async function addBriefCard(section: BriefSection) {
    if (!editor) return;
    const presets: Record<
      BriefSection,
      { title: [string, string]; fields: [string, string][] }
    > = {
      goal: {
        title: ["Idea & Goal", "核心想法与目标"],
        fields: [
          [t("Objective", "目标"), ""],
          [t("Hook", "核心卖点"), ""],
        ],
      },
      deliverables: {
        title: ["Output Specs", "输出尺寸与规格"],
        fields: [
          ["Media", "Image"],
          ["Preset", "Shopify / Web Hero"],
          ["Aspect Ratio", "16:9"],
          ["Dimensions", "2048×1152 px"],
          ["Resolution", "2K"],
          [t("Format", "形式"), ""],
          [t("Count", "数量"), "3"],
        ],
      },
      channel: {
        title: ["Channel & Audience", "渠道与受众"],
        fields: [
          [t("Channel", "发布渠道"), ""],
          [t("Audience", "目标人群"), ""],
        ],
      },
      constraints: {
        title: ["Must-Haves & Avoid", "必含与禁忌"],
        fields: [
          [t("Must include", "必须包含"), ""],
          [t("Avoid", "避免出现"), ""],
        ],
      },
      copy: {
        title: ["Copy & Tone", "文案与语气"],
        fields: [
          [t("Headline", "主标题"), ""],
          [t("CTA", "行动号召"), ""],
        ],
      },
      references: {
        title: ["Visual Direction", "视觉方向"],
        fields: [
          [t("Style / Mood", "风格氛围"), ""],
          [t("Lighting", "光线与构图"), ""],
        ],
      },
      asset_lock: {
        title: ["Asset Dimensions Lock", "资产维度锁定"],
        fields: mergeAssetLockIntoFields({
          category: "product_object",
          assetId: "",
          assetName: "",
          metricSpec: "",
          specialModification: "",
          slots: defaultSlotsForCategory("product_object", t("en", "zh") === "zh"),
        }).map((f) => [f.label, f.value]),
      },
      camera_lighting: {
        title: ["Camera Lens & Lighting", "镜头与布光引导"],
        fields: mergeCameraLightingIntoFields(
          defaultCameraLightingState("cinematic_editorial"),
          [],
          t("en", "zh") === "zh",
        ).map((f) => [f.label, f.value]),
      },
      brand_vi: {
        title: ["Brand VI Guidance", "品牌 VI 规范"],
        fields: [
          [t("Colors", "配色"), ""],
          [t("Typography", "字体"), ""],
          [t("Avoid", "禁忌"), ""],
        ],
      },
      custom: {
        title: ["Requirement Card", "需求卡片"],
        fields: [[t("Spec", "要求"), ""]],
      },
    };
    const preset = presets[section] ?? presets.custom;
    const existingBriefs = editor
      .getCurrentPageShapes()
      .filter((shape) => shape.type === BRIEF_SHAPE);
    let x = 40;
    let y = 40;
    if (existingBriefs.length) {
      const last = existingBriefs[existingBriefs.length - 1];
      const bounds = editor.getShapePageBounds(last);
      x = bounds ? bounds.x : last.x;
      y = bounds ? bounds.maxY + 24 : last.y + 230;
    } else {
      const vp = editor.getViewportPageBounds();
      x = Math.round(vp.minX + 40);
      y = Math.round(vp.minY + 40);
    }
    const fields: BoardBriefField[] = preset.fields.map(([label, value]) => ({
      label,
      value,
    }));
    const cardWidth = BRIEF_CARD_WIDTH;
    const cardHeight =
      section === "camera_lighting"
        ? 600
        : section === "asset_lock"
          ? 520
          : section === "deliverables"
            ? 430
            : fields.length >= 3
              ? 290
              : 250;
    const existingBriefTitles = existingBriefs.map((shape) =>
      String((shape.props as { title?: string }).title || ""),
    );
    const cardTitle = nextNumberedName(
      existingBriefTitles,
      "",
      t(preset.title[0], preset.title[1]),
      true,
    );
    const shapeId = createShapeId();
    editor.createShape({
      id: shapeId,
      type: BRIEF_SHAPE,
      x,
      y,
      meta: { boardKind: "brief", boardId: newBoardId("br") },
      props: {
        w: cardWidth,
        h: cardHeight,
        section,
        title: cardTitle,
        body: "",
        fieldsJson: JSON.stringify(fields),
      },
    });
    editor.select(shapeId);
    fitShape(editor, editor.getShape(shapeId)!);
  }

  async function refreshMediaAndCanvas(pinned: { uri: string; caption?: string }[]) {
    if (demo) return;
    const media = await fetchBoardAssets(target.runId).catch(() => [] as RunMedia[]);
    setAssets(media);
    if (!dirtyRef.current && activeBoardId && editor) {
      try {
        const latest = await fetchBoardDoc(target.runId, activeBoardId);
        applyRemoteBoard(latest);
      } catch {
        // Fallback: add pinned items locally
      }
    } else if (editor && pinned.length) {
      for (const item of pinned) {
        await addAsset(
          { uri: item.uri, kind: isVideoUri(item.uri) ? "video" : "image", source: "input" },
          "reference",
        );
      }
    }
    onMediaChanged?.();
  }

  async function handleUploadFiles(fileList: FileList | null) {
    if (!fileList?.length) return;
    if (demo) {
      setNotice(t("File upload requires live mode.", "文件上传需要连接本地服务（live 模式）。"));
      return;
    }
    setUploadingFiles(true);
    try {
      const formData = new FormData();
      for (const file of Array.from(fileList)) {
        formData.append("files", file);
      }
      const res = await fetch(
        `/api/tasks/${encodeURIComponent(target.runId)}/files?pin_to_board=true&role=reference`,
        { method: "POST", body: formData },
      );
      if (!res.ok) {
        const msg = await res.text();
        throw new Error(msg || t("Upload failed", "上传失败"));
      }
      const data = (await res.json()) as { pinned?: { uri: string; caption?: string }[] };
      await refreshMediaAndCanvas(data.pinned ?? []);
      setNotice(
        t(
          `Uploaded ${fileList.length} file(s) onto the board.`,
          `已上传 ${fileList.length} 个文件并钉到画布。`,
        ),
      );
    } catch (uploadError) {
      setNotice((uploadError as Error).message);
    } finally {
      setUploadingFiles(false);
    }
  }

  async function openInspirationPicker() {
    setInspirationPickerOpen(true);
    if (demo) return;
    if (inspirationItems.length) return;
    setInspirationLoading(true);
    try {
      const res = await api<InspirationListResponse>("/inspirations?limit=48");
      setInspirationItems(res.items || []);
    } catch (inspError) {
      setNotice((inspError as Error).message);
    } finally {
      setInspirationLoading(false);
    }
  }

  async function handleAttachInspiration(
    item: InspirationItem,
    options: { mediaIndices: number[]; includePrompt: boolean },
  ) {
    if (demo) return;
    setBusy(true);
    try {
      const res = await api<{
        pinned?: { uri: string; caption?: string }[];
        prompt_card_id?: string | null;
      }>(
        `/tasks/${encodeURIComponent(target.runId)}/inspirations/${encodeURIComponent(item.id)}?pin_to_board=true&role=reference`,
        {
          method: "POST",
          body: JSON.stringify({
            media_indices: options.mediaIndices,
            include_prompt: options.includePrompt,
            pin_to_board: true,
            role: "reference",
          }),
        },
      );
      await refreshMediaAndCanvas(res.pinned ?? []);
      setInspirationPickerOpen(false);
      setNotice(
        t(`Added "${item.title}" to board.`, `已将灵感「${item.title}」添加到画布。`),
      );
    } catch (attachError) {
      setNotice((attachError as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteTaskAsset(media: RunMedia) {
    if (demo) {
      setAssets((current) => current.filter((item) => item.uri !== media.uri));
      if (editor) {
        const ids = editor
          .getCurrentPageShapes()
          .filter(
            (shape) =>
              shape.type === ASSET_SHAPE &&
              (shape.props as { uri?: string }).uri === media.uri,
          )
          .map((shape) => shape.id);
        if (ids.length) editor.deleteShapes(ids);
      }
      return;
    }
    setDeletingAssetUri(media.uri);
    try {
      await api(
        `/tasks/${encodeURIComponent(target.runId)}/assets?uri=${encodeURIComponent(media.uri)}&remove_from_boards=true`,
        { method: "DELETE" },
      );
      if (editor && dirtyRef.current) {
        const ids = editor
          .getCurrentPageShapes()
          .filter(
            (shape) =>
              shape.type === ASSET_SHAPE &&
              (shape.props as { uri?: string }).uri === media.uri,
          )
          .map((shape) => shape.id);
        if (ids.length) editor.deleteShapes(ids);
      }
      await refreshMediaAndCanvas([]);
      setNotice(t("Removed asset from task.", "已从任务移除素材。"));
    } catch (rmError) {
      setNotice((rmError as Error).message);
    } finally {
      setDeletingAssetUri(null);
    }
  }

  const refreshDigest = useCallback(async () => {
    if (!editor) return;
    if (demo) {
      const { scene } = readScene(editor, {
        goal: goalRef.current,
        unmanaged: unmanagedRef.current,
      });
      setDigest(scene.goal || t("Demo mode preview", "演示模式预览"));
      return;
    }
    try {
      const { scene } = readScene(editor, {
        goal: goalRef.current,
        unmanaged: unmanagedRef.current,
      });
      const compiled = await compileBoard(target.runId, scene);
      setDigest(compiled.digest);
    } catch (compileError) {
      setNotice((compileError as Error).message);
    }
  }, [demo, editor, t, target.runId]);

  useEffect(() => {
    if (sidebarTab === "agent" && editor && !loading) {
      void refreshDigest();
      void loadTrace();
    }
  }, [sidebarTab, editor, loading, refreshDigest, loadTrace]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          action: "pick" | "promote";
          shapeId: TLShapeId;
          title: string;
          body: string;
          state: AssetLockState;
        }>
      ).detail;
      if (!detail || !editor) return;
      if (detail.action === "pick") {
        setKbPickerModal({ shapeId: detail.shapeId, state: detail.state });
        setKbQuery("");
        if (demo) {
          setKbAssets([]);
          return;
        }
        setKbLoading(true);
        void fetchReusableAssets({ include_shared: true })
          .then((res) => setKbAssets(res.assets || []))
          .catch((err) => setNotice((err as Error).message))
          .finally(() => setKbLoading(false));
      } else if (detail.action === "promote") {
        setKbPromoteModal({
          shapeId: detail.shapeId,
          state: detail.state,
          name: detail.state.assetName || detail.title || t("Reusable Asset", "复用资产"),
          scope: "project",
          busy: false,
        });
      }
    };
    window.addEventListener("crispy:asset-lock-action", handler);
    return () => window.removeEventListener("crispy:asset-lock-action", handler);
  }, [demo, editor, t]);

  function applyKbAssetToShape(
    shapeId: TLShapeId,
    asset: ReusableAssetRecord,
    pinCards: boolean,
  ) {
    if (!editor) return;
    const shape = editor.getShape(shapeId);
    if (!shape || shape.type !== BRIEF_SHAPE) return;
    const zh = t("en", "zh") === "zh";
    const defaults = defaultSlotsForCategory(asset.category, zh);
    const cardByAxis = new Map(asset.cards.map((c) => [c.axis, c]));
    const slots = defaults.map((slot) => {
      const match = cardByAxis.get(slot.axis);
      return match
        ? {
            axis: match.axis,
            label: match.label || slot.label,
            status: match.status,
            uri: match.uri,
          }
        : slot;
    });
    for (const card of asset.cards) {
      if (!slots.some((s) => s.axis === card.axis)) {
        slots.push({
          axis: card.axis,
          label: card.label || card.axis,
          status: card.status,
          uri: card.uri,
        });
      }
    }
    const nextState: AssetLockState = {
      category: asset.category,
      assetId: asset.id,
      assetName: asset.name,
      metricSpec: compactMetricSpecText(asset.metric_spec),
      specialModification: compactSpecialModText(asset.special_modifications),
      slots,
    };
    editor.updateShape({
      id: shapeId,
      type: BRIEF_SHAPE,
      props: {
        title: `Asset Lock · ${asset.name}`.slice(0, 120),
        body: (asset.special_modifications?.anti_bleed_clause || "").slice(0, 2000),
        fieldsJson: JSON.stringify(mergeAssetLockIntoFields(nextState)),
      },
    });
    if (pinCards) {
      const existingUris = new Set(
        editor
          .getCurrentPageShapes()
          .filter((s) => s.type === ASSET_SHAPE)
          .map((s) => String((s.props as { uri?: string }).uri || "")),
      );
      for (const card of asset.cards) {
        if (!card.uri || existingUris.has(card.uri)) continue;
        const mark = nextMark(editor);
        if (mark === null) break;
        const pos = nextAssetPosition(editor, 220, 220);
        editor.createShape({
          id: createShapeId(),
          type: ASSET_SHAPE,
          x: pos.x,
          y: pos.y,
          meta: { boardKind: "asset", boardId: newBoardId("a") },
          props: {
            w: 220,
            h: 220,
            uri: card.uri,
            assetId: card.id,
            mark,
            role: "reference",
            caption: `${asset.name} · ${card.label || card.axis}`,
            mediaKind: "image",
          },
        });
        existingUris.add(card.uri);
      }
    }
    setKbPickerModal(null);
    setNotice(t(`Applied KB asset "${asset.name}".`, `已载入知识库资产「${asset.name}」。`));
  }

  async function handlePromoteAssetToKb() {
    if (!kbPromoteModal || !editor) return;
    if (demo) {
      setNotice(t("Switch to Local API mode to save into KB.", "请切换到本地 API 模式后再保存到知识库。"));
      return;
    }
    const cleanName = kbPromoteModal.name.trim();
    if (!cleanName) return;
    setKbPromoteModal((prev) => (prev ? { ...prev, busy: true } : prev));
    try {
      let savedAsset: ReusableAssetRecord;
      if (kbPromoteModal.state.assetId) {
        savedAsset = await updateReusableAsset(kbPromoteModal.state.assetId, {
          name: cleanName,
          category: kbPromoteModal.state.category,
        });
      } else {
        savedAsset = await createReusableAsset({
          workspace_project_id: kbPromoteModal.scope === "shared" ? null : undefined,
          name: cleanName,
          category: kbPromoteModal.state.category,
        });
      }
      for (const slot of kbPromoteModal.state.slots) {
        if (!slot.uri.trim()) continue;
        const res = await saveDimensionCard(savedAsset.id, {
          axis: slot.axis,
          label: slot.label,
          status: slot.status,
          uri: slot.uri.trim(),
        });
        if (res.asset) savedAsset = res.asset;
      }
      const nextState: AssetLockState = {
        ...kbPromoteModal.state,
        assetId: savedAsset.id,
        assetName: savedAsset.name,
      };
      editor.updateShape({
        id: kbPromoteModal.shapeId,
        type: BRIEF_SHAPE,
        props: {
          title: `Asset Lock · ${savedAsset.name}`.slice(0, 120),
          fieldsJson: JSON.stringify(mergeAssetLockIntoFields(nextState)),
        },
      });
      setKbPromoteModal(null);
      setNotice(t(`Saved "${savedAsset.name}" to KB.`, `已将「${savedAsset.name}」保存到知识库。`));
    } catch (err) {
      setNotice((err as Error).message);
      setKbPromoteModal((prev) => (prev ? { ...prev, busy: false } : prev));
    }
  }

  const shapes = editor?.getCurrentPageShapes() ?? [];
  // `version` ticks on document changes so shape lists stay current.
  void version;

  const frameShapes = shapes.filter((shape) => shape.type === "frame");
  const briefShapes = shapes.filter((shape) => shape.type === BRIEF_SHAPE);
  const assetShapes = shapes.filter((shape) => shape.type === ASSET_SHAPE);
  const notedShapes = shapes.filter(
    (shape) => shape.type === "note" || shape.type === "text",
  );
  const stageShapes = shapes.filter((shape) => shape.type === STAGE_SHAPE);
  const onBoardUris = new Set(
    assetShapes.map((shape) => String((shape.props as { uri?: string }).uri)),
  );
  const boardAssetByUri = new Map(
    assetShapes.map((shape) => {
      const props = shape.props as { uri?: string; mark?: number; caption?: string; role?: BoardRole };
      return [
        String(props.uri || ""),
        {
          mark: Number(props.mark || 0),
          caption: String(props.caption || ""),
          role: (props.role || "source") as BoardRole,
        },
      ] as const;
    }),
  );
  const selectedIds = new Set(selected.map((shape) => shape.id));
  const selectedAsset =
    selected.length === 1 && selected[0].type === ASSET_SHAPE ? selected[0] : null;
  const boardVideoLayers = composition && editor ? shapes.flatMap((shape): BoardVideoLayer[] => {
    if (shape.type === ASSET_SHAPE && shape.props.mediaKind === "image") {
      return [{
        id: shape.id,
        kind: "image",
        uri: shape.props.uri,
        label: `${circledMark(shape.props.mark)} ${shape.props.caption || shape.props.uri.split(/[\\/]/).pop()}`,
      }];
    }
    if (shape.type === "text") {
      const text = renderPlaintextFromRichText(editor, shape.props.richText).trim();
      if (text) return [{ id: shape.id, kind: "text", label: text, text }];
    }
    return [];
  }) : [];
  const selectedRegion =
    selected.length === 1 && selected[0].type === REGION_SHAPE ? selected[0] : null;
  const selectedFrame =
    selected.length === 1 && selected[0].type === "frame" ? selected[0] : null;
  const inspectTarget = selectedAsset ?? selectedRegion ?? selectedFrame;
  const inspectTargetId = inspectTarget?.id ?? null;
  const showInspector = Boolean(inspectTarget && inspectorDismissedId !== inspectTargetId);

  useEffect(() => {
    setInspectorDismissedId(null);
  }, [inspectTargetId]);

  const outlineCount =
    frameShapes.length +
    briefShapes.length +
    assetShapes.length +
    notedShapes.length +
    stageShapes.length;
  const onBoardAssetCount = assets.filter((item) => onBoardUris.has(item.uri)).length;
  const unpinnedAssetCount = assets.length - onBoardAssetCount;
  const filteredSidebarAssets = assets.filter((item) => {
    if (assetFilter === "on_board") return onBoardUris.has(item.uri);
    if (assetFilter === "unused") return !onBoardUris.has(item.uri);
    return true;
  });

  const traceView = trace.map((event) => {
    const data = event.payload || {},
      count = (value: unknown) => (typeof value === "number" ? value : 0),
      amount = (n: number, one: string, many: string) =>
        `${n} ${n === 1 ? one : many}`;
    const detail: string[] = [];
    if (count(data.frames))
      detail.push(
        t(
          amount(count(data.frames), "frame", "frames"),
          `${count(data.frames)} 个画框`,
        ),
      );
    if (count(data.brief_cards))
      detail.push(
        t(
          amount(count(data.brief_cards), "brief card", "brief cards"),
          `${count(data.brief_cards)} 张需求卡`,
        ),
      );
    if (count(data.assets))
      detail.push(
        t(
          amount(count(data.assets), "asset", "assets"),
          `${count(data.assets)} 个素材`,
        ),
      );
    if (count(data.regions))
      detail.push(
        t(
          amount(count(data.regions), "region", "regions"),
          `${count(data.regions)} 个框选`,
        ),
      );
    if (count(data.links))
      detail.push(
        t(
          amount(count(data.links), "link", "links"),
          `${count(data.links)} 条关系`,
        ),
      );
    if (count(data.notes))
      detail.push(
        t(
          amount(count(data.notes), "note", "notes"),
          `${count(data.notes)} 条便签`,
        ),
      );
    if (data.has_snapshot === true) {
      detail.push(t("with snapshot", "含快照"));
    }
    if (!detail.length && count(data.items))
      detail.push(
        t(
          amount(count(data.items), "node", "nodes"),
          `${count(data.items)} 个节点`,
        ),
      );
    const delta = [
      count(data.added) ? `+${count(data.added)}` : "",
      count(data.changed) ? `~${count(data.changed)}` : "",
      count(data.removed) ? `-${count(data.removed)}` : "",
    ].filter(Boolean);
    const op =
      event.op === "read"
        ? typeof data.tool === "string" && data.tool
          ? `read · ${data.tool}`
          : data.source === "workbench.get_task" || data.source === "api.get_task"
            ? "read_task"
            : "read_board"
        : event.op === "create"
          ? "create_board"
          : event.op === "save"
            ? "save_board"
            : event.op;
    const isTool = event.op.startsWith("tool:");
    const summary = typeof data.summary === "string" ? data.summary.trim() : "";
    const toolNames = Array.isArray(data.tools) ? data.tools : [];
    if (summary) {
      detail.unshift(summary.slice(0, 160));
    } else if (event.op === "agent_edit" && toolNames.length) {
      detail.unshift(amount(toolNames.length, "tool call", "tool calls"));
    }
    const images = Array.isArray(data.images) ? data.images : [];
    const image =
      (isTool || event.op === "read") && typeof images[0] === "string"
        ? (images[0] as string)
        : null;
    return {
      event,
      op,
      isTool,
      image,
      detail: [...delta, ...detail].join(" · "),
      time: event.created_at
        ? new Date(event.created_at).toLocaleTimeString(undefined, {
            hour: "2-digit",
            minute: "2-digit",
          })
        : "",
      actor: event.actor_kind === "human" ? t("You", "你") : event.actor.replace(/_/g, " "),
    };
  });
  const lastAgentRead =
    traceView.find(({ event }) => event.actor_kind === "agent" && event.op === "read") ?? null;

  const isModal = !embedded || expanded;
  const filteredInspirations = inspirationItems.filter((item) => {
    const q = inspirationQuery.trim().toLowerCase();
    if (!q) return true;
    return `${item.title} ${item.category} ${(item.tags || []).join(" ")} ${item.prompt || ""}`
      .toLowerCase()
      .includes(q);
  });

  return (
    <div
      className={isModal ? "board-overlay" : "board-embedded"}
      role={isModal ? "dialog" : undefined}
      aria-modal={isModal ? "true" : undefined}
      aria-label={t("Instruction board", "指令白板")}
    >
      <div className={`board-shell${isModal ? "" : " is-embedded"}`}>
        <header className="board-header" inert={!!composition} aria-hidden={!!composition}>
          <div className="board-tabbar">
            <button
              type="button"
              className={`board-sidebar-toggle${sidebarOpen ? " is-active" : ""}`}
              aria-expanded={sidebarOpen}
              aria-label={
                sidebarOpen
                  ? t("Collapse sidebar", "收起侧栏")
                  : t("Expand sidebar", "展开侧栏")
              }
              title={
                sidebarOpen
                  ? t("Collapse sidebar", "收起侧栏")
                  : t("Expand sidebar", "展开侧栏")
              }
              onClick={() => setSidebarOpen((value) => !value)}
            >
              {sidebarOpen ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
            </button>
            <div
              className="board-tabs"
              role="tablist"
              aria-label={t("Board tabs", "白板标签页")}
            >
              {tabs.map((tab) => {
                const active = tab.id === activeBoardId;
                const label = tab.title || t("Untitled board", "未命名白板");
                return (
                  <div
                    key={tab.id}
                    className={`board-tab${active ? " is-active" : ""}`}
                  >
                    {renamingId === tab.id ? (
                      <input
                        className="board-tab-rename"
                        autoFocus
                        value={renameValue}
                        maxLength={160}
                        aria-label={t("Board title", "白板标题")}
                        onChange={(event) => setRenameValue(event.target.value)}
                        onBlur={() => void commitRename()}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            void commitRename();
                          }
                          if (event.key === "Escape") setRenamingId(null);
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={active}
                        className="board-tab-label"
                        title={
                          tab.is_current
                            ? t(
                                `${label} — agents read this board`,
                                `${label} — agent 读取这块白板`,
                              )
                            : t(
                                `${label} — double-click to rename`,
                                `${label} — 双击可重命名`,
                              )
                        }
                        onClick={() => void openTab(tab)}
                        onDoubleClick={() => startRename(tab)}
                      >
                        <span className="board-tab-title">{label}</span>
                        {active && dirty ? (
                          <span className="board-tab-dirty" aria-hidden="true" />
                        ) : null}
                      </button>
                    )}
                    <button
                      type="button"
                      className="board-tab-close"
                      aria-label={t(`Close ${label}`, `关闭 ${label}`)}
                      title={t("Close tab", "关闭标签页")}
                      onClick={() => void removeTab(tab)}
                    >
                      <X size={12} />
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="board-tabbar-actions">
              <div className="board-tab-anchor">
                <button
                  type="button"
                  className="board-tab-new"
                  aria-label={t("New board tab", "新建白板标签页")}
                  title={t("New board tab", "新建白板标签页")}
                  aria-expanded={tabMenuOpen}
                  onClick={() => setTabMenuOpen((open) => !open)}
                >
                  <Plus size={14} />
                </button>
                {tabMenuOpen ? (
                  <div className="board-tab-menu" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!activeBoardId}
                      onClick={() => void addTab("duplicate")}
                    >
                      <Copy size={13} />
                      <span>{t("Duplicate this board", "复制这块白板")}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void addTab("blank")}
                    >
                      <FilePlus2 size={13} />
                      <span>{t("New blank board", "新建空白白板")}</span>
                    </button>
                  </div>
                ) : null}
              </div>
              <div className="board-tab-anchor">
                <button
                  type="button"
                  className={`board-tab-action${historyOpen ? " is-active" : ""}`}
                  disabled={!activeBoardId}
                  aria-label={t("Version history", "版本历史")}
                  title={t("Version history", "版本历史")}
                  aria-expanded={historyOpen}
                  onClick={() => void toggleHistory()}
                >
                  <History size={15} />
                </button>
                {historyOpen ? (
                  <div className="board-history-menu">
                    <div className="board-history-head">
                      <span>{t("Versions", "版本")}</span>
                      {board ? <small>r{board.revision}</small> : null}
                    </div>
                    {historyBusy ? (
                      <p className="board-history-empty">
                        <LoaderCircle size={13} className="spin" />
                        {t("Loading versions", "正在加载版本")}
                      </p>
                    ) : history.length ? (
                      <ol className="board-history-list">
                        {history.map((item) => (
                          <li key={item.revision}>
                            <button
                              type="button"
                              onClick={() => void restoreRevision(item)}
                            >
                              <span className="board-history-rev">
                                r{item.revision}
                              </span>
                              <small>
                                {item.created_at
                                  ? new Date(item.created_at).toLocaleString()
                                  : ""}
                              </small>
                            </button>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="board-history-empty">
                        {t("No saved versions yet.", "还没有已保存的版本。")}
                      </p>
                    )}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
          {embedded ? (
            <button
              type="button"
              className="board-close"
              aria-label={
                expanded
                  ? t("Exit fullscreen", "退出全屏")
                  : t("Expand fullscreen", "全屏展开")
              }
              title={
                expanded
                  ? t("Exit fullscreen", "退出全屏")
                  : t("Expand fullscreen", "全屏展开")
              }
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
          ) : (
            <button
              type="button"
              className="board-close"
              aria-label={t("Close the board", "关闭白板")}
              onClick={() => void closeBoard()}
            >
              <X size={18} />
            </button>
          )}
        </header>

        <div
          ref={bodyRef}
          className={`board-body${sidebarOpen ? "" : " is-sidebar-collapsed"}${sidebarResizing ? " is-resizing" : ""}`}
          style={
            sidebarOpen
              ? ({ "--board-sidebar-width": `${sidebarWidth}px` } as CSSProperties)
              : undefined
          }
          inert={!!composition}
          aria-hidden={!!composition}
        >
          {sidebarOpen ? (
          <aside className="board-sidebar">
            <div
              className="board-sidebar-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label={t("Resize sidebar", "拖拽调整侧栏宽度")}
              title={t("Drag to resize · Double-click to reset", "拖拽调整宽度 · 双击重置")}
              onPointerDown={startSidebarResize}
              onDoubleClick={() => {
                setSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
                try {
                  window.localStorage.removeItem(SIDEBAR_WIDTH_STORAGE_KEY);
                } catch {
                  // ignore storage errors
                }
              }}
            />
            <input
              ref={uploadInputRef}
              type="file"
              multiple
              accept=".png,.jpg,.jpeg,.webp,.mp4,.mov,.m4v,.csv,.xlsx"
              hidden
              onChange={(event) => {
                void handleUploadFiles(event.target.files);
                event.target.value = "";
              }}
            />

            <div
              className="board-sidebar-tabs"
              role="tablist"
              aria-label={t("Sidebar panels", "侧栏视图")}
            >
              {(
                [
                  {
                    id: "board" as const,
                    label: t("Board", "画板"),
                    icon: Layers,
                    count: outlineCount,
                  },
                  {
                    id: "assets" as const,
                    label: t("Assets", "素材"),
                    icon: ImageIcon,
                    count: assets.length,
                  },
                  {
                    id: "agent" as const,
                    label: t("Agent", "Agent"),
                    icon: Bot,
                    count: trace.length > 0 ? trace.length : null,
                  },
                ] as const
              ).map((tabItem) => {
                const TabIcon = tabItem.icon;
                const active = !showInspector && sidebarTab === tabItem.id;
                return (
                  <button
                    key={tabItem.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-label={tabItem.label}
                    title={tabItem.label}
                    className={`board-sidebar-tab${active ? " is-active" : ""}`}
                    onClick={() => {
                      if (inspectTargetId) setInspectorDismissedId(inspectTargetId);
                      setSidebarTab(tabItem.id);
                    }}
                  >
                    <TabIcon size={14} />
                    <span className="board-sidebar-tab-label">{tabItem.label}</span>
                    {tabItem.count !== null ? (
                      <span className="board-sidebar-tab-badge">{tabItem.count}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            <div className="board-sidebar-scroll">
              {showInspector && inspectTarget ? (
                <div className="board-inspector-pane">
                  <div className="board-inspector-bar">
                    <button
                      type="button"
                      className="board-inspector-back"
                      onClick={() => setInspectorDismissedId(inspectTarget.id)}
                    >
                      <ArrowLeft size={13} />
                      <span>{t("Back", "返回")}</span>
                    </button>
                    <span className="board-inspector-title">
                      {selectedAsset
                        ? t(
                            `Asset ${circledMark((selectedAsset.props as { mark: number }).mark)}`,
                            `素材 ${circledMark((selectedAsset.props as { mark: number }).mark)}`,
                          )
                        : selectedFrame
                          ? t("Frame", "画框")
                          : t("Marked area", "框选区域")}
                    </span>
                    <button
                      type="button"
                      className="board-inspector-delete"
                      title={t("Remove from canvas", "从画布移除")}
                      aria-label={t("Remove selected item", "删除选中项")}
                      onClick={() => editor?.deleteShapes([inspectTarget.id])}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>

                  {selectedAsset ? (
                    <>
                      {selectedAsset.props.mediaKind === "video" ? (
                        <Button
                          ref={compositionTrigger}
                          variant="outline"
                          onClick={() =>
                            setComposition({
                              runId: target.runId,
                              uri: selectedAsset.props.uri,
                              boardKey: `board-video:${selectedAsset.meta.boardId ?? selectedAsset.id}:${shortHash(selectedAsset.props.uri)}`,
                            })
                          }
                        >
                          <Video size={15} />
                          {t("Edit video on board", "在白板编辑视频")}
                        </Button>
                      ) : null}
                      <AssetInspector
                        key={selectedAsset.id}
                        editor={editor!}
                        shape={selectedAsset}
                        shapes={shapes}
                        onNotice={setNotice}
                      />
                    </>
                  ) : selectedRegion ? (
                    <RegionInspector
                      key={selectedRegion.id}
                      editor={editor!}
                      shape={selectedRegion}
                      focus={focusedRegion === selectedRegion.id}
                    />
                  ) : selectedFrame ? (
                    <FrameInspector
                      key={selectedFrame.id}
                      editor={editor!}
                      shape={selectedFrame}
                      shapes={shapes}
                    />
                  ) : null}
                </div>
              ) : sidebarTab === "board" ? (
                <>
                  <section className="board-goal-card">
                    <div className="board-goal-card-head">
                      <label htmlFor="board-goal">{t("Goal", "任务目标")}</label>
                      {goal.trim() ? null : (
                        <span>{t("What should agents create?", "告诉 agent 要产出什么")}</span>
                      )}
                    </div>
                    <textarea
                      id="board-goal"
                      className="board-goal-input"
                      value={goal}
                      maxLength={2000}
                      rows={2}
                      placeholder={t(
                        "e.g. Hero visuals for BFCM launch, keep product label sharp and lighting warm…",
                        "例如：双十一产品主图，保持包装清晰，整体暖调自然光…",
                      )}
                      onChange={(event) => {
                        const nextGoal = event.target.value;
                        goalRef.current = nextGoal;
                        suppressAutoSaveRef.current = false;
                        setGoal(nextGoal);
                        dirtyRef.current = true;
                        setDirty(true);
                        setAutoSaveState("pending");
                        scheduleDirtyCheck();
                      }}
                    />
                  </section>

                  {frameShapes.length ? (
                    <section className="board-layer-group">
                      <div className="board-layer-head">
                        <span>{t("Frames", "画框")}</span>
                        <div className="board-layer-head-actions">
                          <span className="board-layer-count">{frameShapes.length}</span>
                          <button
                            type="button"
                            className="board-layer-add"
                            title={t("Draw frame", "绘制画框")}
                            aria-label={t("Draw frame", "绘制画框")}
                            onClick={() => editor?.setCurrentTool("frame")}
                          >
                            <Plus size={12} />
                          </button>
                        </div>
                      </div>
                      <div className="board-outline">
                        {frameShapes.map((shape, index) => {
                          const frameName =
                            String((shape.props as { name?: string }).name || "").trim() ||
                            t(`Frame ${index + 1}`, `画框 ${index + 1}`);
                          const childCount = shapes.filter((s) => s.parentId === shape.id).length;
                          return (
                            <button
                              key={shape.id}
                              type="button"
                              className={`board-outline-row${selectedIds.has(shape.id) ? " is-selected" : ""}`}
                              onClick={() => {
                                editor?.select(shape.id);
                                if (editor) fitShape(editor, shape);
                              }}
                            >
                              <span className="board-outline-icon">
                                <Frame size={13} />
                              </span>
                              <span className="board-outline-text">{frameName}</span>
                              {childCount > 0 ? (
                                <span className="board-outline-count">{childCount}</span>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  ) : null}

                  <section className="board-layer-group">
                    <div className="board-layer-head">
                      <span>{t("Brief cards", "需求卡片")}</span>
                      <div className="board-layer-head-actions">
                        <span className="board-layer-count">{briefShapes.length}</span>
                        <button
                          type="button"
                          className="board-layer-add"
                          title={t("Add brief card", "添加需求卡片")}
                          aria-label={t("Add brief card", "添加需求卡片")}
                          onClick={() => void addBriefCard("custom")}
                        >
                          <Plus size={12} />
                        </button>
                      </div>
                    </div>
                    {briefShapes.length ? (
                      <div className="board-outline">
                        {briefShapes.map((shape) => {
                          const props = shape.props as {
                            section: BriefSection;
                            title: string;
                          };
                          return (
                            <button
                              key={shape.id}
                              type="button"
                              className={`board-outline-row${selectedIds.has(shape.id) ? " is-selected" : ""}`}
                              onClick={() => {
                                editor?.select(shape.id);
                                if (editor) fitShape(editor, shape);
                              }}
                            >
                              <span
                                className={`board-section-dot is-${props.section}`}
                                aria-hidden="true"
                              />
                              <span className="board-outline-text">
                                {props.title || props.section}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="board-empty-note">
                        {t("No brief cards yet.", "还没有需求卡片。")}
                      </p>
                    )}
                  </section>

                  <section className="board-layer-group">
                    <div className="board-layer-head">
                      <span>{t("Pinned media", "画布素材")}</span>
                      <div className="board-layer-head-actions">
                        <span className="board-layer-count">{assetShapes.length}</span>
                        <button
                          type="button"
                          className="board-layer-add"
                          title={t("Browse & pin assets", "管理与添加素材")}
                          aria-label={t("Browse & pin assets", "管理与添加素材")}
                          onClick={() => setSidebarTab("assets")}
                        >
                          <Plus size={12} />
                        </button>
                      </div>
                    </div>
                    {assetShapes.length ? (
                      <div className="board-outline">
                        {assetShapes.map((shape, idx) => {
                          const props = shape.props as {
                            mark: number;
                            caption: string;
                            uri: string;
                            role: BoardRole;
                            mediaKind?: string;
                          };
                          const roleMeta = ROLES.find((r) => r.value === props.role);
                          const displayLabel =
                            props.caption?.trim() ||
                            props.uri.split(/[\\/]/).pop() ||
                            t(`Asset ${idx + 1}`, `素材 ${idx + 1}`);
                          const isVideoAsset =
                            props.mediaKind === "video" || isVideoUri(props.uri);
                          const assetMeta = metaOf(shape);
                          const assetHue = isVideoAsset ? "video" : "image";
                          const assetTurn =
                            typeof assetMeta.generationTurn === "number"
                              ? assetMeta.generationTurn
                              : null;
                          const assetPalette = paletteForNode(
                            assetHue,
                            assetMeta.createdBy,
                            assetTurn,
                          );
                          return (
                            <button
                              key={shape.id}
                              type="button"
                              className={`board-outline-row is-media${selectedIds.has(shape.id) ? " is-selected" : ""}`}
                              onClick={() => {
                                editor?.select(shape.id);
                                if (editor) fitShape(editor, shape);
                              }}
                            >
                              <span className="board-outline-thumb">
                                {isVideoAsset ? (
                                  <Video size={13} />
                                ) : (
                                  <img src={mediaUrl(props.uri)} alt={displayLabel} loading="lazy" />
                                )}
                              </span>
                              <span
                                className="board-outline-mark"
                                style={{ background: assetPalette.badge }}
                              >
                                {circledMark(props.mark)}
                              </span>
                              <span className="board-outline-meta">
                                <span className="board-outline-text">{displayLabel}</span>
                                {roleMeta ? (
                                  <small className="board-outline-role">
                                    {t(roleMeta.en, roleMeta.zh)}
                                  </small>
                                ) : null}
                              </span>
                              {assetTurn && assetTurn >= 1 ? (
                                <span
                                  className="board-turn-badge"
                                  style={{
                                    background: assetPalette.tint,
                                    color: assetPalette.ink,
                                    borderColor: assetPalette.border,
                                  }}
                                >
                                  {`T${assetTurn}`}
                                </span>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="board-empty-note">
                        {t(
                          "Pin images or videos from Assets to reference them by number.",
                          "从「素材」页将图片或视频钉到画布，即可用编号引用。",
                        )}
                      </p>
                    )}
                  </section>

                  {notedShapes.length + stageShapes.length > 0 ? (
                    <section className="board-layer-group">
                      <div className="board-layer-head">
                        <span>{t("Notes & stages", "便签与阶段")}</span>
                        <span className="board-layer-count">
                          {notedShapes.length + stageShapes.length}
                        </span>
                      </div>
                      <div className="board-outline">
                        {(() => {
                          let noteIndex = 0;
                          let textIndex = 0;
                          return notedShapes.map((shape) => {
                            const preview = safeRichTextPreview(editor, shape);
                            const fallbackLabel =
                              shape.type === "note"
                                ? t(`Sticky note ${(noteIndex += 1)}`, `便签 ${noteIndex}`)
                                : t(`Text ${(textIndex += 1)}`, `文字 ${textIndex}`);
                            return (
                              <button
                                key={shape.id}
                                type="button"
                                className={`board-outline-row${selectedIds.has(shape.id) ? " is-selected" : ""}`}
                                onClick={() => {
                                  editor?.select(shape.id);
                                  if (editor) fitShape(editor, shape);
                                }}
                              >
                                <span className="board-outline-icon">
                                  {shape.type === "note" ? (
                                    <StickyNote size={13} />
                                  ) : (
                                    <TypeIcon size={13} />
                                  )}
                                </span>
                                <span className="board-outline-text">
                                  {preview || fallbackLabel}
                                </span>
                              </button>
                            );
                          });
                        })()}
                        {stageShapes.map((shape) => (
                          <button
                            key={shape.id}
                            type="button"
                            className={`board-outline-row${selectedIds.has(shape.id) ? " is-selected" : ""}`}
                            onClick={() => {
                              editor?.select(shape.id);
                              if (editor) fitShape(editor, shape);
                            }}
                          >
                            <span className="board-outline-icon">
                              <SquareDashed size={13} />
                            </span>
                            <span className="board-outline-text">
                              {(shape.props as { stage?: string }).stage}
                            </span>
                          </button>
                        ))}
                      </div>
                    </section>
                  ) : null}
                </>
              ) : sidebarTab === "assets" ? (
                <div className="board-assets-tab">
                  <div className="board-asset-actions">
                    <button
                      type="button"
                      className="board-action-chip"
                      disabled={uploadingFiles || demo}
                      onClick={() => uploadInputRef.current?.click()}
                    >
                      {uploadingFiles ? (
                        <LoaderCircle size={12} className="spin" />
                      ) : (
                        <Upload size={12} />
                      )}
                      {t("Upload", "上传素材")}
                    </button>
                    <button
                      type="button"
                      className={`board-action-chip${inspirationPickerOpen ? " is-active" : ""}`}
                      disabled={demo}
                      onClick={() => void openInspirationPicker()}
                    >
                      <Sparkles size={12} />
                      {t("Inspirations", "从灵感库选")}
                    </button>
                  </div>

                  {assets.length > 0 && onBoardAssetCount > 0 && unpinnedAssetCount > 0 ? (
                    <div className="board-asset-filters" role="group" aria-label={t("Filter assets", "筛选素材")}>
                      {(
                        [
                          { id: "all" as const, label: t(`All (${assets.length})`, `全部 ${assets.length}`) },
                          { id: "on_board" as const, label: t(`On board (${onBoardAssetCount})`, `画布 ${onBoardAssetCount}`) },
                          { id: "unused" as const, label: t(`Unpinned (${unpinnedAssetCount})`, `未钉 ${unpinnedAssetCount}`) },
                        ] as const
                      ).map((flt) => (
                        <button
                          key={flt.id}
                          type="button"
                          className={`board-asset-filter${assetFilter === flt.id ? " is-active" : ""}`}
                          onClick={() => setAssetFilter(flt.id)}
                        >
                          {flt.label}
                        </button>
                      ))}
                    </div>
                  ) : null}

                  {filteredSidebarAssets.length ? (
                    <div className="board-asset-picker">
                      {filteredSidebarAssets.map((media, index) => {
                        const boardMeta = boardAssetByUri.get(media.uri);
                        const used = Boolean(boardMeta);
                        const isDeleting = deletingAssetUri === media.uri;
                        const label = formatAssetLabel(media, index, boardMeta?.caption, t);
                        return (
                          <div
                            key={`${media.uri}-${media.source}`}
                            className={`board-asset-chip${used ? " is-used" : ""}`}
                          >
                            <button
                              type="button"
                              className="board-asset-chip-btn"
                              title={
                                used
                                  ? t(`${label} · On board (click to locate)`, `${label} · 已在画布（点击定位）`)
                                  : t(`${label} · Click to pin onto board`, `${label} · 点击钉到画布`)
                              }
                              onClick={() => void addAsset(media)}
                            >
                              <span className="board-asset-chip-media">
                                {isVideoUri(media.uri) ? (
                                  <Video size={18} />
                                ) : (
                                  <img src={mediaUrl(media.uri)} alt={label} loading="lazy" />
                                )}
                                {boardMeta?.mark ? (
                                  <span className="board-asset-chip-mark">
                                    {circledMark(boardMeta.mark)}
                                  </span>
                                ) : (
                                  <span className="board-asset-chip-add">
                                    <Plus size={11} />
                                  </span>
                                )}
                              </span>
                              <span className="board-asset-chip-label">{label}</span>
                            </button>
                            <button
                              type="button"
                              className="board-asset-chip-delete"
                              disabled={isDeleting}
                              title={t("Remove asset from task", "从任务中删除素材")}
                              aria-label={t(`Remove ${label}`, `删除 ${label}`)}
                              onClick={(event) => {
                                event.stopPropagation();
                                void handleDeleteTaskAsset(media);
                              }}
                            >
                              {isDeleting ? (
                                <LoaderCircle size={11} className="spin" />
                              ) : (
                                <Trash2 size={11} />
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ) : assets.length ? (
                    <p className="board-empty-note">
                      {t("No assets match this filter.", "当前筛选下没有素材。")}
                    </p>
                  ) : (
                    <p className="board-empty-note">
                      {t(
                        "No references yet. Upload product photos or import inspirations.",
                        "还没有参考素材，可上传产品图或从灵感库挑选。",
                      )}
                    </p>
                  )}
                </div>
              ) : (
                <div className="board-agent-tab">
                  <section className="board-agent-block">
                    <div className="board-layer-head">
                      <span>{t("What the agent reads", "Agent 读取内容")}</span>
                      <div className="board-layer-head-actions">
                        {digest ? (
                          <button
                            type="button"
                            className="board-link-button"
                            onClick={() => {
                              void navigator.clipboard.writeText(digest);
                              setNotice(t("Copied", "已复制"));
                            }}
                          >
                            <Copy size={11} />
                            {t("Copy", "复制")}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="board-link-button"
                          onClick={() => void refreshDigest()}
                        >
                          <RefreshCw size={11} />
                          {t("Refresh", "刷新")}
                        </button>
                      </div>
                    </div>
                    {digest ? (
                      <pre className="board-digest-text">{digest}</pre>
                    ) : (
                      <p className="board-empty-note">
                        {t(
                          "Save or refresh to compile what the agent will read from this board.",
                          "保存或刷新后可查看编译后的完整指令。",
                        )}
                      </p>
                    )}
                  </section>

                  <section className="board-agent-block">
                    <div className="board-layer-head">
                      <span>{t("Activity", "操作记录")}</span>
                      <span className="board-layer-count">{trace.length}</span>
                    </div>
                    {lastAgentRead ? (
                      <div
                        className={`board-read-status ${
                          lastAgentRead.event.revision >= (board?.revision ?? 0) && !dirty
                            ? "is-fresh"
                            : "is-stale"
                        }`}
                      >
                        <BookOpen size={13} />
                        <span>
                          {lastAgentRead.event.revision >= (board?.revision ?? 0) && !dirty
                            ? t(
                                `Agent read latest (r${lastAgentRead.event.revision}) · ${lastAgentRead.actor} · ${lastAgentRead.time}`,
                                `Agent 已读取最新版 (r${lastAgentRead.event.revision}) · ${lastAgentRead.actor} · ${lastAgentRead.time}`,
                              )
                            : t(
                                `Last read r${lastAgentRead.event.revision} · ${lastAgentRead.actor} · ${lastAgentRead.time} (current is r${board?.revision ?? 0}${dirty ? "+" : ""})`,
                                `上次读取 r${lastAgentRead.event.revision} · ${lastAgentRead.actor} · ${lastAgentRead.time}（当前 r${board?.revision ?? 0}${dirty ? "+" : ""}）`,
                              )}
                        </span>
                      </div>
                    ) : (
                      <div className="board-read-status is-empty">
                        <BookOpen size={13} />
                        <span>
                          {t("No agent read recorded yet.", "暂未记录 Agent 读取。")}
                        </span>
                      </div>
                    )}
                    {traceView.length ? (
                      <ol className="board-trace-list">
                        {traceView.map(({ event, op, detail, time, actor, image, isTool }) => (
                          <li
                            key={event.id}
                            className={`board-trace-row is-${event.actor_kind}${
                              isTool ? " is-tool" : ""
                            }`}
                          >
                            <span className="board-trace-icon" aria-hidden="true">
                              {isTool ? (
                                <Wrench size={12} />
                              ) : event.op === "read" ? (
                                <BookOpen size={12} />
                              ) : event.op === "create" ? (
                                <Sparkles size={12} />
                              ) : (
                                <Save size={12} />
                              )}
                            </span>
                            <span className="board-trace-body">
                              <span className="board-trace-line">
                                <strong>{actor}</strong>
                                <code className="board-trace-op">{op}</code>
                                <time
                                  className="board-trace-time"
                                  dateTime={event.created_at ?? undefined}
                                  title={
                                    event.created_at
                                      ? new Date(event.created_at).toLocaleString()
                                      : undefined
                                  }
                                >
                                  {time}
                                </time>
                              </span>
                              <small>
                                <span className="board-trace-rev">r{event.revision}</span>
                                {detail ? ` · ${detail}` : ""}
                              </small>
                              {image ? (
                                <img
                                  className="board-trace-thumb"
                                  src={mediaUrl(image)}
                                  alt={op}
                                  loading="lazy"
                                />
                              ) : null}
                            </span>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="board-empty-note">
                        {traceError ||
                          t(
                            "No agent activity yet. Agent reads and edits log here live.",
                            "还没有 Agent 记录，读取与修改会实时显示在这里。",
                          )}
                      </p>
                    )}
                  </section>
                </div>
              )}
            </div>

            {!showInspector && selected.length ? (
              <div className="board-selection-bar">
                <div className="board-selection-info">
                  <strong>
                    {selected.length === 1
                      ? t("1 item selected", "已选中 1 项")
                      : t(`${selected.length} selected`, `已选中 ${selected.length} 项`)}
                  </strong>
                  {selected.length === 1 &&
                  (selected[0].type === "note" || selected[0].type === "text") ? (
                    <span>{t("Double-click on canvas to edit", "画布双击可编辑")}</span>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="board-selection-delete"
                  onClick={() => editor?.deleteShapes(selected.map((shape) => shape.id))}
                >
                  <Trash2 size={12} />
                  {t("Delete", "删除")}
                </button>
              </div>
            ) : null}
          </aside>
          ) : null}

          <div className="board-canvas">
            <Tldraw
              shapeUtils={boardShapeUtils}
              tools={boardTools}
              hideUi
              autoFocus
              licenseKey={import.meta.env.VITE_TLDRAW_LICENSE_KEY as string | undefined}
              onMount={(mounted: Editor) => {
                if (import.meta.env.DEV) {
                  (window as unknown as { __boardEditor?: Editor }).__boardEditor =
                    mounted;
                }
                // Figma-like alignment: dragging an asset snaps its edges and
                // centres to nearby assets and shows guides. Holding the accel
                // key (Ctrl on Windows) still moves freely.
                mounted.user.updateUserPreferences({ isSnapMode: true });
                setEditor(mounted);
              }}
            />
            {editor ? (
              <QuickConnect editor={editor} onNotice={setNotice} />
            ) : null}
            {editor ? (
              <div className="board-canvas-top-overlay">
                <BoardToolbar
                  editor={editor}
                  onAddBriefCard={(section) => void addBriefCard(section)}
                />
                <div className="board-save-cluster">
                <span
                  className={`board-save-state${
                    autoSaveState === "conflict" || autoSaveState === "error"
                      ? " is-error"
                      : autoSaveState === "paused_region" || dirty
                        ? " is-dirty"
                        : board && board.revision > 0
                          ? " is-saved"
                          : ""
                  }`}
                  title={
                    board?.title
                      ? board.title
                      : t("This board has no saved version yet.", "这块白板还没有保存过。")
                  }
                >
                  {busy || autoSaveState === "saving" ? (
                    <>
                      <LoaderCircle size={12} className="spin" />
                      {t("Saving…", "正在保存…")}
                    </>
                  ) : autoSaveState === "conflict" ? (
                    t("Sync conflict", "版本冲突")
                  ) : autoSaveState === "error" ? (
                    t("Save failed", "保存失败")
                  ) : autoSaveState === "paused_region" ? (
                    t("Add note to marked area to save", "填写框选说明后自动保存")
                  ) : dirty ? (
                    t("Saving…", "待保存…")
                  ) : board && board.revision > 0 ? (
                    <>
                      <Check size={12} />
                      {t(`Auto-saved · r${board.revision}`, `已自动保存 · r${board.revision}`)}
                    </>
                  ) : (
                    t("Auto-save ready", "自动保存已开启")
                  )}
                </span>
                {dirty || autoSaveState === "conflict" || autoSaveState === "error" ? (
                  <Button
                    variant="outline"
                    disabled={busy || loading || Boolean(error)}
                    onClick={() => void saveNow()}
                  >
                    {busy ? (
                      <LoaderCircle size={14} className="spin" />
                    ) : (
                      <Check size={14} />
                    )}
                    {autoSaveState === "conflict" || autoSaveState === "error"
                      ? t("Retry", "重试")
                      : t("Save now", "立即保存")}
                  </Button>
                ) : null}
                </div>
              </div>
            ) : null}
            {!shapes.length && !loading ? (
              <div className="board-canvas-hint" aria-hidden="true">
                <p>{t("Start with a Brief Card or drop an asset", "从需求卡片或参考素材开始")}</p>
                <span>
                  {t(
                    "Add Brief Cards from the bottom toolbar to structure requirements, upload references, box areas to revise, and connect arrows.",
                    "点击下方需求卡图标添加结构化卡片，上传参考素材，框选要修改的位置并拉出箭头说明关系。",
                  )}
                </span>
              </div>
            ) : null}
            <details className="board-visual-legend">
              <summary>{t("Visual key", "图例")}</summary>
              <div className="board-visual-legend-body">
                <div className="board-legend-row">
                  <span className="board-legend-chip is-image">{t("Image", "图片")}</span>
                  <span className="board-legend-chip is-text">{t("Text", "文字")}</span>
                  <span className="board-legend-chip is-video">{t("Video", "视频")}</span>
                </div>
                <div className="board-legend-row">
                  <span className="board-legend-stroke is-solid">{t("Human", "人工")}</span>
                  <span className="board-legend-stroke is-dotted">{t("Agent", "AI")}</span>
                </div>
                <div className="board-legend-row board-legend-turns">
                  {TURN_LEGEND_STEPS.map((step) => {
                    const p = paletteForNode(step.hue, "agent:legend", step.turn);
                    return (
                      <span
                        key={step.label}
                        className="board-legend-turn"
                        style={{ background: p.badge }}
                        title={t(`Turn ${step.turn}`, `第 ${step.turn} 轮`)}
                      >
                        {step.label}
                      </span>
                    );
                  })}
                </div>
              </div>
            </details>
          </div>
        </div>

        {inspirationPickerOpen ? (
          <InspirationPickerModal
            items={filteredInspirations}
            totalCount={inspirationItems.length}
            loading={inspirationLoading}
            busy={busy}
            query={inspirationQuery}
            onQueryChange={setInspirationQuery}
            onClose={() => setInspirationPickerOpen(false)}
            onConfirm={(item, options) => void handleAttachInspiration(item, options)}
          />
        ) : null}

        {kbPickerModal ? (
          <AssetLockKbPickerModal
            assets={kbAssets}
            loading={kbLoading}
            query={kbQuery}
            onQueryChange={setKbQuery}
            onClose={() => setKbPickerModal(null)}
            onPick={(asset, pinCards) =>
              applyKbAssetToShape(kbPickerModal.shapeId, asset, pinCards)
            }
          />
        ) : null}

        {kbPromoteModal ? (
          <div
            className="board-insp-modal-overlay"
            role="dialog"
            aria-modal="true"
            aria-label={t("Save Asset Cards to KB", "保存维度卡到知识库")}
            onClick={(event) => {
              if (event.target === event.currentTarget && !kbPromoteModal.busy) {
                setKbPromoteModal(null);
              }
            }}
          >
            <div className="board-kb-promote-card">
              <header className="board-insp-modal-header">
                <div>
                  <h3>{t("Save to Asset KB", "保存资产维度卡到知识库")}</h3>
                  <p>
                    {t(
                      "Reuse these locked Dimension Cards and category rules across future tasks.",
                      "跨任务复用已洗净的维度卡与品类专项约束。",
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  className="board-close"
                  onClick={() => setKbPromoteModal(null)}
                  disabled={kbPromoteModal.busy}
                  aria-label={t("Close", "关闭")}
                >
                  <X size={17} />
                </button>
              </header>
              <div className="board-kb-promote-body">
                <label className="board-kb-promote-field">
                  <span>{t("Asset Name", "资产名称")}</span>
                  <input
                    type="text"
                    value={kbPromoteModal.name}
                    onChange={(e) =>
                      setKbPromoteModal((p) => (p ? { ...p, name: e.target.value } : p))
                    }
                  />
                </label>
                {!kbPromoteModal.state.assetId ? (
                  <label className="board-kb-promote-field">
                    <span>{t("Scope", "作用域")}</span>
                    <select
                      value={kbPromoteModal.scope}
                      onChange={(e) =>
                        setKbPromoteModal((p) =>
                          p
                            ? {
                                ...p,
                                scope: e.target.value === "shared" ? "shared" : "project",
                              }
                            : p,
                        )
                      }
                    >
                      <option value="project">{t("Active shop project", "当前店铺项目")}</option>
                      <option value="shared">{t("Shared workspace library", "全局共享资产库")}</option>
                    </select>
                  </label>
                ) : null}
              </div>
              <footer className="board-insp-modal-footer">
                <Button
                  variant="outline"
                  disabled={kbPromoteModal.busy}
                  onClick={() => setKbPromoteModal(null)}
                >
                  {t("Cancel", "取消")}
                </Button>
                <Button
                  disabled={kbPromoteModal.busy || !kbPromoteModal.name.trim()}
                  onClick={() => void handlePromoteAssetToKb()}
                >
                  {kbPromoteModal.busy ? <LoaderCircle size={14} className="spin" /> : <Save size={14} />}
                  {t("Save to KB", "保存到知识库")}
                </Button>
              </footer>
            </div>
          </div>
        ) : null}

        {notice && !composition ? <div className="board-notice">{notice}</div> : null}
        {error ? (
          <div className="board-fatal">
            <p>{error}</p>
            <Button variant="outline" onClick={() => void closeBoard()}>
              {t("Close", "关闭")}
            </Button>
          </div>
        ) : loading ? (
          <div className="board-fatal board-loading">
            <LoaderCircle size={20} className="spin" />
            {t("Loading the board", "正在加载白板")}
          </div>
        ) : null}
        {composition && (
          <Suspense fallback={<div className="video-board-loading" role="status">
            <LoaderCircle size={18} className="spin" />{t("Opening video composition…", "正在打开视频合成…")}
          </div>}>
            <VideoStudio
              target={composition}
              board={{ layers: boardVideoLayers, pinOutput: pinVideoOutput }}
              close={() => {
                setComposition(null);
                void fetchBoardAssets(target.runId).then(setAssets).catch(() => {});
                requestAnimationFrame(() => (compositionTrigger.current ?? editor?.getContainer())?.focus());
              }}
              notify={notify}
            />
          </Suspense>
        )}
      </div>
    </div>
  );
}

function fitShape(editor: Editor, shape: TLShape) {
  const bounds = editor.getShapePageBounds(shape);
  if (!bounds) return;
  const padded = bounds.clone().expandBy(80);
  editor.zoomToBounds(padded, { animation: { duration: 220 }, inset: 0 });
}

function AssetInspector({
  editor,
  shape,
  shapes,
  onNotice,
}: {
  editor: Editor;
  shape: TLShape;
  shapes: TLShape[];
  onNotice: (message: string) => void;
}) {
  const { t } = useI18n();
  const props = shape.props as {
    mark: number;
    role: BoardRole;
    caption: string;
  };
  const regions = shapes.filter(
    (candidate) =>
      candidate.type === REGION_SHAPE && candidate.parentId === shape.id,
  );

  function updateMark(raw: string) {
    const mark = Number(raw);
    if (!Number.isInteger(mark) || mark < 1 || mark > MAX_MARK) return;
    const clash = editor
      .getCurrentPageShapes()
      .some(
        (candidate) =>
          candidate.type === ASSET_SHAPE &&
          candidate.id !== shape.id &&
          Number((candidate.props as { mark?: number }).mark) === mark,
      );
    if (clash) {
      onNotice(t(`Number ${mark} is already used.`, `编号 ${mark} 已被占用。`));
      return;
    }
    editor.updateShape({
      id: shape.id,
      type: ASSET_SHAPE,
      props: { mark },
    });
  }

  return (
    <section className="board-section board-inspector">
      <div className="board-section-head">
        <p>{t("Selected asset", "选中的素材")}</p>
        <span>{circledMark(props.mark)}</span>
      </div>
      <div className="board-field-grid">
        <label>
          <span>{t("Number", "编号")}</span>
          <input
            type="number"
            min={1}
            max={MAX_MARK}
            value={props.mark}
            onChange={(event) => updateMark(event.target.value)}
          />
        </label>
        <label>
          <span>{t("Role", "用途")}</span>
          <select
            value={props.role}
            onChange={(event) =>
              editor.updateShape({
                id: shape.id,
                type: ASSET_SHAPE,
                props: { role: event.target.value as BoardRole },
              })
            }
          >
            {ROLES.map((role) => (
              <option key={role.value} value={role.value}>
                {t(role.en, role.zh)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="board-field">
        <span>{t("Caption the agent sees", "agent 看到的素材名")}</span>
        <input
          value={props.caption}
          maxLength={300}
          placeholder={t("e.g. the model's own photo", "例如：模特实拍原图")}
          onChange={(event) =>
            editor.updateShape({
              id: shape.id,
              type: ASSET_SHAPE,
              props: { caption: event.target.value },
            })
          }
        />
      </label>
      <div className="board-region-list">
        <div className="board-section-head">
          <p>{t("Marked areas", "框选区域")}</p>
          <span>{regions.length}</span>
        </div>
        {regions.length ? (
          regions.map((region) => {
            const note = String((region.props as { note?: string }).note ?? "");
            return (
              <div key={region.id} className="board-region-row">
                <textarea
                  value={note}
                  maxLength={500}
                  rows={2}
                  placeholder={t(
                    "What should change in this box?",
                    "这个框里要改什么？",
                  )}
                  onChange={(event) =>
                    editor.updateShape({
                      id: region.id,
                      type: REGION_SHAPE,
                      props: { note: event.target.value },
                    })
                  }
                />
                <div className="board-region-actions">
                  <button
                    type="button"
                    className="board-link-button"
                    onClick={() => {
                      editor.select(region.id);
                      fitShape(editor, region);
                    }}
                  >
                    <Maximize2 size={12} />
                    {t("Locate", "定位")}
                  </button>
                  <button
                    type="button"
                    className="board-link-button is-danger"
                    onClick={() => editor.deleteShapes([region.id])}
                  >
                    <Trash2 size={12} />
                    {t("Remove", "删除")}
                  </button>
                </div>
              </div>
            );
          })
        ) : (
          <p className="board-empty-note">
            {t(
              "Draw a box on this asset with the region tool to mark what changes.",
              "用框选工具在这个素材上画框，标出要修改的地方。",
            )}
          </p>
        )}
      </div>
    </section>
  );
}

function RegionInspector({
  editor,
  shape,
  focus,
}: {
  editor: Editor;
  shape: TLShape;
  focus: boolean;
}) {
  const { t } = useI18n();
  const note = String((shape.props as { note?: string }).note ?? "");
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!focus) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 80);
    return () => window.clearTimeout(timer);
  }, [focus]);

  return (
    <section className="board-section board-inspector">
      <div className="board-section-head">
        <p>{t("Marked area", "框选区域")}</p>
        <span>
          <SquareDashed size={13} />
        </span>
      </div>
      <label className="board-field">
        <span>{t("What should change here?", "这里要改什么？")}</span>
        <textarea
          ref={inputRef}
          value={note}
          maxLength={500}
          rows={3}
          placeholder={t(
            "e.g. remove the price tag, keep the stitching",
            "例如：去掉吊牌，保留走线",
          )}
          onChange={(event) =>
            editor.updateShape({
              id: shape.id,
              type: REGION_SHAPE,
              props: { note: event.target.value },
            })
          }
        />
      </label>
      <Button
        variant="outline"
        onClick={() => editor.deleteShapes([shape.id])}
      >
        <Trash2 size={14} />
        {t("Remove this box", "删除这个框")}
      </Button>
    </section>
  );
}

function FrameInspector({
  editor,
  shape,
  shapes,
}: {
  editor: Editor;
  shape: TLShape;
  shapes: TLShape[];
}) {
  const { t } = useI18n();
  const props = shape.props as { w: number; h: number; name?: string };
  const frameName = String(props.name ?? "");
  const children = shapes.filter((candidate) => candidate.parentId === shape.id);

  function describeChild(child: TLShape): string {
    if (child.type === ASSET_SHAPE) {
      const p = child.props as { mark: number; caption?: string; uri: string };
      return `${circledMark(p.mark)} ${p.caption?.trim() || p.uri.split(/[\\/]/).pop() || t("Asset", "素材")}`;
    }
    if (child.type === BRIEF_SHAPE) {
      const p = child.props as { title?: string; section?: string };
      return p.title?.trim() || p.section || t("Brief card", "需求卡");
    }
    if (child.type === "frame") {
      const p = child.props as { name?: string };
      const idx = shapes.filter((s) => s.type === "frame").findIndex((s) => s.id === child.id) + 1;
      return p.name?.trim() || t(`Frame ${idx || 1}`, `画框 ${idx || 1}`);
    }
    if (child.type === "note" || child.type === "text") {
      const idx = shapes.filter((s) => s.type === child.type).findIndex((s) => s.id === child.id) + 1;
      return (
        safeRichTextPreview(editor, child) ||
        (child.type === "note"
          ? t(`Sticky note ${idx || 1}`, `便签 ${idx || 1}`)
          : t(`Text ${idx || 1}`, `文字 ${idx || 1}`))
      );
    }
    if (child.type === STAGE_SHAPE) {
      return String((child.props as { stage?: string }).stage || t("Stage", "阶段"));
    }
    return child.type;
  }

  return (
    <section className="board-section board-inspector">
      <div className="board-section-head">
        <p>{t("Selected frame", "选中的画框")}</p>
        <span>
          <Frame size={13} />
        </span>
      </div>
      <label className="board-field">
        <span>{t("Name", "名称")}</span>
        <input
          value={frameName}
          maxLength={160}
          placeholder={t("e.g. Hero Layout Frame", "例如：主图版式区")}
          onChange={(event) =>
            editor.updateShape({
              id: shape.id,
              type: "frame",
              props: { name: event.target.value },
            })
          }
        />
      </label>
      <div className="board-field-grid">
        <label>
          <span>{t("Width", "宽")}</span>
          <input
            type="number"
            min={80}
            value={Math.round(props.w || 640)}
            onChange={(event) => {
              const nextW = Number(event.target.value);
              if (Number.isFinite(nextW) && nextW >= 80) {
                editor.updateShape({
                  id: shape.id,
                  type: "frame",
                  props: { w: nextW },
                });
              }
            }}
          />
        </label>
        <label>
          <span>{t("Height", "高")}</span>
          <input
            type="number"
            min={80}
            value={Math.round(props.h || 480)}
            onChange={(event) => {
              const nextH = Number(event.target.value);
              if (Number.isFinite(nextH) && nextH >= 80) {
                editor.updateShape({
                  id: shape.id,
                  type: "frame",
                  props: { h: nextH },
                });
              }
            }}
          />
        </label>
      </div>
      <div className="board-region-actions">
        <button
          type="button"
          className="board-link-button"
          onClick={() => fitShape(editor, shape)}
        >
          <Maximize2 size={12} />
          {t("Locate on canvas", "在画布定位")}
        </button>
      </div>
      <div className="board-region-list">
        <div className="board-section-head">
          <p>{t("Inside this frame", "画框内元素")}</p>
          <span>{children.length}</span>
        </div>
        {children.length ? (
          <div className="board-outline">
            {children.map((child) => (
              <button
                key={child.id}
                type="button"
                className="board-outline-row"
                onClick={() => {
                  editor.select(child.id);
                  fitShape(editor, child);
                }}
              >
                <span className="board-outline-text">{describeChild(child)}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="board-empty-note">
            {t(
              "Drag assets or brief cards into this frame to group them.",
              "把素材或需求卡片拖入此画框即可归组。",
            )}
          </p>
        )}
      </div>
    </section>
  );
}

const QUICK_HANDLES = [
  { key: "top", fx: 0.5, fy: 0, dx: 0, dy: -1, rotate: -90 },
  { key: "right", fx: 1, fy: 0.5, dx: 1, dy: 0, rotate: 0 },
  { key: "bottom", fx: 0.5, fy: 1, dx: 0, dy: 1, rotate: 90 },
  { key: "left", fx: 0, fy: 0.5, dx: -1, dy: 0, rotate: 180 },
] as const;
/** Handles sit just outside the edge, like draw.io's link arrows. */
const QUICK_HANDLE_GAP = 11;
/** Pointer distance from the shape that reveals the handles. */
const QUICK_HOVER_MARGIN = 26;

type QuickDrag = {
  sourceId: TLShapeId;
  start: { x: number; y: number };
  startPage: { x: number; y: number };
};

const CONNECTABLE_SHAPE_TYPES = new Set<string>([
  ASSET_SHAPE,
  BRIEF_SHAPE,
  "frame",
  "note",
  "text",
  REGION_SHAPE,
  STAGE_SHAPE,
  "draw",
]);

function isConnectableShape(shape: TLShape | undefined): shape is TLShape {
  return Boolean(shape && !shape.isLocked && CONNECTABLE_SHAPE_TYPES.has(shape.type));
}

/** Drawio-style link points: hover any connectable object and drag a handle onto
 * another one to create a bound arrow in a single undoable step. */
function QuickConnect({
  editor,
  onNotice,
}: {
  editor: Editor;
  onNotice?: (message: string) => void;
}) {
  const { t } = useI18n();
  const [hoveredShapeId, setHoveredShapeId] = useState<TLShapeId | null>(null);
  const [drag, setDrag] = useState<{
    sourceId: TLShapeId;
    start: { x: number; y: number };
    point: { x: number; y: number };
    targetId: TLShapeId | null;
    targetBounds: { x: number; y: number; w: number; h: number } | null;
  } | null>(null);
  const dragRef = useRef<QuickDrag | null>(null);
  const selectedIds = useValue(
    "board quick selection",
    () => editor.getSelectedShapeIds(),
    [editor],
  );
  const toolId = useValue(
    "board quick tool",
    () => editor.getCurrentToolId(),
    [editor],
  );
  const interacting = useValue(
    "board quick interacting",
    () =>
      editor.isInAny(
        "select.translating",
        "select.resizing",
        "select.rotating",
        "select.brushing",
      ),
    [editor],
  );
  const editing = useValue(
    "board quick editing",
    () => editor.getEditingShapeId(),
    [editor],
  );
  // Reading the camera re-renders the handles as the canvas pans or zooms.
  useValue("board quick camera", () => editor.getCamera(), [editor]);
  const dragging = drag !== null;

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      if (dragRef.current) return;
      const targetEl = event.target as Element | null;
      if (targetEl?.closest(".board-quick-handle")) return;
      if (!editor.getContainer().contains(targetEl)) {
        setHoveredShapeId((current) => (current === null ? current : null));
        return;
      }
      // screenToPage takes client coordinates; pageToScreen/pageToViewport are
      // different spaces, so never mix them with the overlay's own offsets.
      const page = editor.screenToPage({
        x: event.clientX,
        y: event.clientY,
      });
      const hoverMargin = QUICK_HOVER_MARGIN / editor.getZoomLevel();
      let shape = editor.getShapeAtPoint(page, {
        hitInside: true,
        hitFrameInside: false,
        margin: 0,
        filter: isConnectableShape,
      });
      if (!shape) {
        const currentSelected = editor.getSelectedShapeIds();
        if (currentSelected.length === 1) {
          const selectedShape = editor.getShape(currentSelected[0]);
          if (
            isConnectableShape(selectedShape) &&
            editor
              .getShapePageBounds(selectedShape)
              ?.clone()
              .expandBy(hoverMargin)
              .containsPoint(page)
          ) {
            shape = selectedShape;
          }
        }
      }
      if (!shape) {
        shape = editor.getShapeAtPoint(page, {
          hitInside: true,
          hitFrameInside: true,
          // Margins are page units; keep the reveal distance constant on screen.
          margin: hoverMargin,
          filter: isConnectableShape,
        });
      }
      setHoveredShapeId((current) =>
        current === (shape?.id ?? null) ? current : (shape?.id ?? null),
      );
    };
    window.addEventListener("pointermove", onMove);
    return () => window.removeEventListener("pointermove", onMove);
  }, [editor]);

  useEffect(() => {
    if (!dragRef.current) return;
    const container = editor.getContainer();
    // pageToViewport is relative to the canvas box, which is where the
    // overlay is positioned; pageToScreen would add the window offset again.
    const toViewport = (event: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const toPage = (event: PointerEvent) =>
      editor.screenToPage({ x: event.clientX, y: event.clientY });
    const findTarget = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current) return undefined;
      const page = toPage(event);
      const canTarget = (candidate: TLShape) =>
        isConnectableShape(candidate) && candidate.id !== current.sourceId;
      return (
        editor.getShapeAtPoint(page, {
          hitInside: true,
          hitFrameInside: false,
          margin: 0,
          filter: canTarget,
        }) ??
        editor.getShapeAtPoint(page, {
          hitInside: true,
          hitFrameInside: true,
          margin: 14 / editor.getZoomLevel(),
          filter: canTarget,
        })
      );
    };
    const onMove = (event: PointerEvent) => {
      const point = toViewport(event);
      const target = findTarget(event);
      const bounds = target ? editor.getShapePageBounds(target) : undefined;
      const targetBounds = bounds
        ? (() => {
            const topLeft = editor.pageToViewport({
              x: bounds.minX,
              y: bounds.minY,
            });
            const bottomRight = editor.pageToViewport({
              x: bounds.maxX,
              y: bounds.maxY,
            });
            return {
              x: topLeft.x - 4,
              y: topLeft.y - 4,
              w: bottomRight.x - topLeft.x + 8,
              h: bottomRight.y - topLeft.y + 8,
            };
          })()
        : null;
      setDrag((current) =>
        current
          ? { ...current, point, targetId: target?.id ?? null, targetBounds }
          : current,
      );
    };
    const finish = () => {
      dragRef.current = null;
      setDrag(null);
    };
    const onUp = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current) return;
      const target = findTarget(event);
      if (target) {
        const drop = toPage(event);
        const sourceShape = editor.getShape(current.sourceId);
        let arrowHue: "image" | "text" | "video" = "image";
        if (sourceShape?.type === ASSET_SHAPE) {
          arrowHue =
            (sourceShape.props as { mediaKind?: string }).mediaKind === "video"
              ? "video"
              : "image";
        } else if (sourceShape?.type === BRIEF_SHAPE) {
          const bp = sourceShape.props as { section: string; fieldsJson?: string };
          arrowHue = inferBriefMediaHue(bp.section, bp.fieldsJson);
        } else if (sourceShape?.type === "note" || sourceShape?.type === "text") {
          arrowHue = "text";
        }
        const arrowColor = paletteForNode(arrowHue, "human", null).tldraw;
        const arrowId = createShapeId();
        editor.run(() => {
          editor.createShape({
            id: arrowId,
            type: "arrow",
            x: current.startPage.x,
            y: current.startPage.y,
            props: {
              start: { x: 0, y: 0 },
              end: {
                x: drop.x - current.startPage.x,
                y: drop.y - current.startPage.y,
              },
              color: arrowColor as never,
              dash: "solid" as never,
            },
          });
          editor.createBindings([
            {
              type: "arrow",
              fromId: arrowId,
              toId: current.sourceId,
              props: {
                terminal: "start",
                normalizedAnchor: { x: 0.5, y: 0.5 },
                isExact: false,
                isPrecise: true,
              },
            },
            {
              type: "arrow",
              fromId: arrowId,
              toId: target.id,
              props: {
                terminal: "end",
                normalizedAnchor: { x: 0.5, y: 0.5 },
                isExact: false,
                isPrecise: true,
              },
            },
          ]);
          editor.select(arrowId);
        });
        onNotice?.(
          t(
            "Linked. Double-click the arrow to describe the relation.",
            "已连接。双击箭头可以补充说明。",
          ),
        );
      }
      finish();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") finish();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("keydown", onKey);
    };
  }, [dragging, editor, onNotice, t]);

  const sourceId =
    drag?.sourceId ??
    (toolId === "select" && !editing && !interacting
      ? hoveredShapeId ?? (selectedIds.length === 1 ? selectedIds[0] : null)
      : null);
  const source = sourceId ? editor.getShape(sourceId) : undefined;
  const bounds = useValue(
    "board quick bounds",
    () => (sourceId ? editor.getShapePageBounds(sourceId) ?? null : null),
    [editor, sourceId],
  );
  if (!isConnectableShape(source) || !bounds) return null;
  const handles = QUICK_HANDLES.map((handle) => {
    const viewport = editor.pageToViewport({
      x: bounds.x + bounds.w * handle.fx,
      y: bounds.y + bounds.h * handle.fy,
    });
    return {
      ...handle,
      x: viewport.x + handle.dx * QUICK_HANDLE_GAP,
      y: viewport.y + handle.dy * QUICK_HANDLE_GAP,
    };
  });

  function begin(
    event: React.PointerEvent<HTMLButtonElement>,
    shapeId: TLShapeId,
    start: { x: number; y: number },
  ) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    dragRef.current = {
      sourceId: shapeId,
      start,
      startPage: editor.screenToPage({
        x: event.clientX,
        y: event.clientY,
      }),
    };
    setDrag({
      sourceId: shapeId,
      start,
      point: start,
      targetId: null,
      targetBounds: null,
    });
  }

  return (
    <>
      <div className="board-quick-handles">
        {handles.map((handle) => (
          <button
            key={handle.key}
            type="button"
            className="board-quick-handle"
            style={{ left: handle.x, top: handle.y }}
            title={t("Drag to connect to another item", "拖动连接到画布上的其他对象")}
            aria-label={t("Connect from this item", "从此对象开始连线")}
            onPointerDown={(event) => begin(event, source.id, handle)}
          >
            <ChevronRight
              size={10}
              style={{ transform: `rotate(${handle.rotate}deg)` }}
            />
          </button>
        ))}
      </div>
      {drag ? (
        <svg className="board-quick-link" aria-hidden="true">
          <defs>
            <marker
              id="board-quick-arrowhead"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" style={{ fill: "var(--primary)" }} />
            </marker>
          </defs>
          <line
            x1={drag.start.x}
            y1={drag.start.y}
            x2={drag.point.x}
            y2={drag.point.y}
            style={{ stroke: "var(--primary)" }}
            strokeWidth={1.8}
            strokeDasharray="5 4"
            markerEnd="url(#board-quick-arrowhead)"
          />
        </svg>
      ) : null}
      {drag?.targetBounds ? (
        <div
          className="board-quick-target"
          style={{
            left: drag.targetBounds.x,
            top: drag.targetBounds.y,
            width: drag.targetBounds.w,
            height: drag.targetBounds.h,
          }}
        />
      ) : null}
    </>
  );
}

function BoardToolbar({
  editor,
  onAddBriefCard,
}: {
  editor: Editor;
  onAddBriefCard: (section: BriefSection) => void;
}) {
  const { t, locale } = useI18n();
  const zh = locale === "zh";
  const [briefMenuOpen, setBriefMenuOpen] = useState(false);
  const [hoveredBrief, setHoveredBrief] = useState<BriefSection | null>(null);
  const tool = useValue("board tool", () => editor.getCurrentToolId(), [editor]);
  const canUndo = useValue("board undo", () => editor.getCanUndo(), [editor]);
  const canRedo = useValue("board redo", () => editor.getCanRedo(), [editor]);
  const assetCount = useValue(
    "board assets",
    () =>
      editor
        .getCurrentPageShapes()
        .filter((shape) => shape.type === ASSET_SHAPE).length,
    [editor],
  );

  const briefOptions: { section: BriefSection; en: string; zh: string }[] = [
    { section: "goal", en: "Goal & Idea", zh: "核心想法与目标" },
    { section: "deliverables", en: "Output Size & Deliverables", zh: "输出尺寸与交付规格" },
    { section: "asset_lock", en: "Asset Dimensions Lock", zh: "资产维度锁（确定性）" },
    { section: "camera_lighting", en: "Camera Lens & Lighting", zh: "镜头与布光引导" },
    { section: "channel", en: "Channel & Audience", zh: "渠道与受众" },
    { section: "constraints", en: "Must-Haves & Avoid", zh: "必含与禁忌" },
    { section: "copy", en: "Copy & Tone", zh: "文案与语气" },
    { section: "references", en: "Visual Direction", zh: "视觉方向" },
    { section: "custom", en: "Custom Card", zh: "自定义卡片" },
  ];

  const tools: {
    id: string;
    label: [string, string];
    icon: typeof MousePointer2;
  }[] = [
    { id: "select", label: ["Select", "选择"], icon: MousePointer2 },
    { id: "hand", label: ["Pan", "平移"], icon: Hand },
    { id: "arrow", label: ["Arrow", "箭头"], icon: ArrowUpRight },
    { id: "draw", label: ["Draw", "画笔"], icon: Pencil },
    { id: "note", label: ["Note", "便签"], icon: StickyNote },
    { id: "text", label: ["Text", "文字"], icon: TypeIcon },
    { id: "frame", label: ["Frame", "画框"], icon: Frame },
    { id: REGION_TOOL, label: ["Mark an area", "框选区域"], icon: SquareDashed },
  ];

  return (
    <div className="board-toolbar" role="toolbar" aria-label={t("Board tools", "白板工具")}>
      <div className="board-brief-anchor">
        <button
          type="button"
          className={`board-tool${briefMenuOpen ? " is-active" : ""}`}
          aria-expanded={briefMenuOpen}
          aria-label={t("Add Brief Card", "添加结构化需求卡片")}
          title={t("Add Brief Card", "添加结构化需求卡片")}
          onClick={() => {
            setBriefMenuOpen((open) => {
              if (open) setHoveredBrief(null);
              return !open;
            });
          }}
        >
          <LayoutTemplate size={16} />
        </button>
        {briefMenuOpen ? (
          <div
            className="board-brief-menu-shell"
            onMouseLeave={() => setHoveredBrief(null)}
          >
            <div className="board-brief-menu" role="menu">
              {briefOptions.map((opt) => {
                const hue = inferBriefMediaHue(opt.section);
                const isHovered = hoveredBrief === opt.section;
                return (
                  <button
                    key={opt.section}
                    type="button"
                    role="menuitem"
                    className={isHovered ? "is-hovered" : ""}
                    onMouseEnter={() => setHoveredBrief(opt.section)}
                    onFocus={() => setHoveredBrief(opt.section)}
                    onClick={() => {
                      setBriefMenuOpen(false);
                      setHoveredBrief(null);
                      onAddBriefCard(opt.section);
                    }}
                  >
                    <span className={`board-brief-menu-dot is-${hue}`} aria-hidden="true" />
                    <span className="board-brief-menu-label">{t(opt.en, opt.zh)}</span>
                    <ChevronRight size={13} className="board-brief-menu-arrow" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
            {hoveredBrief ? (
              <BriefCardPreviewCard section={hoveredBrief} zh={zh} />
            ) : null}
          </div>
        ) : null}
      </div>
      <button
        type="button"
        className="board-tool"
        aria-label={t("Add Output Size & Resolution card", "添加输出尺寸与分辨率控件")}
        title={t("Add Output Size & Resolution card", "添加输出尺寸与分辨率控件")}
        onClick={() => {
          setBriefMenuOpen(false);
          onAddBriefCard("deliverables");
        }}
      >
        <Scaling size={16} />
      </button>
      <span className="board-tool-divider" />
      {tools.map((entry) => {
        const Icon = entry.icon;
        const active = tool === entry.id || (entry.id === REGION_TOOL && tool.startsWith(REGION_TOOL));
        return (
          <button
            key={entry.id}
            type="button"
            className={`board-tool${active ? " is-active" : ""}`}
            aria-pressed={active}
            title={t(entry.label[0], entry.label[1])}
            onClick={() => {
              if (entry.id === "note" || entry.id === "text") {
                editor.setStyleForNextShapes(DefaultColorStyle, "orange");
              } else if (entry.id === "draw" || entry.id === "arrow") {
                editor.setStyleForNextShapes(DefaultDashStyle, "solid");
              }
              editor.setCurrentTool(entry.id);
            }}
          >
            <Icon size={16} />
          </button>
        );
      })}
      <span className="board-tool-divider" />
      <button
        type="button"
        className="board-tool"
        title={t("Undo", "撤销")}
        disabled={!canUndo}
        onClick={() => editor.undo()}
      >
        <Undo2 size={16} />
      </button>
      <button
        type="button"
        className="board-tool"
        title={t("Redo", "重做")}
        disabled={!canRedo}
        onClick={() => editor.redo()}
      >
        <Redo2 size={16} />
      </button>
      <button
        type="button"
        className="board-tool"
        title={t("Tidy assets into a row", "把素材排成一行")}
        disabled={assetCount < 2}
        onClick={() => tidyAssets(editor)}
      >
        <AlignHorizontalSpaceAround size={16} />
      </button>
      <span className="board-tool-divider" />
      <button
        type="button"
        className="board-tool"
        title={t("Zoom out", "缩小")}
        onClick={() => editor.zoomOut()}
      >
        <ZoomOut size={16} />
      </button>
      <button
        type="button"
        className="board-tool"
        title={t("Zoom in", "放大")}
        onClick={() => editor.zoomIn()}
      >
        <ZoomIn size={16} />
      </button>
      <button
        type="button"
        className="board-tool"
        title={t("Fit to content", "适应内容")}
        onClick={() => editor.zoomToFit({ animation: { duration: 200 } })}
      >
        <Maximize2 size={16} />
      </button>
    </div>
  );
}

function InspirationPickerModal({
  items,
  totalCount,
  loading,
  busy,
  query,
  onQueryChange,
  onClose,
  onConfirm,
}: {
  items: InspirationItem[];
  totalCount: number;
  loading: boolean;
  busy: boolean;
  query: string;
  onQueryChange: (value: string) => void;
  onClose: () => void;
  onConfirm: (
    item: InspirationItem,
    options: { mediaIndices: number[]; includePrompt: boolean },
  ) => void;
}) {
  const { t } = useI18n();
  const [selectedId, setSelectedId] = useState<string>("");
  const [selectedIndices, setSelectedIndices] = useState<number[]>([0]);
  const [includePrompt, setIncludePrompt] = useState(true);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const selectedItem =
    items.find((item) => item.id === selectedId) ?? items[0] ?? null;
  const mediaList = selectedItem ? getItemMediaList(selectedItem) : [];
  const hasPrompt = Boolean(selectedItem?.prompt?.trim());

  useEffect(() => {
    if (!selectedItem) return;
    const list = getItemMediaList(selectedItem);
    setSelectedIndices(list.length > 0 ? [0] : []);
    setIncludePrompt(Boolean(selectedItem.prompt?.trim()));
    setCopiedPrompt(false);
  }, [selectedItem?.id]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const toggleIndex = (idx: number) => {
    setSelectedIndices((current) =>
      current.includes(idx)
        ? current.filter((v) => v !== idx)
        : [...current, idx].sort((a, b) => a - b),
    );
  };

  const selectAllMedia = () => {
    setSelectedIndices(mediaList.map((_, idx) => idx));
  };

  const copyPrompt = async () => {
    if (!selectedItem?.prompt) return;
    try {
      await navigator.clipboard.writeText(selectedItem.prompt);
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 1600);
    } catch {
      /* Clipboard write can fail if unfocused. */
    }
  };

  const willAddPrompt = Boolean(hasPrompt && includePrompt);
  const canConfirm = Boolean(
    selectedItem && !busy && (selectedIndices.length > 0 || willAddPrompt),
  );

  const confirmLabel = (() => {
    const imgCount = selectedIndices.length;
    if (imgCount > 0 && willAddPrompt) {
      return t(
        `Add ${imgCount} ${imgCount === 1 ? "image" : "images"} + prompt to Board`,
        `添加 ${imgCount} 张素材 + 提示词卡到画布`,
      );
    }
    if (imgCount > 0) {
      return t(
        `Add ${imgCount} ${imgCount === 1 ? "image" : "images"} to Board`,
        `添加 ${imgCount} 张素材到画布`,
      );
    }
    if (willAddPrompt) {
      return t("Add prompt card to Board", "仅添加提示词卡片到画布");
    }
    return t("Select images or prompt", "请选择素材或提示词");
  })();

  return (
    <div
      className="board-insp-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t("Pick from Inspiration Library", "从灵感库选择参考")}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="board-insp-modal">
        <header className="board-insp-modal-header">
          <div>
            <h3>{t("Inspiration Library", "灵感库参考选择")}</h3>
            <p>
              {t(
                "Preview images cleanly, read the full prompt, and choose exactly what to pin onto the canvas.",
                "完整预览图片与提示词，确认勾选后再添加到白板，避免一次性全部塞入。",
              )}
            </p>
          </div>
          <button
            type="button"
            className="board-close"
            onClick={onClose}
            aria-label={t("Close", "关闭")}
          >
            <X size={17} />
          </button>
        </header>

        <div className="board-insp-modal-body">
          <div className="board-insp-modal-list-pane">
            <div className="board-insp-search-wrap">
              <Search size={14} />
              <input
                type="text"
                value={query}
                placeholder={t("Search title, tags, or prompt…", "搜索标题、标签或提示词…")}
                onChange={(event) => onQueryChange(event.target.value)}
              />
            </div>

            {loading ? (
              <div className="board-insp-empty">
                <LoaderCircle size={18} className="spin" />
                <span>{t("Loading inspirations…", "正在加载灵感库…")}</span>
              </div>
            ) : items.length ? (
              <div className="board-insp-card-list">
                {items.map((item) => {
                  const thumb = resolveInspirationMediaUrl(
                    item.poster_url || item.media_url,
                  );
                  const count = getItemMediaList(item).length;
                  const active = selectedItem?.id === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`board-insp-list-card${active ? " is-selected" : ""}`}
                      onClick={() => setSelectedId(item.id)}
                    >
                      <div className="board-insp-list-thumb">
                        {thumb ? (
                          <img src={thumb} alt={item.title} loading="lazy" />
                        ) : (
                          <Sparkles size={16} />
                        )}
                      </div>
                      <div className="board-insp-list-meta">
                        <strong>{item.title}</strong>
                        <div className="board-insp-list-badges">
                          {item.category ? <span>{item.category}</span> : null}
                          {count > 0 ? (
                            <span>{t(`${count} media`, `${count} 张`)}</span>
                          ) : null}
                          {item.prompt?.trim() ? (
                            <span className="is-prompt">{t("Prompt", "有提示词")}</span>
                          ) : null}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="board-insp-empty">
                <span>
                  {totalCount
                    ? t("No inspirations match your search.", "没有匹配的灵感。")
                    : t("Your Inspiration Library is empty.", "灵感库暂无条目。")}
                </span>
              </div>
            )}
          </div>

          <div className="board-insp-modal-detail-pane">
            {selectedItem ? (
              <>
                <div className="board-insp-detail-head">
                  <div>
                    <h4>{selectedItem.title}</h4>
                    <div className="board-insp-detail-sub">
                      {selectedItem.category ? (
                        <span className="board-insp-cat-pill">
                          {selectedItem.category}
                        </span>
                      ) : null}
                      {selectedItem.credit_url ? (
                        <a
                          href={selectedItem.credit_url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <ExternalLink size={11} />
                          <span>
                            {selectedItem.credit_name || selectedItem.credit_url}
                          </span>
                        </a>
                      ) : selectedItem.credit_name ? (
                        <span>{selectedItem.credit_name}</span>
                      ) : null}
                      {selectedItem.model ? (
                        <span>{`${t("Model: ", "模型：")}${selectedItem.model}`}</span>
                      ) : null}
                    </div>
                  </div>
                  {mediaList.length > 1 ? (
                    <div className="board-insp-select-actions">
                      <button type="button" onClick={selectAllMedia}>
                        {t("Select all", "全选图片")}
                      </button>
                      <button type="button" onClick={() => setSelectedIndices([])}>
                        {t("Clear", "清空")}
                      </button>
                    </div>
                  ) : null}
                </div>

                {mediaList.length ? (
                  <div
                    className={`board-insp-media-grid${mediaList.length === 1 ? " is-single" : ""}`}
                  >
                    {mediaList.map((entry, idx) => {
                      const src = resolveInspirationMediaUrl(
                        entry.media_type === "video"
                          ? entry.poster_url || entry.media_url
                          : entry.media_url,
                      );
                      const checked = selectedIndices.includes(idx);
                      return (
                        <button
                          key={`${entry.media_url}-${idx}`}
                          type="button"
                          className={`board-insp-media-tile${checked ? " is-checked" : ""}`}
                          onClick={() => toggleIndex(idx)}
                          aria-pressed={checked}
                        >
                          <div className="board-insp-media-frame">
                            {entry.media_type === "video" && !entry.poster_url ? (
                              <Video size={24} />
                            ) : (
                              <img src={src} alt={`${selectedItem.title} ${idx + 1}`} />
                            )}
                          </div>
                          <span className="board-insp-media-check">
                            {checked ? <Check size={12} /> : idx + 1}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="board-insp-empty">
                    <span>{t("No media attached to this inspiration.", "此灵感暂无图片。")}</span>
                  </div>
                )}

                <div className="board-insp-prompt-box">
                  <div className="board-insp-prompt-head">
                    <span>{t("Reference Prompt", "灵感提示词 Prompt")}</span>
                    {hasPrompt ? (
                      <div className="board-insp-prompt-actions">
                        <label className="board-insp-prompt-toggle">
                          <input
                            type="checkbox"
                            checked={includePrompt}
                            onChange={(event) => setIncludePrompt(event.target.checked)}
                          />
                          <span>{t("Add as Brief Card", "同时作为卡片放到画布")}</span>
                        </label>
                        <button type="button" onClick={() => void copyPrompt()}>
                          {copiedPrompt ? <Check size={12} /> : <Copy size={12} />}
                          <span>{copiedPrompt ? t("Copied", "已复制") : t("Copy", "复制")}</span>
                        </button>
                      </div>
                    ) : null}
                  </div>
                  {hasPrompt ? (
                    <pre className="board-insp-prompt-text">{selectedItem.prompt}</pre>
                  ) : (
                    <p className="board-insp-prompt-empty">
                      {t("No prompt saved for this inspiration yet.", "此灵感暂未保存提示词。")}
                    </p>
                  )}
                </div>

                {selectedItem.notes ? (
                  <p className="board-insp-notes">{selectedItem.notes}</p>
                ) : null}
              </>
            ) : (
              <div className="board-insp-empty">
                <span>
                  {t(
                    "Select an inspiration on the left to inspect its images and prompt.",
                    "在左侧选择一个灵感以查看完整图片与提示词。",
                  )}
                </span>
              </div>
            )}
          </div>
        </div>

        <footer className="board-insp-modal-footer">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {t("Cancel", "取消")}
          </Button>
          <Button
            disabled={!canConfirm}
            onClick={() => {
              if (!selectedItem) return;
              onConfirm(selectedItem, {
                mediaIndices: selectedIndices,
                includePrompt: willAddPrompt,
              });
            }}
          >
            {busy ? <LoaderCircle size={14} className="spin" /> : <Plus size={14} />}
            {confirmLabel}
          </Button>
        </footer>
      </div>
    </div>
  );
}

function AssetLockKbPickerModal({
  assets,
  loading,
  query,
  onQueryChange,
  onClose,
  onPick,
}: {
  assets: ReusableAssetRecord[];
  loading: boolean;
  query: string;
  onQueryChange: (q: string) => void;
  onClose: () => void;
  onPick: (asset: ReusableAssetRecord, pinCards: boolean) => void;
}) {
  const { t, locale } = useI18n();
  const zh = locale === "zh";
  const [selectedId, setSelectedId] = useState<string | null>(assets[0]?.id ?? null);
  const [pinCards, setPinCards] = useState(true);

  const filtered = assets.filter((item) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      item.name.toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q) ||
      item.tags.some((tag) => tag.toLowerCase().includes(q))
    );
  });

  const selected =
    filtered.find((item) => item.id === selectedId) ?? filtered[0] ?? null;

  return (
    <div
      className="board-insp-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t("Pick Reusable Asset from KB", "从知识库选择复用资产")}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="board-insp-modal">
        <header className="board-insp-modal-header">
          <div>
            <h3>{t("Reusable Asset KB", "复用资产维度库")}</h3>
            <p>
              {t(
                "Load saved Dimension Cards and category constraints into this Asset Lock card.",
                "将已洗净的维度卡与品类约束一键载入当前锁定卡。",
              )}
            </p>
          </div>
          <button
            type="button"
            className="board-close"
            onClick={onClose}
            aria-label={t("Close", "关闭")}
          >
            <X size={17} />
          </button>
        </header>

        <div className="board-insp-modal-body">
          <div className="board-insp-modal-list-pane">
            <div className="board-insp-search-wrap">
              <Search size={14} />
              <input
                type="text"
                value={query}
                placeholder={t("Search mug, dog, bike, model…", "搜索杯子、宠物、单车、模特…")}
                onChange={(event) => onQueryChange(event.target.value)}
              />
            </div>

            {loading ? (
              <div className="board-insp-empty">
                <LoaderCircle size={18} className="spin" />
                <span>{t("Loading asset KB…", "正在加载资产维度库…")}</span>
              </div>
            ) : filtered.length ? (
              <div className="board-insp-card-list">
                {filtered.map((item) => {
                  const thumb = item.cards.find((c) => c.uri)?.uri;
                  const profile = ASSET_CATEGORY_PROFILES[item.category];
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`board-insp-list-card${selected?.id === item.id ? " is-selected" : ""}`}
                      onClick={() => setSelectedId(item.id)}
                    >
                      <div className="board-insp-list-thumb">
                        {thumb ? (
                          <img src={mediaUrl(thumb)} alt={item.name} loading="lazy" />
                        ) : (
                          <Layers size={16} />
                        )}
                      </div>
                      <div className="board-insp-list-meta">
                        <strong>{item.name}</strong>
                        <div className="board-insp-list-badges">
                          <span>{zh ? profile?.label_zh : profile?.label_en}</span>
                          <span>{t(`${item.cards.length} cards`, `${item.cards.length} 张卡`)}</span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="board-insp-empty">
                <span>
                  {t(
                    "No reusable assets yet. Create one under Product Assets -> Asset Cards KB, or fill slots on this card and Save KB.",
                    "暂无复用资产，可在「产品素材 → 资产维度库」新建，或直接在当前卡片填好后点「存库」。",
                  )}
                </span>
              </div>
            )}
          </div>

          <div className="board-insp-modal-detail-pane">
            {selected ? (
              <>
                <div className="board-insp-detail-head">
                  <div>
                    <h4>{selected.name}</h4>
                    <div className="board-insp-detail-sub">
                      <span className="board-insp-cat-pill">
                        {zh
                          ? ASSET_CATEGORY_PROFILES[selected.category]?.label_zh
                          : ASSET_CATEGORY_PROFILES[selected.category]?.label_en}
                      </span>
                      <span>
                        {selected.scope === "shared"
                          ? t("Shared", "全局共享")
                          : t("Shop project", "店铺项目")}
                      </span>
                    </div>
                  </div>
                </div>

                {selected.cards.length ? (
                  <div className="board-insp-media-grid">
                    {selected.cards.map((card) => (
                      <div key={card.id} className="board-insp-media-tile is-checked">
                        <div className="board-insp-media-frame">
                          {card.uri ? (
                            <img src={mediaUrl(card.uri)} alt={card.label || card.axis} />
                          ) : (
                            <Layers size={20} />
                          )}
                        </div>
                        <span className="board-insp-media-check">
                          {card.axis}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null}

                <div className="board-insp-prompt-box">
                  <div className="board-insp-prompt-head">
                    <span>{t("Special Modifications", "品类专项约束")}</span>
                    <label className="board-insp-prompt-toggle">
                      <input
                        type="checkbox"
                        checked={pinCards}
                        onChange={(e) => setPinCards(e.target.checked)}
                      />
                      <span>{t("Pin card images to board", "同时把维度卡图钉到白板")}</span>
                    </label>
                  </div>
                  <pre className="board-insp-prompt-text">
                    {[
                      selected.special_modifications.preserve_details
                        ? `Preserve: ${selected.special_modifications.preserve_details}`
                        : "",
                      selected.special_modifications.avoid
                        ? `Avoid: ${selected.special_modifications.avoid}`
                        : "",
                      selected.special_modifications.anti_bleed_clause || "",
                    ]
                      .filter(Boolean)
                      .join("\n")}
                  </pre>
                </div>
              </>
            ) : (
              <div className="board-insp-empty">
                <span>
                  {t("Select a reusable asset to preview its Dimension Cards.", "在左侧选择一个复用资产查看其维度卡。")}
                </span>
              </div>
            )}
          </div>
        </div>

        <footer className="board-insp-modal-footer">
          <Button variant="outline" onClick={onClose}>
            {t("Cancel", "取消")}
          </Button>
          <Button disabled={!selected} onClick={() => selected && onPick(selected, pinCards)}>
            <Check size={14} />
            {t("Apply to Card", "载入维度锁卡片")}
          </Button>
        </footer>
      </div>
    </div>
  );
}
