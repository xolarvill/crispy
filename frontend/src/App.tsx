import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  Check,
  ChevronRight,
  ChevronsUpDown,
  Copy,
  FolderClosed,
  Image,
  Layers,
  ListFilter,
  LoaderCircle,
  Menu,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  SwatchBook,
  X,
  type LucideIcon,
} from "lucide-react";
import * as Tooltip from "@radix-ui/react-tooltip";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Button } from "./components/ui/button";
import { api, type Run } from "./data";
import { LocaleSwitch, formatDateTime, useI18n } from "./i18n";
import { BrandCreativeStudio, type StudioTarget } from "./BrandCreativeStudio";
import { NewTaskModal } from "./NewTaskModal";
import { TaskWorkspace } from "./TaskWorkspace";
import {
  demoTasks,
  fetchTask,
  fetchTasks,
  HARNESS_STATUS_ORDER,
  harnessStatusLabel,
  harnessStatusTone,
  normalizeTaskStatus,
  taskToRunCompat,
  type TaskSummary,
} from "./tasks";
import InspirationsPage from "./InspirationsPage";
import OperationsPage from "./OperationsPage";
import ShopsPage from "./ShopsPage";
import MediaModelsPage from "./MediaModelsPage";
import ReusableAssetsPage from "./ReusableAssetsPage";
import { AnimatedSelection, PolishedAsset, TabPanel } from "./components/polish";
import { Breadcrumb, IconButton } from "./components/console-controls";
import { go } from "./navigation";
import {
  mediaFor,
  mediaUrl,
  RunMediaGallery,
  RunMediaStrip,
  type MediaPreviewOptions,
} from "./components/run-media";
import type { RunMedia } from "./data";
import type { VideoTarget } from "./video-data";
const VideoStudio = lazy(() => import("./VideoEditor"));
type WorkspaceProject = {
  id: string;
  name: string;
  shop_name?: string;
  url?: string;
  industry_code?: string;
  is_example?: boolean;
  active?: boolean;
  valid_state?: boolean;
};
function route() {
  const path = (location.hash.slice(1) || "/tasks").split("?")[0];
  return path === "/research" ? "/product-research" : path;
}
export default function App() {
  const { locale, t } = useI18n();
  const reduced = useReducedMotion() ?? false;
  const settingsRef = useRef<HTMLDivElement>(null);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const projectSwitcherRef = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<{
    run: Run;
    media: RunMedia;
    trigger: HTMLElement;
    options?: MediaPreviewOptions;
  } | null>(null);
  const [studio, setStudio] = useState<StudioTarget | null>(null);
  const [video, setVideo] = useState<VideoTarget | null>(() => {
    const query = new URLSearchParams(location.hash.split("?")[1]);
    return query.get("video") && query.get("run") ? { projectId: query.get("video")!, runId: query.get("run")! } : null;
  });
  const [path, setPath] = useState(route),
    [demo, setDemo] = useState(
      () => new URLSearchParams(location.search).get("mode") !== "live",
    );
  const [tasks, setTasks] = useState<TaskSummary[]>(() => (demo ? demoTasks(locale) : [])),
    [detail, setDetail] = useState<TaskSummary | null>(null),
    [loading, setLoading] = useState(!demo),
    [detailLoading, setDetailLoading] = useState(false),
    [error, setError] = useState("");
  const [revision, setRevision] = useState(0),
    [filter, setFilter] = useState("all"),
    [assetsSubTab, setAssetsSubTab] = useState<"kb" | "media">("kb"),
    [query, setQuery] = useState(""),
    [toast, setToast] = useState(""),
    [mobileNav, setMobileNav] = useState(false),
    [settingsOpen, setSettingsOpen] = useState(false),
    [workspaceProjects, setWorkspaceProjects] = useState<WorkspaceProject[]>(() => [
      { id: "example", name: "Example Shop", is_example: true, active: true, valid_state: true },
    ]),
    [activeProjectId, setActiveProjectId] = useState("example"),
    [projectMenuOpen, setProjectMenuOpen] = useState(false),
    [projectCreateOpen, setProjectCreateOpen] = useState(false),
    [newProjectId, setNewProjectId] = useState(""),
    [newProjectName, setNewProjectName] = useState(""),
    [newProjectShop, setNewProjectShop] = useState(""),
    [projectBusy, setProjectBusy] = useState(false);
  const operation = [
    "product-research",
    "competitor-research",
    "memory",
    "calendar",
    "data",
  ].find((name) => path === `/${name}`);
  const isShops = path.startsWith("/shops"),
    isModels = path.startsWith("/models"),
    isInspirations = path === "/inspirations",
    isNew = path === "/new",
    isAssets = path === "/assets",
    selectedId = path.startsWith("/tasks/")
      ? decodeURIComponent(path.slice(7))
      : null,
    selectedLower = selectedId?.toLowerCase() ?? null,
    current =
      detail &&
      (detail.id === selectedId || detail.task_code.toLowerCase() === selectedLower)
        ? detail
        : tasks.find(
            (tItem) =>
              tItem.id === selectedId ||
              tItem.task_code.toLowerCase() === selectedLower,
          );
  const viewKey = operation
    ? `operation:${operation}:${demo}`
    : isShops
      ? `shops:${demo}`
      : isModels
        ? `models:${demo}`
        : isInspirations
          ? `inspirations:${demo}`
          : isNew
            ? `new:${demo}`
            : selectedId
              ? `task:${selectedId}:${demo}`
              : isAssets
                ? `assets:${demo}`
                : `tasks:${demo}`;
  useEffect(() => {
    const update = () => {
      setPath(route());
      setMobileNav(false);
      setSettingsOpen(false);
      setProjectMenuOpen(false);
      setProjectCreateOpen(false);
      setError("");
      setPreview(null);
      setStudio(null);
      const videoQuery = new URLSearchParams(location.hash.split("?")[1]);
      if (videoQuery.get("video") && videoQuery.get("run")) setVideo({ projectId: videoQuery.get("video")!, runId: videoQuery.get("run")! });
    };
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  useEffect(() => {
    if (!settingsOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!settingsRef.current?.contains(event.target as Node))
        setSettingsOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setSettingsOpen(false);
      settingsButtonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [settingsOpen]);
  useEffect(() => {
    if (!projectMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!projectSwitcherRef.current?.contains(event.target as Node)) {
        setProjectMenuOpen(false);
        setProjectCreateOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setProjectMenuOpen(false);
      setProjectCreateOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [projectMenuOpen]);
  const filters: [string, string][] = [
    ["all", t("All", "全部")],
    ...HARNESS_STATUS_ORDER.map((s): [string, string] => [
      s,
      harnessStatusLabel(s, locale),
    ]),
  ];
  useEffect(() => {
    const labels: Record<string, string> = {
      "product-research": t("Product research", "产品研究"),
      "competitor-research": t("Competitor research", "竞品研究"),
      memory: t("Memory", "记忆库"),
      calendar: t("Publishing calendar", "发布排期"),
      data: t("Data", "数据"),
    };
    document.title = `crispy · ${
      operation
        ? labels[operation]
        : isShops
          ? t("Shops & credentials", "店铺与凭证")
          : isModels
            ? t("Media models", "媒体模型")
            : isInspirations
              ? t("Inspiration library", "灵感库")
              : isNew
                ? t("New task", "新建任务")
                : selectedId
                  ? t("Task detail", "任务详情")
                  : isAssets
                    ? t("Product assets", "产品素材")
                    : t("Tasks", "任务")
    } — the marketing workbench`;
  }, [isNew, selectedId, isAssets, isInspirations, isShops, isModels, operation, t]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (demo) {
      setWorkspaceProjects([
        {
          id: "example",
          name: t("Example Shop", "示例店铺"),
          is_example: true,
          active: true,
          valid_state: true,
        },
      ]);
      setActiveProjectId("example");
      setProjectCreateOpen(false);
      return;
    }
    const controller = new AbortController();
    api<{ active_project_id: string | null; projects: WorkspaceProject[] }>(
      "/workspace-projects",
      { signal: controller.signal },
    )
      .then((data) => {
        const list = (data.projects || []).filter((p) => p.valid_state !== false);
        setWorkspaceProjects(list);
        setActiveProjectId(data.active_project_id || list[0]?.id || "");
      })
      .catch(() => {
        // Keep existing state if the project endpoint is unavailable.
      });
    return () => controller.abort();
  }, [demo, locale]);
  useEffect(() => {
    if (demo || isShops || isModels || isInspirations || operation) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError("");
    fetchTasks()
      .then((rows) => {
        if (!cancelled) setTasks(rows);
      })
      .catch((e) => {
        if (!cancelled) setError((e as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [demo, revision, isShops, isModels, isInspirations, operation]);
  useEffect(() => {
    if (demo || isShops || isModels || isInspirations || operation) return;
    let queued: number | undefined;
    const bump = () => {
      if (!document.hidden) setRevision((r) => r + 1);
    };
    const scheduleBump = () => {
      if (document.hidden || queued) return;
      queued = window.setTimeout(() => {
        queued = undefined;
        bump();
      }, 250);
    };
    const source =
      typeof EventSource === "undefined"
        ? null
        : new EventSource("/api/runs/stream");
    source?.addEventListener("runs_changed", scheduleBump);
    const onVisible = () => {
      if (!document.hidden) bump();
    };
    document.addEventListener("visibilitychange", onVisible);
    // Safety net if the stream is unavailable or the connection has dropped.
    const fallback = window.setInterval(() => {
      if (!document.hidden) bump();
    }, 30000);
    return () => {
      source?.removeEventListener("runs_changed", scheduleBump);
      source?.close();
      if (queued) window.clearTimeout(queued);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(fallback);
    };
  }, [demo, isShops, isModels, isInspirations, operation]);
  useEffect(() => {
    setDetail(null);
  }, [selectedId, demo]);
  useEffect(() => {
    if (demo || !selectedId) {
      setDetailLoading(false);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    fetchTask(selectedId)
      .then((row) => {
        if (!cancelled) setDetail(row);
      })
      .catch((e) => {
        if (!cancelled) setError((e as Error).message);
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, demo, revision]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        document.getElementById("task-search")?.focus();
      }
      if (e.key === "Escape") setMobileNav(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(".page-title")?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, [path]);
  function switchMode(value: string) {
    setPreview(null);
    setSettingsOpen(false);
    const next = value === "demo";
    setDemo(next);
    setTasks(next ? demoTasks(locale) : []);
    setDetail(null);
    setError("");
    history.replaceState(
      null,
      "",
      `${location.pathname}?mode=${value}${location.hash}`,
    );
    if (isShops)
      go(path.startsWith("/shops/shared") ? "/shops/shared" : "/shops");
    else if (selectedId || isNew) go("/tasks");
  }
  function navigate(next: string) {
    setFilter("all");
    setQuery("");
    go(next);
    setMobileNav(false);
  }
  async function switchProject(nextId: string) {
    if (!nextId || nextId === activeProjectId) return;
    if (demo) {
      setActiveProjectId(nextId);
      setWorkspaceProjects((prev) =>
        prev.map((p) => ({ ...p, active: p.id === nextId })),
      );
      setToast(t(`Switched project to ${nextId}`, `已切换项目：${nextId}`));
      return;
    }
    setProjectBusy(true);
    try {
      const data = await api<{
        active_project_id: string | null;
        projects: WorkspaceProject[];
      }>("/workspace-projects/active", {
        method: "PUT",
        body: JSON.stringify({ project_id: nextId }),
      });
      const list = (data.projects || []).filter((p) => p.valid_state !== false);
      setWorkspaceProjects(list);
      setActiveProjectId(data.active_project_id || nextId);
      setToast(t(`Switched project to ${nextId}`, `已切换项目：${nextId}`));
    } catch (e) {
      setToast((e as Error).message);
    } finally {
      setProjectBusy(false);
    }
  }
  async function createProject(e: React.FormEvent) {
    e.preventDefault();
    const id = newProjectId.trim().toLowerCase();
    if (!id) return;
    const displayName = newProjectName.trim() || id;
    if (demo) {
      const item: WorkspaceProject = {
        id,
        name: displayName,
        shop_name: newProjectShop.trim(),
        active: true,
        valid_state: true,
      };
      setWorkspaceProjects((prev) => [
        ...prev.filter((p) => p.id !== id).map((p) => ({ ...p, active: false })),
        item,
      ]);
      setActiveProjectId(id);
      setNewProjectId("");
      setNewProjectName("");
      setNewProjectShop("");
      setProjectCreateOpen(false);
      setProjectMenuOpen(false);
      setToast(t(`Created demo project ${id}`, `已创建演示项目：${id}`));
      return;
    }
    setProjectBusy(true);
    try {
      const data = await api<{
        active_project_id: string | null;
        projects: WorkspaceProject[];
      }>("/workspace-projects", {
        method: "POST",
        body: JSON.stringify({
          project_id: id,
          name: displayName,
          shop_name: newProjectShop.trim(),
          activate: true,
        }),
      });
      const list = (data.projects || []).filter((p) => p.valid_state !== false);
      setWorkspaceProjects(list);
      setActiveProjectId(data.active_project_id || id);
      setNewProjectId("");
      setNewProjectName("");
      setNewProjectShop("");
      setProjectCreateOpen(false);
      setProjectMenuOpen(false);
      setToast(t(`Created project ${id}`, `已创建并切换至项目：${id}`));
    } catch (e) {
      setToast((e as Error).message);
    } finally {
      setProjectBusy(false);
    }
  }
  useEffect(() => {
    if (demo) setTasks(demoTasks(locale));
  }, [locale, demo]);
  const visible = tasks.filter(
    (item) =>
      (filter === "all" ||
        normalizeTaskStatus(item.raw_status || item.status) === filter) &&
      `${item.task_code || ""} ${item.title || ""} ${item.brief_summary || ""} ${item.product_code || ""} ${item.id}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const activeProject =
    workspaceProjects.find((p) => p.id === activeProjectId) ??
    workspaceProjects[0] ??
    null;
  const projectInitial = (project: WorkspaceProject | null) => {
    const source = (project?.name || project?.id || activeProjectId || "S").trim();
    return source ? source[0].toUpperCase() : "S";
  };
  return (
    <Tooltip.Provider delayDuration={300}>
      <div className="console">
        <div className="mobile-nav-toggle">
          <IconButton
            icon={mobileNav ? X : Menu}
            label={mobileNav ? t("Close navigation", "关闭导航") : t("Open navigation", "打开导航")}
            expanded={mobileNav}
            onClick={() => setMobileNav((v) => !v)}
          />
        </div>
        <aside className={`navigation ${mobileNav ? "navigation-open" : ""}`}>
          <a
            href="#/tasks"
            className="workspace-brand"
            onClick={() => navigate("/tasks")}
          >
            <span className="brand-mark">
              <SwatchBook size={15} strokeWidth={2} />
            </span>
            <strong>crispy</strong>
          </a>
          <div className="project-switcher" ref={projectSwitcherRef}>
            <button
              type="button"
              className={`project-switcher-trigger${projectMenuOpen ? " is-open" : ""}`}
              aria-haspopup="listbox"
              aria-expanded={projectMenuOpen}
              aria-label={t("Switch shop project", "切换店铺项目")}
              disabled={projectBusy}
              onClick={() => {
                setProjectMenuOpen((open) => {
                  if (open) setProjectCreateOpen(false);
                  return !open;
                });
              }}
            >
              <span className="project-avatar" aria-hidden="true">
                {projectInitial(activeProject)}
              </span>
              <span className="project-switcher-meta">
                <strong>
                  {activeProject?.name || activeProjectId || t("No shop", "未选择店铺")}
                </strong>
                {activeProject?.id && activeProject.name !== activeProject.id ? (
                  <small>{activeProject.id}</small>
                ) : null}
              </span>
              <ChevronsUpDown size={14} className="project-switcher-chevron" />
            </button>
            {projectMenuOpen && (
              <div
                className="project-switcher-menu"
                role="dialog"
                aria-label={t("Shop project menu", "店铺项目菜单")}
              >
                {!projectCreateOpen ? (
                  <>
                    <div className="project-switcher-menu-head">
                      <span>{t("Shops & projects", "店铺项目")}</span>
                    </div>
                    <div className="project-switcher-list" role="listbox">
                      {workspaceProjects.map((p) => {
                        const selected = p.id === activeProjectId;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            className={`project-switcher-item${selected ? " is-selected" : ""}`}
                            onClick={() => {
                              setProjectMenuOpen(false);
                              void switchProject(p.id);
                            }}
                          >
                            <span className="project-avatar is-sm" aria-hidden="true">
                              {projectInitial(p)}
                            </span>
                            <span className="project-switcher-item-meta">
                              <strong>{p.name || p.id}</strong>
                              <small>{p.id}</small>
                            </span>
                            {selected ? (
                              <Check size={13} className="project-switcher-check" />
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                    <div className="project-switcher-divider" />
                    <button
                      type="button"
                      className="project-switcher-new"
                      onClick={() => setProjectCreateOpen(true)}
                    >
                      <Plus size={13} />
                      <span>{t("New shop project", "新建店铺项目")}</span>
                    </button>
                  </>
                ) : (
                  <form className="project-create-form" onSubmit={createProject}>
                    <div className="project-switcher-menu-head">
                      <span>{t("New shop project", "新建店铺项目")}</span>
                    </div>
                    <input
                      type="text"
                      required
                      autoFocus
                      pattern="[a-z0-9][a-z0-9-]*"
                      placeholder={t("slug (e.g. acme-shop)", "目录 ID（如 acme-shop）")}
                      aria-label={t("Project slug", "项目目录 ID")}
                      value={newProjectId}
                      onChange={(e) => setNewProjectId(e.target.value)}
                    />
                    <input
                      type="text"
                      placeholder={t("Display name", "店铺名称")}
                      aria-label={t("Project display name", "项目显示名称")}
                      value={newProjectName}
                      onChange={(e) => setNewProjectName(e.target.value)}
                    />
                    <input
                      type="text"
                      placeholder={t("Workspace shop (optional)", "关联店铺名（可选）")}
                      aria-label={t("Workspace shop name", "关联店铺名")}
                      value={newProjectShop}
                      onChange={(e) => setNewProjectShop(e.target.value)}
                    />
                    <div className="project-create-actions">
                      <button
                        type="button"
                        className="project-create-cancel"
                        onClick={() => setProjectCreateOpen(false)}
                      >
                        {t("Back", "返回")}
                      </button>
                      <button
                        type="submit"
                        className="project-create-submit"
                        disabled={projectBusy || !newProjectId.trim()}
                      >
                        {t("Create", "创建")}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </div>
          <div className="nav-context">
            <FolderClosed size={16} />
            {t("Workspace", "工作空间")}
          </div>
          <div className="nav-section">{t("Marketing work", "营销工作")}</div>
          <nav aria-label={t("Main navigation", "主导航")}>
            {(
              [
                ["/tasks", t("Tasks", "任务"), Layers],
                ["/assets", t("Product assets", "产品素材"), Image],
                ["/inspirations", t("Inspiration library", "灵感库"), Sparkles],
              ] as [string, string, LucideIcon][]
            ).map(([target, label, Icon]) => {
              const isItemActive =
                (target === "/tasks" &&
                  !isAssets &&
                  !isInspirations &&
                  !isShops &&
                  !isModels &&
                  !operation) ||
                (target === "/assets" && isAssets) ||
                (target === "/inspirations" && isInspirations);
              return (
                <a
                  href={`#${target}`}
                  className={`nav-link ${isItemActive ? "active" : ""}`}
                  aria-current={isItemActive ? "page" : undefined}
                  key={target}
                  onClick={() => navigate(target)}
                >
                  <Icon size={16} />
                  {label}
                </a>
              );
            })}
            <div className="nav-section separated">
              {t("Insights & operations", "洞察与运营")}
            </div>
            {(
              [
                ["product-research", t("Product research", "产品研究"), Search],
                [
                  "competitor-research",
                  t("Competitor research", "竞品研究"),
                  ListFilter,
                ],
                ["memory", t("Memory", "记忆库"), BookOpen],
                [
                  "calendar",
                  t("Publishing calendar", "发布排期"),
                  CalendarDays,
                ],
                ["data", t("Data", "数据"), Activity],
              ] as [string, string, LucideIcon][]
            ).map(([id, label, Icon]) => (
              <a
                className={`nav-link ${operation === id ? "active" : ""}`}
                aria-current={operation === id ? "page" : undefined}
                onClick={() => navigate(`/${id}`)}
                href={`#/${id}`}
                key={id}
              >
                <Icon size={16} />
                {label}
              </a>
            ))}
          </nav>
          <div className="nav-bottom">
            <a
              className={`nav-link ${isModels ? "active" : ""}`}
              aria-current={isModels ? "page" : undefined}
              href="#/models"
              onClick={() => navigate("/models")}
            >
              <Sliders size={16} />
              {t("Media models", "媒体模型")}
            </a>
            <a
              className={`nav-link ${isShops ? "active" : ""}`}
              aria-current={isShops ? "page" : undefined}
              href="#/shops"
              onClick={() => navigate("/shops")}
            >
              <Settings2 size={16} />
              {t("Shops & credentials", "店铺与凭证")}
            </a>
            <div className="sidebar-settings" ref={settingsRef}>
              <button
                ref={settingsButtonRef}
                type="button"
                className="sidebar-settings-toggle"
                aria-expanded={settingsOpen}
                aria-controls="workspace-settings"
                onClick={() => setSettingsOpen((open) => !open)}
              >
                <span>
                  <SlidersHorizontal size={16} />
                  {t("Settings", "设置")}
                </span>
                <span className="sidebar-settings-value">
                  {demo ? t("Demo", "演示") : t("Live", "本地")}
                </span>
                <motion.span
                  className="sidebar-settings-chevron"
                  animate={{ rotate: settingsOpen ? 90 : 0 }}
                  transition={
                    reduced
                      ? { duration: 0 }
                      : { duration: 0.18, ease: [0.22, 1, 0.36, 1] }
                  }
                >
                  <ChevronRight size={13} />
                </motion.span>
              </button>
              <AnimatePresence initial={false}>
                {settingsOpen && (
                  <motion.div
                    id="workspace-settings"
                    className="sidebar-settings-panel"
                    role="group"
                    aria-label={t("Settings", "设置")}
                    initial={
                      reduced ? false : { opacity: 0, y: 8, scale: 0.98 }
                    }
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={
                      reduced
                        ? { opacity: 0 }
                        : { opacity: 0, y: 6, scale: 0.98 }
                    }
                    transition={{
                      duration: reduced ? 0 : 0.18,
                      ease: [0.22, 1, 0.36, 1],
                    }}
                  >
                    <div className="sidebar-settings-body">
                      <div className="sidebar-setting">
                        <span>{t("Language", "语言")}</span>
                        <LocaleSwitch />
                      </div>
                      <label className="sidebar-setting">
                        <span>{t("Data mode", "数据模式")}</span>
                        <select
                          value={demo ? "demo" : "live"}
                          onChange={(e) => switchMode(e.target.value)}
                        >
                          <option value="demo">
                            {t("Demo data", "演示数据")}
                          </option>
                          <option value="live">
                            {t("Local API", "本地 API")}
                          </option>
                        </select>
                      </label>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </aside>
        {mobileNav && (
          <button
            className="nav-backdrop"
            aria-label={t("Close navigation", "关闭导航")}
            onClick={() => setMobileNav(false)}
          />
        )}
        <main className="console-main">
          <div className={`page ${isNew ? "creation-page" : ""} ${selectedId ? "workspace-page" : ""}`}>
            <motion.div
              key={viewKey}
              className="view-panel"
              initial={reduced ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: reduced ? 0 : 0.22,
                ease: [0.22, 1, 0.36, 1],
              }}
            >
            {!isShops && !isModels && !operation && !selectedId && (
              <Breadcrumb
                items={
                  isNew
                    ? [
                        {
                          label: t("Marketing work", "营销工作"),
                          href: "#/tasks",
                          onClick: () => navigate("/tasks"),
                        },
                        { label: t("Tasks", "任务"), href: "#/tasks" },
                        { label: t("New", "新建") },
                      ]
                    : [
                        {
                          label: t("Marketing work", "营销工作"),
                          href: "#/tasks",
                          onClick: () => navigate("/tasks"),
                        },
                        {
                          label: isAssets
                            ? t("Product assets", "产品素材")
                            : isInspirations
                              ? t("Inspiration library", "灵感库")
                              : t("Tasks", "任务"),
                        },
                      ]
                }
              />
            )}
            {error && !isShops && !isModels && !isInspirations && (
              <div className="alert" role="alert">
                <span>
                  {error} · {t("API at", "后端地址")} 127.0.0.1:8000
                </span>
                <Button
                  variant="outline"
                  onClick={() => setRevision((r) => r + 1)}
                >
                  <RefreshCw size={14} />
                  {t("Retry", "重试")}
                </Button>
              </div>
            )}
            {operation ? (
              <OperationsPage
                key={`${operation}-${demo}`}
                section={operation}
                demo={demo}
              />
            ) : isShops ? (
              <ShopsPage
                key={demo ? "demo" : "live"}
                path={path}
                demo={demo}
                notify={setToast}
              />
            ) : isModels ? (
              <MediaModelsPage
                key={demo ? "demo" : "live"}
                demo={demo}
                notify={setToast}
              />
            ) : isInspirations ? (
              <InspirationsPage
                key={demo ? "demo" : "live"}
                demo={demo}
                notify={setToast}
              />
            ) : isNew ? (
              <NewTaskModal
                demo={demo}
                activeProjectId={activeProjectId}
                activeProjectName={
                  workspaceProjects.find((p) => p.id === activeProjectId)?.name
                }
                existingCount={tasks.length}
                onCreated={(created) => {
                  setTasks((rows) => [created, ...rows]);
                  setDetail(created);
                  setFilter("all");
                  setQuery("");
                  setToast(
                    demo
                      ? t(`Demo task ${created.task_code} created`, `已创建演示任务 ${created.task_code}`)
                      : t(`Task ${created.task_code} ready`, `已创建任务 ${created.task_code}`),
                  );
                  go(`/tasks/${created.task_code || created.id}`);
                }}
              />
            ) : selectedId ? (
              current ? (
                <TaskWorkspace
                  task={current}
                  demo={demo}
                  refreshKey={revision}
                  notify={setToast}
                  onTaskUpdated={(updated) => {
                    setDetail(updated);
                    setTasks((rows) =>
                      rows.map((row) => (row.id === updated.id ? updated : row)),
                    );
                  }}
                  onRefresh={() =>
                    demo
                      ? setToast(t("Demo data is active", "当前为演示数据"))
                      : setRevision((r) => r + 1)
                  }
                  onOpenPreview={(run, media, trigger, options) =>
                    setPreview({ run, media, trigger, options })
                  }
                />
              ) : (
                <div className="empty-state">
                  {detailLoading ? (
                    <LoaderCircle className="spin" size={24} />
                  ) : (
                    <FolderClosed size={24} />
                  )}
                  <p>
                    {detailLoading
                      ? t("Loading", "正在加载")
                      : t("Task not found", "找不到该任务")}
                  </p>
                  <Button variant="outline" onClick={() => go("/tasks")}>
                    {t("Back to list", "返回列表")}
                  </Button>
                </div>
              )
            ) : (
              <>
                <div className="resource-header">
                  <p className="page-title" tabIndex={-1}>
                    {isAssets ? t("Product assets", "产品素材") : t("Tasks", "任务")}
                  </p>
                  <div className="resource-header-actions">
                    {isAssets ? (
                      <div className="assets-mode-switch" role="group" aria-label={t("Assets view", "素材视图")}>
                        <AnimatedSelection active={assetsSubTab}>
                          <button
                            type="button"
                            data-selection-id="kb"
                            aria-pressed={assetsSubTab === "kb"}
                            className={assetsSubTab === "kb" ? "active" : ""}
                            onClick={() => setAssetsSubTab("kb")}
                          >
                            {t("Asset Cards KB", "资产维度库")}
                          </button>
                          <button
                            type="button"
                            data-selection-id="media"
                            aria-pressed={assetsSubTab === "media"}
                            className={assetsSubTab === "media" ? "active" : ""}
                            onClick={() => setAssetsSubTab("media")}
                          >
                            {t("Task Media", "任务素材")}
                          </button>
                        </AnimatedSelection>
                      </div>
                    ) : null}
                    <Button onClick={() => go("/new")}>
                      <Plus size={15} />
                      {t("New task", "新建任务")}
                    </Button>
                  </div>
                </div>
                {isAssets && assetsSubTab === "kb" ? (
                  <ReusableAssetsPage
                    activeProjectId={activeProjectId}
                    demo={demo}
                    notify={setToast}
                  />
                ) : (
                <>
                <div
                  className="resource-tabs"
                  role="group"
                  aria-label={t("Task status", "任务状态")}
                >
                  <AnimatedSelection active={filter}>
                    {filters.map(([id, label]) => (
                      <button
                        key={id}
                        data-selection-id={id}
                        aria-pressed={filter === id}
                        className={filter === id ? "active" : ""}
                        onClick={() => setFilter(id)}
                      >
                        {label}
                        <span>
                          {
                            tasks.filter(
                              (item) =>
                                id === "all" ||
                                normalizeTaskStatus(item.raw_status || item.status) === id,
                            ).length
                          }
                        </span>
                      </button>
                    ))}
                  </AnimatedSelection>
                </div>
                <TabPanel active={filter}>
                  <section
                    className={isAssets ? "material-index" : "surface task-index"}
                    aria-label={
                      isAssets ? t("Product asset list", "产品素材列表") : t("Task list", "任务列表")
                    }
                    aria-busy={loading}
                  >
                  <div className="index-toolbar">
                    <label className="search">
                      <Search size={16} />
                      <input
                        id="task-search"
                        aria-label={t("Search tasks", "搜索任务")}
                        placeholder={t(
                          "Search by TSK code, title, or brief",
                          "搜索任务编号（如 TSK-001）、标题或需求",
                        )}
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                      />
                      <kbd>⌘ K</kbd>
                    </label>
                    <div className="toolbar-right">
                      <IconButton
                        icon={RefreshCw}
                        label={t("Refresh list", "刷新列表")}
                        disabled={loading}
                        onClick={() =>
                          demo
                            ? setToast(t("Demo data is active", "当前为演示数据"))
                            : setRevision((r) => r + 1)
                        }
                      />
                    </div>
                  </div>
                  {isAssets ? (
                    <div className="asset-grid">
                      {visible.map((item) => {
                        const compat = taskToRunCompat(item);
                        const previews = mediaFor(compat);
                        const cover =
                          previews.find((m) => m.kind === "image") ?? previews[0];
                        const count = item.media_count ?? previews.length;
                        const code = item.task_code || item.id;
                        return (
                          <PolishedAsset href={`#/tasks/${code}`} key={item.id}>
                            {cover ? (
                              cover.kind === "video" ? (
                                <video
                                  src={mediaUrl(cover.uri, demo)}
                                  muted
                                  preload="metadata"
                                />
                              ) : (
                                <img
                                  src={mediaUrl(cover.uri, demo)}
                                  alt={item.title || code}
                                  loading="lazy"
                                />
                              )
                            ) : (
                              <div className="asset-placeholder">
                                <Image size={24} />
                                <span>{t("No media yet", "暂无素材")}</span>
                              </div>
                            )}
                            <div>
                              <strong>{item.title || code}</strong>
                              <ArrowUpRight size={14} />
                            </div>
                            <small>
                              {code} ·{" "}
                              {count > 0
                                ? t(`${count} assets`, `${count} 个素材`)
                                : t("No media yet", "暂无素材")}
                            </small>
                          </PolishedAsset>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>{t("Code", "编号")}</th>
                            <th>{t("Task & Brief", "任务与需求")}</th>
                            <th className="task-media-column">{t("Visuals", "画布 / 媒体")}</th>
                            <th className="stage-column">{t("Status", "状态")}</th>
                            <th className="date-column">
                              {t("Updated", "更新")} <ArrowDown size={12} />
                            </th>
                            <th>
                              <span className="sr-only">{t("Open task", "打开任务")}</span>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {visible.map((item) => {
                            const code = item.task_code || item.id;
                            const compat = taskToRunCompat(item);
                            const normalized = normalizeTaskStatus(item.raw_status || item.status);
                            const tone = harnessStatusTone(normalized);
                            return (
                              <tr
                                key={item.id}
                                onClick={(event) => {
                                  const target = event.target as HTMLElement;
                                  if (target.closest("a, button")) return;
                                  if (window.getSelection()?.toString()) return;
                                  go(`/tasks/${code}`);
                                }}
                              >
                                <td className="task-code-cell">
                                  <button
                                    type="button"
                                    className="task-code-copy"
                                    title={t(`Copy ${code}`, `复制 ${code}`)}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void navigator.clipboard.writeText(code).then(
                                        () => setToast(t(`Copied ${code}`, `已复制 ${code}`)),
                                        () => setToast(t("Copy failed", "复制失败")),
                                      );
                                    }}
                                  >
                                    <span>{code}</span>
                                    <Copy size={11} />
                                  </button>
                                </td>
                                <td>
                                  <a
                                    className="task-link"
                                    href={`#/tasks/${code}`}
                                  >
                                    <strong>{item.title || code}</strong>
                                    <small>
                                      {item.brief_summary
                                        ? item.brief_summary
                                        : item.brief_card_count > 0
                                          ? t(
                                              `${item.brief_card_count} brief cards on canvas`,
                                              `画布含 ${item.brief_card_count} 张需求卡`,
                                            )
                                          : t("Open canvas to write brief", "打开画布补充需求")}
                                    </small>
                                  </a>
                                </td>
                                <td className="task-media-column">
                                  <RunMediaStrip
                                    run={compat}
                                    demo={demo}
                                    open={(run, media, trigger) =>
                                      setPreview({ run, media, trigger })
                                    }
                                  />
                                </td>
                                <td className="stage-column">
                                  <span className={`harness-status-pill tone-${tone}`}>
                                    {harnessStatusLabel(normalized, locale)}
                                  </span>
                                </td>
                                <td className="date-column">
                                  <time dateTime={item.updated_at}>
                                    {formatDateTime(locale, item.updated_at)}
                                  </time>
                                </td>
                                <td>
                                  <IconButton
                                    icon={ArrowRight}
                                    label={t(
                                      `Open ${item.title || code}`,
                                      `打开 ${item.title || code}`,
                                    )}
                                    onClick={() => go(`/tasks/${code}`)}
                                  />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {!visible.length && (
                    <div className="empty-state">
                      {loading ? (
                        <LoaderCircle className="spin" size={24} />
                      ) : (
                        <Search size={24} />
                      )}
                      <p>
                        {loading
                          ? t("Loading", "正在加载")
                          : error
                            ? t("Connection failed", "连接失败")
                            : query || filter !== "all"
                              ? t("No matching tasks", "没有匹配的任务")
                              : t("No tasks yet", "暂无任务")}
                      </p>
                      {!loading && !error && (
                        <Button
                          variant="outline"
                          onClick={() => {
                            if (query || filter !== "all") {
                              setQuery("");
                              setFilter("all");
                            } else {
                              go("/new");
                            }
                          }}
                        >
                          {query || filter !== "all"
                            ? t("Clear filters", "清除筛选")
                            : t("Create first task", "创建第一个任务")}
                        </Button>
                      )}
                    </div>
                  )}
                  <div className="index-footer">
                    <span>
                      {t(
                        `${visible.length} tasks`,
                        `${visible.length} 个任务`,
                      )}
                    </span>
                  </div>
                  </section>
                </TabPanel>
                </>
                )}
              </>
            )}
            </motion.div>
          </div>
        </main>
        {preview && (
          <RunMediaGallery
            key={preview.run.id}
            run={preview.run}
            initial={preview.media}
            trigger={preview.trigger}
            demo={demo}
            complete={preview.options?.complete}
            onSelect={preview.options?.onSelect}
            notify={setToast}
            onChanged={() => setRevision((r) => r + 1)}
            saveTemplate={(run, media) => {
              setStudio({ kind: "asset", runId: run.id, uri: media.uri });
              setPreview(null);
            }}
            editVideo={(run, media) => { setVideo({ runId: run.id, uri: media.uri }); setPreview(null); }}
            close={() => setPreview(null)}
          />
        )}
        {studio && (
          <BrandCreativeStudio
            target={studio}
            close={() => setStudio(null)}
            notify={setToast}
          />
        )}
        {video && <Suspense fallback={<div className="toast" role="status"><LoaderCircle size={16} className="spin" />{t("Opening video editor…", "正在打开视频编辑器…")}</div>}><VideoStudio target={video} close={() => { setVideo(null); setRevision(r => r + 1); }} notify={setToast} /></Suspense>}
        {toast && (
          <div className="toast" role="status">
            <Check size={15} />
            {toast}
            <IconButton
              icon={X}
              label={t("Dismiss notification", "关闭提示")}
              onClick={() => setToast("")}
            />
          </div>
        )}
      </div>
    </Tooltip.Provider>
  );
}
