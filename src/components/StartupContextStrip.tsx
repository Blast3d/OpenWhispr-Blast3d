import { useTranslation } from "react-i18next";
import type { StartupContext } from "../types/electron";

export default function StartupContextStrip({ context }: { context: StartupContext }) {
  const { t } = useTranslation();

  return (
    <dl className="ow-startup flex shrink-0 flex-wrap gap-x-5 gap-y-1 text-xs">
      <div className="flex min-w-0 gap-2">
        <dt className="shrink-0 text-muted-foreground">
          {t("controlPanel.startup.project", { defaultValue: "Project" })}
        </dt>
        <dd className="min-w-0 wrap-anywhere font-medium">{context.projectName}</dd>
      </div>
      <div className="flex min-w-0 gap-2">
        <dt className="shrink-0 text-muted-foreground">
          {context.focusSource === "before-launch"
            ? t("controlPanel.startup.previousFocus", { defaultValue: "Focus before launch" })
            : t("controlPanel.startup.focus", { defaultValue: "Focus at startup" })}
        </dt>
        <dd className="min-w-0 wrap-anywhere font-medium">
          {context.focusLabel ??
            t("controlPanel.startup.unavailable", { defaultValue: "Unavailable" })}
        </dd>
      </div>
    </dl>
  );
}
