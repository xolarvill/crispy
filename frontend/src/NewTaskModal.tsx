import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, Check, FolderClosed, LayoutTemplate, LoaderCircle, Plus } from "lucide-react";
import { Button } from "./components/ui/button";
import { IconButton } from "./components/console-controls";
import { useI18n } from "./i18n";
import { go } from "./navigation";
import {
  buildAgentHandoffPrompt,
  buildDemoSceneFromTemplate,
  createTask,
  DEFAULT_TASK_TEMPLATES,
  fetchTaskTemplates,
  type TaskSummary,
  type TaskTemplate,
} from "./tasks";

export function NewTaskModal({
  demo,
  activeProjectId,
  activeProjectName,
  existingCount,
  onCreated,
}: {
  demo: boolean;
  activeProjectId: string;
  activeProjectName?: string;
  existingCount: number;
  onCreated: (task: TaskSummary) => void;
}) {
  const { locale, t } = useI18n();
  const [title, setTitle] = useState("");
  const [goal, setGoal] = useState("");
  const [templateKey, setTemplateKey] = useState("social_post");
  const [templates, setTemplates] = useState<TaskTemplate[]>(DEFAULT_TASK_TEMPLATES);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (demo) {
      setTemplates(DEFAULT_TASK_TEMPLATES);
      return;
    }
    let cancelled = false;
    fetchTaskTemplates()
      .then((rows) => {
        if (!cancelled && rows.length) setTemplates(rows);
      })
      .catch(() => {
        if (!cancelled) setTemplates(DEFAULT_TASK_TEMPLATES);
      });
    return () => {
      cancelled = true;
    };
  }, [demo]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleaned = title.trim();
    if (!cleaned) {
      setError(t("Give this task a short title or idea.", "请先写一句任务标题或想法。"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (demo) {
        const nextNum = existingCount + 1;
        const code = `TSK-${String(nextNum).padStart(3, "0")}`;
        const demoTask: TaskSummary = {
          id: code,
          task_code: code,
          title: cleaned,
          name: cleaned,
          status: "draft",
          raw_status: "draft",
          task_mode: "harness",
          workspace_project_id: activeProjectId || "example",
          template_key: templateKey,
          project_id: activeProjectId || "example",
          product_code: code,
          pipeline_mode: "copy_image_only",
          brief_summary: goal.trim() || cleaned,
          brief_card_count:
            templates.find((tpl) => tpl.key === templateKey)?.cards.length ?? 1,
          media_count: 0,
          media_previews: [],
          agent_prompt: buildAgentHandoffPrompt(code, cleaned),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          demo_scene: buildDemoSceneFromTemplate(templateKey, goal.trim() || cleaned),
        };
        onCreated(demoTask);
        return;
      }

      const created = await createTask({
        title: cleaned,
        template_key: templateKey,
        workspace_project_id: activeProjectId || null,
        goal: goal.trim(),
        status: "draft",
      });
      onCreated(created);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="resource-header">
        <div className="resource-name">
          <IconButton
            icon={ArrowLeft}
            label={t("Back to tasks", "返回任务列表")}
            onClick={() => go("/tasks")}
          />
          <p className="page-title">{t("New creative task", "新建创作任务")}</p>
        </div>
        <span className="task-project-pill">
          <FolderClosed size={13} />
          {activeProjectName || activeProjectId || "default"}
        </span>
      </div>

      <form className="surface new-task-card" onSubmit={submit}>
        <div className="new-task-intro">
          <h2>{t("Start with an idea — refine visually on the board", "从一个想法开始，在画布上把需求写清楚、摆出来")}</h2>
          <p className="muted">
            {t(
              "No API setup or pipeline forms required. You'll get a short TSK-xxx code to share with your agent when you're ready.",
              "无需配置 API 预检或繁琐流程参数。创建后会立刻生成短编号（如 TSK-042），整理完需求后发给你的 Agent 即可开工。",
            )}
          </p>
        </div>

        <label className="new-task-field">
          <span>{t("Task title / idea", "任务标题 / 创意想法")}</span>
          <input
            autoFocus
            required
            maxLength={200}
            value={title}
            placeholder={t(
              "e.g. Summer linen dress IG launch carousel",
              "例如：夏日亚麻连衣裙 Instagram 上新轮播图",
            )}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>

        <label className="new-task-field">
          <span>{t("Optional quick direction", "一句话补充方向（可选，也可进画布再填）")}</span>
          <textarea
            rows={2}
            maxLength={2000}
            value={goal}
            placeholder={t(
              "Warm daylight editorial mood, keep garment stitching crisp…",
              "自然暖调日光氛围，保持服装车线与材质质感清晰…",
            )}
            onChange={(e) => setGoal(e.target.value)}
          />
        </label>

        <div className="new-task-field">
          <span>{t("Starter brief cards on canvas", "画布预置需求卡片模板")}</span>
          <div className="template-card-grid" role="radiogroup" aria-label={t("Starter template", "起始模板")}>
            {templates.map((tpl) => {
              const selected = templateKey === tpl.key;
              return (
                <button
                  key={tpl.key}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`template-card${selected ? " is-selected" : ""}`}
                  onClick={() => setTemplateKey(tpl.key)}
                >
                  <div className="template-card-head">
                    <strong>{locale === "zh" ? tpl.name_zh : tpl.name_en}</strong>
                    {selected ? <Check size={14} /> : <LayoutTemplate size={14} />}
                  </div>
                  <p>{locale === "zh" ? tpl.description_zh : tpl.description_en}</p>
                  <small>
                    {t(
                      `${tpl.cards.length} brief card${tpl.cards.length === 1 ? "" : "s"}`,
                      `${tpl.cards.length} 张需求卡`,
                    )}
                  </small>
                </button>
              );
            })}
          </div>
        </div>

        {error && (
          <div className="alert" role="alert">
            {error}
          </div>
        )}

        <div className="new-task-actions">
          <Button type="button" variant="outline" disabled={busy} onClick={() => go("/tasks")}>
            {t("Cancel", "取消")}
          </Button>
          <Button type="submit" disabled={busy || !title.trim()}>
            {busy ? <LoaderCircle size={15} className="spin" /> : <Plus size={15} />}
            {t("Open canvas & get Task ID", "进入画布并生成任务编号")}
          </Button>
        </div>
      </form>
    </>
  );
}
