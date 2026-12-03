import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

export default function WorkspacePanel({ id }: { id: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { t } = useTranslation();

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let active = true;
    let scheduled = false;
    let sequence = 0;
    let last = "";
    const sync = () => {
      const rect = element.getBoundingClientRect();
      const overlays = document.querySelectorAll(
        'dialog[open], [role="dialog"], [role="alertdialog"], [role="menu"], [data-radix-popper-content-wrapper]'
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
        .setWorkspaceView({ id, bounds, hidden, theme })
        .then((ok) => {
          if (active && request === sequence) setFailed(!ok);
        })
        .catch(() => {
          if (active && request === sequence) setFailed(true);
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
      attributeFilter: ["data-state", "class", "open", "role", "hidden", "style"],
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
  }, [id, attempt]);

  return (
    <div ref={host} className="h-full min-h-32 w-full">
      {failed && (
        <div role="status" className="p-6">
          <p>{t("sidebar.workspaceUnavailable")}</p>
          <button
            className="mt-3 underline"
            onClick={() => {
              setFailed(false);
              setAttempt((n) => n + 1);
            }}
          >
            {t("common.retry")}
          </button>
        </div>
      )}
    </div>
  );
}
