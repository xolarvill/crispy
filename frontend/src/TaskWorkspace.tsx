import { useEffect, useState } from "react";
import {
  ArrowLeft,
  Check,
  Copy,
  Image as ImageIcon,
  LoaderCircle,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import { Button } from "./components/ui/button";
import { IconButton } from "./components/console-controls";
import { PendingRedrawPanel, TaskAssetWidget, type MediaPreviewOptions } from "./components/run-media";
import { InstructionBoard } from "./InstructionBoard";
import type { Run, RunMedia } from "./data";
import { useI18n } from "./i18n";
import { go } from "./navigation";
import {
  buildAgentHandoffPrompt,
  HARNESS_STATUS_ORDER,
  harnessStatusLabel,
  harnessStatusTone,
  normalizeTaskStatus,
  taskToRunCompat,
  updateTask,
  type HarnessTaskStatus,
  type TaskSummary,
} from "./tasks";

export function TaskWorkspace({
  task,
  demo,
  refreshKey,
  notify,
  onTaskUpdated,
  onRefresh,
  onOpenPreview,
}: {
  task: TaskSummary;
  demo: boolean;
  refreshKey: number;
  notify: (message: string) => void;
  onTaskUpdated: (updated: TaskSummary) => void;
  onRefresh: () => void;
  onOpenPreview: (
    run: Run,
    media: RunMedia,
    trigger: HTMLElement,
    options?: MediaPreviewOptions,
  ) => void;
}) {
  const { locale, t } = useI18n();
  const [titleDraft, setTitleDraft] = useState(task.title || task.task_code);
  const [savingMeta, setSavingMeta] = useState(false);
  const [outputsOpen, setOutputsOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<"" | "code" | "prompt">("");

  useEffect(() => {
    setTitleDraft(task.title || task.task_code);
  }, [task.id, task.title, task.task_code]);

  useEffect(() => {
    if (!copiedKey) return;
    const timer = window.setTimeout(() => setCopiedKey(""), 2000);
    return () => window.clearTimeout(timer);
  }, [copiedKey]);

  const code = task.task_code || task.id;
  const currentStatus = normalizeTaskStatus(task.raw_status || task.status);
  const statusTone = harnessStatusTone(currentStatus);
  const runCompat = taskToRunCompat(task);

  async function saveTitle() {
    const cleaned = titleDraft.trim();
    if (!cleaned || cleaned === (task.title || "").trim()) {
      setTitleDraft(task.title || task.task_code);
      return;
    }
    if (demo) {
      onTaskUpdated({
        ...task,
        title: cleaned,
        name: cleaned,
        agent_prompt: buildAgentHandoffPrompt(code, cleaned),
        updated_at: new Date().toISOString(),
      });
      notify(t("Demo task title updated", "演示任务标题已更新"));
      return;
    }
    setSavingMeta(true);
    try {
      const updated = await updateTask(code, { title: cleaned });
      onTaskUpdated(updated);
      notify(t("Title saved", "标题已保存"));
    } catch (err) {
      notify((err as Error).message);
      setTitleDraft(task.title || task.task_code);
    } finally {
      setSavingMeta(false);
    }
  }

  async function changeStatus(nextStatus: HarnessTaskStatus) {
    if (nextStatus === currentStatus) return;
    if (demo) {
      onTaskUpdated({
        ...task,
        status: nextStatus,
        raw_status: nextStatus,
        updated_at: new Date().toISOString(),
      });
      notify(
        t(
          `Status: ${harnessStatusLabel(nextStatus, locale)}`,
          `状态已切换为：${harnessStatusLabel(nextStatus, locale)}`,
        ),
      );
      return;
    }
    setSavingMeta(true);
    try {
      const updated = await updateTask(code, { status: nextStatus });
      onTaskUpdated(updated);
      notify(
        t(
          `Status: ${harnessStatusLabel(nextStatus, locale)}`,
          `状态已切换为：${harnessStatusLabel(nextStatus, locale)}`,
        ),
      );
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setSavingMeta(false);
    }
  }

  function copyCode() {
    void navigator.clipboard.writeText(code).then(
      () => {
        setCopiedKey("code");
        notify(t(`Copied ${code}`, `已复制任务编号 ${code}`));
      },
      () => notify(t("Copy failed", "复制失败")),
    );
  }

  function copyAgentPrompt() {
    const prompt = task.agent_prompt || buildAgentHandoffPrompt(code, task.title || code);
    void navigator.clipboard.writeText(prompt).then(
      () => {
        setCopiedKey("prompt");
        notify(t(`Copied agent handoff prompt for ${code}`, `已复制 ${code} 的 Agent 交接指令`));
      },
      () => notify(t("Copy failed", "复制失败")),
    );
  }

  return (
    <div className="task-workspace">
      <header className="task-workspace-bar">
        <div className="task-workspace-left">
          <IconButton
            icon={ArrowLeft}
            label={t("Back to tasks", "返回任务列表")}
            onClick={() => go("/tasks")}
          />
          <span className="task-code-pill" title={t("Short Task Code", "任务短编号")}>
            {code}
          </span>
          <input
            type="text"
            className="task-title-input"
            aria-label={t("Task title", "任务标题")}
            value={titleDraft}
            maxLength={200}
            disabled={savingMeta}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={() => void saveTitle()}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.currentTarget.blur();
              }
              if (e.key === "Escape") {
                setTitleDraft(task.title || task.task_code);
                e.currentTarget.blur();
              }
            }}
          />
        </div>

        <div className="task-workspace-actions">
          <label className={`task-status-select tone-${statusTone}`}>
            <span className="task-status-dot" aria-hidden="true" />
            <select
              aria-label={t("Task status", "任务状态")}
              value={currentStatus}
              disabled={savingMeta}
              onChange={(e) => void changeStatus(e.target.value as HarnessTaskStatus)}
            >
              {HARNESS_STATUS_ORDER.map((status) => (
                <option key={status} value={status}>
                  {harnessStatusLabel(status, locale)}
                </option>
              ))}
            </select>
            {savingMeta && <LoaderCircle size={12} className="spin" />}
          </label>

          <Button
            type="button"
            variant="outline"
            onClick={copyCode}
            title={t("Copy short task code", "复制任务短编号")}
          >
            {copiedKey === "code" ? <Check size={14} /> : <Copy size={14} />}
            {copiedKey === "code" ? t("Copied", "已复制") : t("Copy Code", "复制编号")}
          </Button>

          <Button
            type="button"
            onClick={copyAgentPrompt}
            title={t("Copy ready-to-paste prompt with task code", "复制发给 Agent 的交接提示词")}
          >
            {copiedKey === "prompt" ? <Check size={14} /> : <Sparkles size={14} />}
            {copiedKey === "prompt"
              ? t("Prompt copied", "已复制指令")
              : t("Copy Agent Prompt", "复制 Agent 指令")}
          </Button>

          <Button
            type="button"
            variant={outputsOpen ? "default" : "outline"}
            onClick={() => setOutputsOpen((open) => !open)}
          >
            <ImageIcon size={14} />
            {t("Outputs", "成品")}
            {task.media_count > 0 && <span className="task-outputs-count">{task.media_count}</span>}
          </Button>

          <IconButton
            icon={RefreshCw}
            label={t("Refresh task", "刷新任务")}
            onClick={onRefresh}
          />
        </div>
      </header>

      <div className="task-workspace-main">
        <InstructionBoard
          key={`${task.id}-${demo ? "demo" : "live"}`}
          embedded
          demo={demo}
          demoScene={task.demo_scene}
          target={{ runId: task.id, title: task.title || code }}
          notify={notify}
          onBoardSaved={(saved) => {
            if (demo) {
              onTaskUpdated({
                ...task,
                demo_scene: saved.scene,
                updated_at: new Date().toISOString(),
              });
            } else {
              onRefresh();
            }
          }}
          onMediaChanged={onRefresh}
        />

        {outputsOpen && (
          <aside className="task-outputs-drawer" aria-label={t("Outputs", "成品")}>
            <div className="task-outputs-drawer-head">
              <strong>{t("Outputs", "成品")}</strong>
              <IconButton
                icon={X}
                label={t("Close outputs drawer", "关闭成品面板")}
                onClick={() => setOutputsOpen(false)}
              />
            </div>
            <div className="task-outputs-drawer-body">
              <TaskAssetWidget
                key={`assets-${task.id}-${refreshKey}`}
                run={runCompat}
                demo={demo}
                refreshKey={refreshKey}
                open={onOpenPreview}
                notify={notify}
                onUpdated={onRefresh}
              />
              <PendingRedrawPanel
                runId={task.id}
                demo={demo}
                refreshKey={refreshKey}
                notify={notify}
                onUpdated={onRefresh}
              />
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
