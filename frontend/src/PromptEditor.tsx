import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { LayoutTemplate, RefreshCw, Sparkles, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { api, type BrandCreativeSummary } from "./data";
import { Field, IconButton } from "./components/console-controls";
import { InspirationLibrary } from "./components/InspirationLibrary";
import { Button } from "./components/ui/button";
import { useI18n } from "./i18n";

export function PromptEditor({
  demo,
  prompt,
  onChange,
  onPickPrompt,
  workspace,
  onUseTemplate,
}: {
  demo: boolean;
  prompt: string;
  onChange: (value: string) => void;
  onPickPrompt?: (value: string) => void;
  workspace?: string;
  onUseTemplate?: (templateId: string, workspace: string) => void;
}) {
  const { t } = useI18n();
  const reduced = useReducedMotion() ?? false;
  const [idea, setIdea] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [hasResult, setHasResult] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [creatives, setCreatives] = useState<BrandCreativeSummary[]>([]);
  const [creativeId, setCreativeId] = useState("");
  const [creativeError, setCreativeError] = useState("");
  const [creativeRefresh, setCreativeRefresh] = useState(0);
  const selectedCreative = creatives.find((item) => item.id === creativeId);

  useEffect(() => {
    if (demo || !workspace) {
      setCreatives([]);
      setCreativeId("");
      setCreativeError("");
      return;
    }
    const controller = new AbortController();
    setCreativeError("");
    api<BrandCreativeSummary[]>(
      `/brand-creatives?workspace=${encodeURIComponent(workspace)}`,
      { signal: controller.signal },
    )
      .then((items) => {
        setCreatives(items);
        setCreativeId((current) =>
          items.some((item) => item.id === current) ? current : items[0]?.id || "",
        );
      })
      .catch((e) => {
        if (e.name !== "AbortError") setCreativeError(e.message);
      });
    return () => controller.abort();
  }, [demo, workspace, creativeRefresh]);

  useEffect(() => {
    const refresh = () => setCreativeRefresh((value) => value + 1);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);

  async function expand() {
    setBusy(true);
    setStatus("");
    try {
      const result = await api<{ prompt: string }>("/image-prompts/expand", {
        method: "POST",
        body: JSON.stringify({ idea: idea.trim() }),
      });
      onChange(result.prompt);
      setHasResult(true);
    } catch (error) {
      setStatus((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt);
      setStatus(t("Prompt copied", "已复制提示词"));
    } catch {
      setStatus(t("Select the full prompt and copy it manually", "请选中完整提示词，手动复制"));
    }
  }

  return (
    <details className="surface prompt-editor">
      <summary>{t("Image prompt expansion & inspiration library", "画面提示词扩写与灵感库")}</summary>
      <div className="form-group">
        <div className="inspiration-picker-trigger">
          <div className="inspiration-picker-trigger-copy">
            <strong>{t("Inspiration library", "视觉灵感库")}</strong>
            <small>
              {t(
                "Browse image & video references by category and pick a prompt directly.",
                "按分类浏览图片与视频参考卡片，挑选或复制提示词到当前任务。",
              )}
            </small>
          </div>
          <Button type="button" variant="outline" onClick={() => setPickerOpen(true)}>
            <Sparkles size={14} />
            {t("Pick from inspiration library", "打开灵感库挑选提示词")}
          </Button>
        </div>

        <details className="prompt-library brand-library">
          <summary>{t("Brand templates · reuse a finished layout", "品牌模板库 · 从成品复用版式")}</summary>
          <div className="prompt-library-body">
            {demo ? (
              <p className="muted">{t("Demo mode does not read local brand templates.", "演示模式不读取本地品牌模板。")}</p>
            ) : !workspace ? (
              <p className="muted">{t("Enter the shop name in step one to read this shop's brand templates.", "先在第一步填写店铺名称，才能读取这家店的品牌模板。")}</p>
            ) : creativeError ? (
              <div className="preset-error" role="alert">
                {t("Could not load templates", "模板读取失败")}
                <Button variant="outline" onClick={() => setCreativeRefresh((value) => value + 1)}>
                  <RefreshCw size={14} />
                  {t("Retry", "重试")}
                </Button>
              </div>
            ) : creatives.length ? (
              <>
                <Field label={t("Choose a brand template", "选择品牌模板")}>
                  <select value={creativeId} onChange={(e) => setCreativeId(e.target.value)}>
                    {creatives.map((creative) => (
                      <option key={creative.id} value={creative.id}>
                        {creative.name} · {creative.ratio}
                      </option>
                    ))}
                  </select>
                </Field>
                {selectedCreative && (
                  <div className="brand-library-preview">
                    {selectedCreative.thumbnail ? (
                      <img src={selectedCreative.thumbnail} alt={t(`${selectedCreative.name} preview`, `${selectedCreative.name} 预览`)} />
                    ) : (
                      <span className="brand-library-empty">
                        <LayoutTemplate size={22} />
                      </span>
                    )}
                    <div>
                      <p>{selectedCreative.reason || t("No reason recorded yet", "还没有记录选用理由")}</p>
                      <small>
                        {t("Source task", "母版任务")} {selectedCreative.run_id.slice(0, 8)}
                        {selectedCreative.parent_id ? t(" · derived version", " · 派生版本") : ""}
                      </small>
                    </div>
                  </div>
                )}
                <div className="brand-library-actions">
                  <Button
                    disabled={!selectedCreative || !onUseTemplate}
                    onClick={() => {
                      if (selectedCreative && onUseTemplate)
                        onUseTemplate(selectedCreative.id, workspace);
                    }}
                  >
                    <LayoutTemplate size={14} />
                    {t("Use this template for a new product", "用此模板做新品")}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setCreativeRefresh((value) => value + 1);
                      setStatus(t("Brand templates refreshed", "已刷新品牌模板"));
                    }}
                  >
                    <RefreshCw size={14} />
                    {t("Refresh", "刷新")}
                  </Button>
                </div>
              </>
            ) : (
              <p className="muted">
                {t(
                  "This shop has no brand templates yet. Open a task's asset preview, pick an image you like, and choose “Save as brand template”.",
                  "这家店还没有品牌模板。打开任务素材预览，选一张满意的图片，点“存为品牌模板”。",
                )}
              </p>
            )}
          </div>
        </details>

        <Field label={t("Image idea", "画面想法")}>
          <textarea
            rows={2}
            maxLength={4000}
            value={idea}
            disabled={busy}
            placeholder={t("e.g. a noodle shop still lit on a rainy street in Chengdu, woodcut style", "例如：雨后的成都街头，一家还亮着灯的面馆，版画风格")}
            onChange={(e) => {
              setIdea(e.target.value);
              setStatus("");
            }}
          />
        </Field>
        <Button variant="outline" disabled={demo || busy || !idea.trim()} onClick={expand}>
          {busy ? t("Expanding…", "正在扩写…") : t("Expand prompt", "扩写提示词")}
        </Button>
        {demo && <small>{t("Switch to the local API to expand prompts with a text model.", "切换到本地 API 模式后可调用文本模型扩写。")}</small>}
        {hasResult && (
          <Field label={t("Full prompt", "完整提示词")}>
            <textarea
              rows={6}
              value={prompt}
              disabled={busy}
              onChange={(e) => {
                onChange(e.target.value);
                setStatus("");
              }}
            />
          </Field>
        )}
        {prompt && (
          <Button variant="outline" onClick={copy}>
            {t("Copy prompt", "复制提示词")}
          </Button>
        )}
        {status && <span role="status">{status}</span>}
      </div>

      <Dialog.Root open={pickerOpen} onOpenChange={setPickerOpen}>
        <AnimatePresence>
          {pickerOpen && (
            <Dialog.Portal forceMount>
              <Dialog.Overlay asChild>
                <motion.div
                  className="inspiration-dialog-overlay"
                  initial={reduced ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={reduced ? { opacity: 0 } : { opacity: 0 }}
                  transition={{ duration: reduced ? 0 : 0.18 }}
                />
              </Dialog.Overlay>
              <Dialog.Content asChild>
                <motion.div
                  className="inspiration-picker-drawer"
                  initial={reduced ? false : { x: 40, opacity: 0 }}
                  animate={{ x: 0, opacity: 1 }}
                  exit={reduced ? { opacity: 0 } : { x: 40, opacity: 0 }}
                  transition={{ duration: reduced ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }}
                >
                  <div className="inspiration-drawer-header">
                    <div>
                      <Dialog.Title className="inspiration-drawer-title">
                        {t("Inspiration library · pick a prompt", "灵感库 · 挑选提示词")}
                      </Dialog.Title>
                      <Dialog.Description className="inspiration-drawer-desc">
                        {t(
                          "Select “Use prompt” to load it into this task, or copy any prompt directly.",
                          "点击「选用提示词」将文本填入当前任务，或直接复制使用。",
                        )}
                      </Dialog.Description>
                    </div>
                    <Dialog.Close asChild>
                      <IconButton icon={X} label={t("Close library", "关闭灵感库")} />
                    </Dialog.Close>
                  </div>

                  <div className="inspiration-drawer-body">
                    <InspirationLibrary
                      mode="picker"
                      demo={demo}
                      onPickPrompt={(item) => {
                        onChange(item.prompt);
                        onPickPrompt?.(item.prompt);
                        setHasResult(true);
                        setPickerOpen(false);
                        setStatus(
                          t(
                            `Loaded prompt from “${item.title}”`,
                            `已从灵感库载入「${item.title}」的提示词`,
                          ),
                        );
                      }}
                    />
                  </div>
                </motion.div>
              </Dialog.Content>
            </Dialog.Portal>
          )}
        </AnimatePresence>
      </Dialog.Root>
    </details>
  );
}
