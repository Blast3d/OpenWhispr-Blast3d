import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Loader2, RefreshCw } from "./icons";
import type { ControlSection } from "./mission/model";

export default function WorkspacePanel({
  id,
  run,
  section,
  mission = false,
}: {
  id: string;
  run?: string;
  section?: ControlSection;
  mission?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const { t } = useTranslation();

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    setStatus("loading");
    let active = true;
    let scheduled = false;
    let sequence = 0;
    let last = "";
    const sync = () => {
      const rect = element.getBoundingClientRect();
      const overlays = document.querySelectorAll(
        '[data-workspace-overlay="true"], dialog[open], [role="dialog"], [role="alertdialog"], [role="menu"], [data-radix-popper-content-wrapper]'
      );
      const bounds = [rect.x, rect.y, rect.width, rect.height].map(Math.round);
      // The same control panel is also rendered in VS Code while its desktop
      // window is hidden. Only a visible overlay should cover the native child.
      const hidden = Array.from(overlays).some((overlay) =>
        overlay.checkVisibility({ visibilityProperty: true })
      );
      const theme = document.documentElement.classList.contains("dark") ? "dark" : "light";
      const signature = JSON.stringify([bounds, hidden, theme]);
      if (last === signature) return;
      last = signature;
      const request = ++sequence;
      window.electronAPI
        .setWorkspaceView({ id, bounds, hidden, theme, mission, ...(run !== undefined && { run, section }) })
        .then((ok) => {
          if (active && request === sequence) setStatus(ok ? "ready" : "failed");
        })
        .catch(() => {
          if (active && request === sequence) setStatus("failed");
        });
    };
    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        if (active) sync();
      });
    };
    const refresh = () => {
      last = "";
      schedule();
    };
    const size = new ResizeObserver(schedule);
    size.observe(element);
    const mutations = new MutationObserver(schedule);
    mutations.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        "data-workspace-overlay",
        "data-state",
        "class",
        "open",
        "role",
        "hidden",
        "style",
      ],
    });
    window.addEventListener("resize", schedule);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    document.addEventListener("scroll", schedule, true);
    sync();
    return () => {
      active = false;
      size.disconnect();
      mutations.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      document.removeEventListener("scroll", schedule, true);
      void window.electronAPI.setWorkspaceView(null).catch(() => {});
    };
  }, [id, run, section, mission, attempt]);

  return (
    <div
      ref={host}
      className="h-full min-h-32 w-full bg-surface-1"
      aria-busy={status === "loading"}
    >
      {status !== "ready" && (
        <div
          role={status === "failed" ? "alert" : "status"}
          className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground"
        >
          {status === "loading" ? (
            <>
              <Loader2 aria-hidden="true" className="size-5 motion-safe:animate-spin" />
              <span>{t("common.loading")}</span>
            </>
          ) : (
            <>
              <span className="rounded-full bg-amber-500/10 p-3 text-amber-700 dark:text-amber-300">
                <AlertTriangle aria-hidden="true" className="size-6" />
              </span>
              <h2 className="text-base font-semibold text-foreground">{t("sidebar.workspace")}</h2>
              <p className="max-w-sm">{t("sidebar.workspaceUnavailable")}</p>
              <button
                type="button"
                className="inline-flex items-center gap-2 rounded-lg border border-border bg-background px-4 py-2 font-medium text-foreground hover:bg-surface-raised focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setAttempt((n) => n + 1)}
              >
                <RefreshCw aria-hidden="true" className="size-4" />
                {t("common.retry")}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
