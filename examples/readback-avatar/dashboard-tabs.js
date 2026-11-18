(() => {
  "use strict";
  const element = (id) => document.getElementById(id);
  const tabs = [element("visualizerTab"), element("dashboardsTab")];
  const dashboards = element("dashboardsWorkspace");
  const status = element("dashboardStatus");
  const bridge = window.openWhisprVisualizer;
  const opening = new Set();
  let latestRequest = 0;
  let selected = 0;
  let sceneMenu;
  window.visualizerDashboardMenu = {
    get open() {
      return selected === 1;
    },
    attach(controller) {
      sceneMenu = controller;
      if (selected === 1) controller.setOpen(true);
    },
  };

  function select(index, focus = false) {
    selected = index;
    tabs.forEach((tab, current) => {
      tab.setAttribute("aria-pressed", String(current === index));
      tab.tabIndex = current === index ? 0 : -1;
    });
    const open = index === 1;
    tabs[1].setAttribute("aria-expanded", String(open));
    document.documentElement.classList.toggle("dashboards-open", open);
    dashboards.inert = !open;
    dashboards.setAttribute("aria-hidden", String(!open));
    if (sceneMenu) sceneMenu.setOpen(open);
    else dashboards.hidden = !open;
    if (focus) tabs[index].focus();
  }

  tabs.forEach((tab, index) =>
    tab.addEventListener("click", () => select(index === 1 && selected === 1 ? 0 : index))
  );
  element("workspaceTabs").addEventListener("keydown", (event) => {
    if (event.key === "Tab" && selected === 1) sceneMenu?.settle();
    const index = tabs.indexOf(event.target);
    if (index < 0) return;
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? tabs.length - 1
          : event.key === "ArrowRight"
            ? (index + 1) % tabs.length
            : event.key === "ArrowLeft"
              ? (index + tabs.length - 1) % tabs.length
              : -1;
    if (next < 0) return;
    event.preventDefault();
    select(next, true);
  });
  function escape(event) {
    if (event.key !== "Escape" || selected !== 1) return;
    event.preventDefault();
    select(0, true);
  }
  dashboards.addEventListener("keydown", escape);
  window.addEventListener("keydown", escape);
  select(0);

  if (!bridge) status.textContent = "Open this Visualizer from OpenWhispr to use these shortcuts.";
  else if (typeof bridge.openWorkspaceDashboard !== "function")
    status.textContent = "Restart OpenWhispr to open these dashboards.";

  for (const button of document.querySelectorAll("[data-workspace-dashboard]")) {
    const id = button.dataset.workspaceDashboard;
    const title = button.dataset.dashboardTitle;
    // The Team mix card opens an in-page panel (team-mix-panel.js), not a browser tab.
    if (id === "team-mix") continue;
    const method = id === "openwhispr" ? "openDashboard" : "openWorkspaceDashboard";
    const action = button.querySelector(".dashboard-action");
    const label = action.textContent;
    button.disabled = typeof bridge?.[method] !== "function";
    button.addEventListener("click", async () => {
      if (button.disabled || opening.has(id)) return;
      opening.add(id);
      const ticket = ++latestRequest;
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      action.textContent = "Opening…";
      status.textContent = `Opening ${title}…`;
      try {
        const result = await (id === "openwhispr"
          ? bridge.openDashboard()
          : bridge.openWorkspaceDashboard(id));
        if (ticket === latestRequest)
          status.textContent = result?.success
            ? `Opened ${title}${id === "openwhispr" ? "." : " in your browser."}`
            : result?.error || `Could not open ${title}. Please try again.`;
      } catch {
        if (ticket === latestRequest) {
          status.textContent = `Could not open ${title}. Please try again.`;
        }
      } finally {
        opening.delete(id);
        button.disabled = false;
        button.setAttribute("aria-busy", "false");
        action.textContent = label;
      }
    });
  }
})();
