(() => {
  "use strict";

  const FAMILIES = ["OpenAI", "Anthropic", "xAI", "Google"];
  const WORKERS = { OpenAI: "Codex", Anthropic: "Claude", xAI: "Grok", Google: "Gemini" };
  const PRESETS = {
    balanced: { OpenAI: 25, Anthropic: 25, xAI: 25, Google: 25 },
    code: { OpenAI: 30, Anthropic: 40, xAI: 15, Google: 15 },
    visual: { OpenAI: 40, Anthropic: 20, xAI: 15, Google: 25 },
    research: { OpenAI: 25, Anthropic: 20, xAI: 20, Google: 35 },
  };
  const PRESET_NAMES = ["balanced", "code", "visual", "research"];
  const TIERS = ["best", "balanced", "economy"];
  const MIN_SHARE = 5;
  const MAX_SHARE = 85;
  const MIN_TOLERANCE = 5;
  const MAX_TOLERANCE = 25;

  function clampInt(value, lo, hi) {
    const n = Math.floor(Number(value) + 0.5);
    if (!Number.isFinite(n)) return lo;
    return Math.min(hi, Math.max(lo, n));
  }

  function copyShares(shares) {
    const out = {};
    for (const family of FAMILIES) out[family] = shares[family];
    return out;
  }

  function teamMixRebalance(shares, family, value) {
    const next = copyShares(shares);
    const clamped = clampInt(value, MIN_SHARE, MAX_SHARE);
    next[family] = clamped;
    const others = FAMILIES.filter((name) => name !== family);
    const extra = 100 - clamped - 15;
    let weights = others.map((name) => shares[name] - 5);
    if (weights.every((w) => w === 0)) weights = others.map(() => 1);
    const totalWeight = weights.reduce((sum, w) => sum + w, 0);
    const floors = weights.map((w) => Math.floor((extra * w) / totalWeight));
    const remainders = weights.map((w, i) => extra * w - floors[i] * totalWeight);
    let leftover = extra - floors.reduce((sum, n) => sum + n, 0);
    const order = remainders
      .map((rem, i) => i)
      .sort((a, b) => remainders[b] - remainders[a] || a - b);
    for (let i = 0; i < leftover; i += 1) floors[order[i]] += 1;
    others.forEach((name, i) => {
      next[name] = 5 + floors[i];
    });
    return next;
  }

  window.visualizerTeamMix = { rebalance: teamMixRebalance };

  const element = (id) => document.getElementById(id);
  const card = element("teamMixCard");
  const panel = element("teamMixPanel");
  const status = element("dashboardStatus");
  const mixStatus = element("teamMixStatus");
  const scopeSelect = element("teamMixScope");
  const saveButton = element("teamMixSave");
  const revertButton = element("teamMixRevert");
  const closeButton = element("teamMixClose");
  const presetRow = element("teamMixPresets");
  const toleranceInput = element("teamMixTolerance");
  const familiesRoot = element("teamMixFamilies");
  const bridge = window.openWhisprVisualizer;

  if (!card || !panel || !familiesRoot) return;

  const hasBridge =
    typeof bridge?.getTeamMix === "function" &&
    typeof bridge?.saveTeamMix === "function";
  const missingBridgeMessage =
    typeof bridge?.openVR === "function"
      ? "Update and reload the VS Code visualizer extension to change the team mix."
      : "Restart OpenWhispr to change the team mix.";

  let latestRequest = 0;
  let loaded = null;
  let draft = null;
  let dirty = false;
  let selectedRunId = null;
  let lastFocus = null;

  function sharesEqual(a, b) {
    return FAMILIES.every((family) => a[family] === b[family]);
  }

  function presetForShares(shares) {
    for (const name of PRESET_NAMES) {
      if (sharesEqual(shares, PRESETS[name])) return name;
    }
    return null;
  }

  function defaultMix() {
    return {
      schema_version: 1,
      shares: copyShares(PRESETS.balanced),
      tolerance: 10,
      tiers: { OpenAI: "best", Anthropic: "best", xAI: "best", Google: "best" },
      preset: "balanced",
      updated_at: null,
      source: "default",
    };
  }

  function mixFromDescribe(describe) {
    const mix = describe?.mix;
    if (mix && mix.shares && mix.tiers) return mix;
    return defaultMix();
  }

  function snapshot() {
    return {
      shares: copyShares(draft.shares),
      tolerance: draft.tolerance,
      tiers: { ...draft.tiers },
      preset: draft.preset,
    };
  }

  function markDirty() {
    if (!loaded) {
      dirty = false;
      saveButton.disabled = true;
      revertButton.disabled = true;
      return;
    }
    dirty =
      !sharesEqual(draft.shares, loaded.shares) ||
      draft.tolerance !== loaded.tolerance ||
      FAMILIES.some((family) => draft.tiers[family] !== loaded.tiers[family]);
    saveButton.disabled = !dirty || !hasBridge;
    revertButton.disabled = !dirty;
  }

  function setMessage(text) {
    if (mixStatus) mixStatus.textContent = text;
    // The workspace status bubble would sit under an open panel; use it only while closed.
    if (status && text && panel.hidden) status.textContent = text;
  }

  function renderPresets() {
    for (const chip of presetRow.querySelectorAll("[data-preset]")) {
      const name = chip.dataset.preset;
      const active = name === "custom" ? draft.preset === null : draft.preset === name;
      chip.setAttribute("aria-pressed", String(active));
    }
  }

  function renderFamilies(describe) {
    const lead = describe?.lead_family || null;
    const labels = describe?.tier_models || {};
    for (const family of FAMILIES) {
      const row = familiesRoot.querySelector(`[data-family="${family}"]`);
      if (!row) continue;
      const slider = row.querySelector('input[type="range"]');
      const percent = row.querySelector(".team-mix-percent");
      const leadBadge = row.querySelector(".team-mix-lead");
      const tier = row.querySelector("select");
      slider.value = String(draft.shares[family]);
      percent.textContent = `${draft.shares[family]}%`;
      if (leadBadge) leadBadge.hidden = lead !== family;
      if (tier) {
        // Labels come from local model configuration: set them as text, never markup.
        tier.replaceChildren(...TIERS.map((name) => {
          const option = document.createElement("option");
          const label = labels[family]?.[name];
          option.value = name;
          option.textContent = label ? `${name} · ${label}` : name;
          return option;
        }));
        tier.value = draft.tiers[family];
      }
    }
  }

  function showTolerance() {
    const text = `Tolerance ±${draft.tolerance} points`;
    const label = toleranceInput.previousElementSibling;
    if (label) label.textContent = text;
    toleranceInput.setAttribute("aria-valuetext", text);
  }

  function render(describe) {
    if (!draft) return;
    toleranceInput.value = String(draft.tolerance);
    showTolerance();
    renderPresets();
    renderFamilies(describe);
    markDirty();
    const total = FAMILIES.reduce((sum, family) => sum + draft.shares[family], 0);
    const totalEl = element("teamMixTotal");
    if (totalEl) totalEl.textContent = `${total}%`;
  }

  function applyPreset(name) {
    draft.shares = copyShares(PRESETS[name]);
    draft.preset = name;
    render(loaded?.describe);
  }

  function onSlider(family, value) {
    draft.shares = teamMixRebalance(draft.shares, family, value);
    draft.preset = presetForShares(draft.shares);
    render(loaded?.describe);
  }

  function openPanel() {
    lastFocus = document.activeElement;
    panel.hidden = false;
    panel.setAttribute("aria-hidden", "false");
    card.setAttribute("aria-expanded", "true");
    const focusTarget = hasBridge ? closeButton : panel;
    focusTarget?.focus();
  }

  function closePanel() {
    panel.hidden = true;
    panel.setAttribute("aria-hidden", "true");
    card.setAttribute("aria-expanded", "false");
    (lastFocus && lastFocus.focus ? lastFocus : card).focus();
  }

  async function loadScope(runId) {
    const ticket = ++latestRequest;
    selectedRunId = runId;
    if (!hasBridge) {
      draft = defaultMix();
      loaded = { shares: copyShares(draft.shares), tolerance: draft.tolerance, tiers: { ...draft.tiers }, describe: null };
      render(null);
      setMessage(missingBridgeMessage);
      saveButton.disabled = true;
      revertButton.disabled = true;
      return;
    }
    setMessage("Loading team mix…");
    try {
      const result = await bridge.getTeamMix(runId);
      if (ticket !== latestRequest) return;
      if (!result?.success) {
        setMessage(result?.error || "Could not load the team mix.");
        return;
      }
      const mix = mixFromDescribe(result.mix);
      draft = {
        shares: copyShares(mix.shares),
        tolerance: mix.tolerance,
        tiers: { ...mix.tiers },
        preset: mix.preset ?? presetForShares(mix.shares),
      };
      loaded = {
        shares: copyShares(mix.shares),
        tolerance: mix.tolerance,
        tiers: { ...mix.tiers },
        describe: result.mix,
      };
      render(result.mix);
      setMessage(runId ? `Editing mix for run ${runId}.` : "Editing the default mix for new runs.");
    } catch {
      if (ticket === latestRequest) setMessage("Could not load the team mix.");
    }
  }

  async function fillRuns() {
    scopeSelect.innerHTML = '<option value="">New runs (default)</option>';
    if (typeof bridge?.listTeamMixRuns !== "function") return;
    try {
      const result = await bridge.listTeamMixRuns();
      if (!result?.success || !Array.isArray(result.runs)) return;
      for (const run of result.runs) {
        const option = document.createElement("option");
        option.value = run.run_id;
        const lead = run.lead_family ? ` · ${run.lead_family}` : "";
        // Runs started before team mixes keep their recorded policy and cannot be retuned.
        option.disabled = run.retunable === false;
        const note = option.disabled ? ", earlier policy" : "";
        option.textContent = `${run.title || run.run_id} (${run.status}${lead}${note})`;
        scopeSelect.appendChild(option);
      }
    } catch {
      /* list is optional */
    }
  }

  async function save() {
    if (!hasBridge || !dirty) return;
    const ticket = ++latestRequest;
    saveButton.disabled = true;
    setMessage("Saving team mix…");
    const patch = {
      runId: selectedRunId,
      shares: copyShares(draft.shares),
      preset: draft.preset,
      tolerance: draft.tolerance,
      tiers: { ...draft.tiers },
    };
    try {
      const result = await bridge.saveTeamMix(patch);
      if (ticket !== latestRequest) return;
      if (!result?.success) {
        setMessage(result?.error || "Could not save the team mix.");
        markDirty();
        return;
      }
      const mix = mixFromDescribe(result.mix);
      draft = {
        shares: copyShares(mix.shares),
        tolerance: mix.tolerance,
        tiers: { ...mix.tiers },
        preset: mix.preset ?? presetForShares(mix.shares),
      };
      loaded = {
        shares: copyShares(mix.shares),
        tolerance: mix.tolerance,
        tiers: { ...mix.tiers },
        describe: result.mix,
      };
      render(result.mix);
      setMessage("Saved team mix.");
      if (!panel.contains(document.activeElement) || document.activeElement.disabled) panel.focus();
    } catch {
      if (ticket === latestRequest) {
        setMessage("Could not save the team mix.");
        markDirty();
      }
    }
  }

  function revert() {
    if (!loaded) return;
    draft = {
      shares: copyShares(loaded.shares),
      tolerance: loaded.tolerance,
      tiers: { ...loaded.tiers },
      preset: presetForShares(loaded.shares),
    };
    render(loaded.describe);
    setMessage("Reverted unsaved changes.");
  }

  familiesRoot.innerHTML = FAMILIES.map(
    (family) => `
    <div class="team-mix-row" data-family="${family}">
      <div class="team-mix-meta">
        <span class="team-mix-family">${family}</span>
        <span class="team-mix-worker">${WORKERS[family]}</span>
        <span class="team-mix-lead" hidden>Lead</span>
      </div>
      <label class="team-mix-slider">
        <span class="team-mix-percent">25%</span>
        <input type="range" min="5" max="85" step="1" value="25" aria-label="${family} share">
      </label>
      <label class="team-mix-tier">
        <span class="team-mix-tier-label">Tier</span>
        <select aria-label="${family} tier"></select>
      </label>
    </div>`
  ).join("");

  card.addEventListener("click", async (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!panel.hidden) {
      closePanel();
      return;
    }
    openPanel();
    await fillRuns();
    await loadScope(scopeSelect.value || null);
  });

  closeButton.addEventListener("click", () => closePanel());

  // Escape closes this panel first, even after Save disabled the focused button,
  // so the Dashboards workspace stays open behind it.
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || panel.hidden) return;
      event.preventDefault();
      event.stopPropagation();
      closePanel();
    },
    true
  );

  presetRow.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-preset]");
    if (!chip || chip.dataset.preset === "custom") return;
    applyPreset(chip.dataset.preset);
  });

  familiesRoot.addEventListener("input", (event) => {
    const row = event.target.closest("[data-family]");
    if (!row) return;
    if (event.target.type === "range") onSlider(row.dataset.family, event.target.value);
    if (event.target.tagName === "SELECT") {
      draft.tiers[row.dataset.family] = event.target.value;
      markDirty();
    }
  });

  toleranceInput.addEventListener("input", () => {
    draft.tolerance = clampInt(toleranceInput.value, MIN_TOLERANCE, MAX_TOLERANCE);
    toleranceInput.value = String(draft.tolerance);
    showTolerance();
    markDirty();
  });

  scopeSelect.addEventListener("change", () => {
    loadScope(scopeSelect.value || null);
  });

  saveButton.addEventListener("click", () => save());
  revertButton.addEventListener("click", () => revert());

  card.setAttribute("aria-expanded", "false");
  card.setAttribute("aria-controls", "teamMixPanel");
  panel.hidden = true;
  panel.setAttribute("aria-hidden", "true");
  saveButton.disabled = true;
  revertButton.disabled = true;

  if (!hasBridge) {
    card.disabled = false;
    setMessage(missingBridgeMessage);
  }
})();
