import { InspirationLibrary } from "./components/InspirationLibrary";
import { useI18n } from "./i18n";

export default function InspirationsPage({
  demo,
  notify,
}: {
  demo: boolean;
  notify: (message: string) => void;
}) {
  const { t } = useI18n();

  return (
    <div className="inspirations-page">
      <div className="resource-header">
        <div className="resource-name">
          <p className="page-title" tabIndex={-1}>
            {t("Inspiration library", "灵感库")}
          </p>
        </div>
        <span className="muted">
          {demo
            ? t("Demo · starter collection (editable in session)", "演示 · 内置参考集（当前会话可编辑）")
            : t("Editable media & prompt library", "可编辑媒体与提示词灵感库")}
        </span>
      </div>

      <InspirationLibrary mode="manage" demo={demo} notify={notify} />
    </div>
  );
}
