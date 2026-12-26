(() => {
  "use strict";
  const element = (id) => document.getElementById(id);
  const tabs = [element("visualizerTab"), element("dashboardsTab")];
  const dashboards = element("dashboardsWorkspace");
  const status = element("dashboardStatus");
  const context = element("dashboardContext");
  const help = context?.textContent;
  const bridge = window.openWhisprVisualizer;
  const opening = new Set();
  const cards = new Map();
  let refreshId = 0;
  let refreshTimer;
  const summaryAvailable = typeof bridge?.getMissionSummary === "function";
  function updateLabel(id, value, detail) {
    const card = cards.get(id);
    if (!card || !card.enabled) return;
    const { button, action, title, label } = card;
    card.current = value || "Data unavailable";
    if (!opening.has(id)) action.textContent = card.current;
    button.dataset.reading = value ? "ready" : "missing";
    button.title = [label, value, detail].filter(Boolean).join(" · ");
    button.setAttribute("aria-label", [title, card.current, detail].filter(Boolean).join(". "));
  }
  function paintSummary(data) {
    const counted = (n, text) => Number.isSafeInteger(n) && n >= 0 ? n + " " + text : "";
    const { working, review, blocked, memories, questions, lowest, run, partial } = data || {};
    if (context) context.textContent = run ? (partial ? "Partial run · " : "Run · ") + run : help;
    const runLabel = partial ? "Task counts may be incomplete · " + run : run;
    const total = (n, text) => counted(n, text) && (partial ? n + "+ " + text : counted(n, text));
    updateLabel("brain", counted(memories, memories === 1 ? "memory" : "memories"), run);
    updateLabel("orchestrator", total(working, "working"), runLabel);
    updateLabel("openwhispr", counted(questions, questions === 1 ? "question" : "questions"), "Project voice inbox");
    const attention = total(review, "to review");
    const issue = total(blocked, blocked === 1 ? "issue" : "issues");
    const flagged = blocked ? total(review + blocked, "for attention") : attention;
    updateLabel("tasks", flagged, [runLabel, attention, issue].filter(Boolean).join(" · "));
    const usage = Number.isFinite(lowest?.remaining)
      ? [lowest.model || lowest.name, lowest.remaining.toFixed(1) + "% left · saved"].filter(Boolean).join("\n")
      : "";
    updateLabel("usage", usage,
      lowest ? ["Lowest remaining", lowest.name, lowest.asOf ? "Saved " + lowest.asOf : "Reading time unknown"].join(" · ") : "");
  }

  function watchSummary() {
    if (!summaryAvailable) return;
    const ticket = ++refreshId;
    clearTimeout(refreshTimer);
    if (selected !== 1 || document.hidden) return;
    if (context) context.textContent = help;
    for (const id of ["brain", "orchestrator", "tasks", "usage", "openwhispr"]) updateLabel(id, "Checking…");
    async function refresh() {
      let data;
      try { data = await bridge.getMissionSummary(); } catch { /* Link may be reconnecting. */ }
      if (ticket !== refreshId) return;
      paintSummary(data);
      refreshTimer = setTimeout(refresh, 10000);
    }
    void refresh();
  }
  if (summaryAvailable) document.addEventListener("visibilitychange", watchSummary);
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
    watchSummary();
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

  if (!bridge) status.textContent = "Preview only. Open the Visualizer in OpenWhispr to use these shortcuts.";
  else if (typeof bridge.openWorkspaceDashboard !== "function")
    status.textContent = "Restart OpenWhispr to open these dashboards.";

  for (const button of document.querySelectorAll("[data-workspace-dashboard]")) {
    const id = button.dataset.workspaceDashboard;
    const title = button.dataset.dashboardTitle;
    const method = id === "openwhispr" ? "openDashboard" : "openWorkspaceDashboard";
    const action = button.querySelector(".dashboard-action");
    const label = action.textContent;
    button.disabled = typeof bridge?.[method] !== "function";
    const card = { button, label, action, title, current: label, enabled: !button.disabled };
    cards.set(id, card);
    if (button.disabled) action.textContent = "Unavailable";
    else button.title = button.getAttribute?.("aria-label") || title;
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
            ? result.message || `Opened ${title}${id === "openwhispr" ? "." : " in OpenWhispr."}`
            : result?.error || `Could not open ${title}. Please try again.`;
      } catch {
        if (ticket === latestRequest) {
          status.textContent = `Could not open ${title}. Please try again.`;
        }
      } finally {
        opening.delete(id);
        button.disabled = false;
        button.setAttribute("aria-busy", "false");
        action.textContent = card.current;
      }
    });
  }
})();
