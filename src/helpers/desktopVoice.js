const { performance } = require("node:perf_hooks");
const { setTimeout: delay } = require("node:timers/promises");
const { createDesktopVoiceWorker } = require("./desktopVoiceWorker");
const {
  parseDesktopPlan,
  matchDesktopControl,
  isBlockedControl,
  targetNumber,
} = require("./desktopGrammar");

const messages = {
  disabled: "Enable desktop control in Hands Free first.",
  invalid: "Try saying Clanker desktop show controls.",
  unavailable: "Desktop control could not reach that app.",
  unsupported: "This control does not support that action.",
  blocked: "Use the app directly for this control.",
  ambiguous: "More than one match. Say Clanker desktop show controls and use a number.",
  limited: "This window has many controls. Say Clanker desktop show controls and use a number.",
  // Numbers cannot select a scroll region, so don't suggest them.
  scrollLimited: "This window is too large to find one scroll region. Scroll it directly.",
  missing: "I could not find that control.",
  empty: "No accessible controls found in this window.",
  stale: "The target changed. Show controls again.",
  cancelled: "Desktop control stopped.",
  busy: "Another desktop command is in progress.",
  shortcut: "Escape is unavailable. Desktop control paused.",
};
const fail = (error) => ({ ok: false, error, message: messages[error] || messages.unavailable });
const done = (message) => ({ ok: true, message });
const sameControl = (a, b) =>
  a && b && ["key", "label", "role", "x", "y", "width", "height"].every((p) => a[p] === b[p]);
const sameWindow = (a, b) => a.generation === b.generation && a.window === b.window;

// Preview inspection and overlay refresh can overlap speech, but the native
// process always owns exactly one live set of controls. Commit locks that set.
function createDesktopVoice({
  worker = createDesktopVoiceWorker(),
  overlay,
  setActive = () => true,
  changed = () => {},
  now = () => performance.now(),
  refreshMs = 400,
} = {}) {
  let status = { enabled: false };
  let current = null;
  let visible = null;
  let timer;
  let refresh;
  let inspecting;
  const retired = new Set();

  function retire(id) {
    if (retired.size >= 256) retired.delete(retired.values().next().value);
    retired.add(id);
  }

  function report(result, elapsedMs, sinceVoiceMs) {
    status = { enabled: status.enabled, message: result.message, elapsedMs };
    if (
      elapsedMs != null &&
      Number.isSafeInteger(sinceVoiceMs) &&
      sinceVoiceMs >= 0 &&
      sinceVoiceMs <= 300000
    )
      status.speechToResultMs = sinceVoiceMs + elapsedMs;
    changed();
    return result;
  }

  function clearDisplay() {
    clearTimeout(timer);
    clearTimeout(refresh);
    overlay?.hide();
    visible = null;
  }

  function cancel() {
    const interrupt = !!current || !!inspecting;
    if (current) {
      clearTimeout(current.expire);
      retire(current.id);
      current = null;
    }
    inspecting = null;
    if (interrupt) worker.stop();
    clearDisplay();
    void setActive(false);
  }

  function setEnabled(enabled) {
    cancel();
    status = { enabled: enabled === true };
    changed();
    // Compile and warm the private pipe without inspecting any window.
    if (status.enabled) void worker.start().catch(() => {});
    else worker.stop();
  }

  function scan() {
    if (inspecting) return inspecting;
    const read = worker.request({ kind: "inspect" }).catch(() => fail("unavailable"));
    inspecting = read;
    void read.then(() => {
      if (inspecting === read) inspecting = null;
    });
    return read;
  }

  // A timer, toolbar or status change must not dismiss unrelated badges.
  // Keep the original slots. A removed number can never be assigned again
  // until the user explicitly requests a new list.
  async function refreshBadges(display, fresh) {
    if (!fresh.ok || !sameWindow(display.frame, fresh)) return false;
    const original = display.frame.controls;
    if (!display.numbered)
      return sameControl(original[display.index], fresh.controls[display.index]);
    const previous = display.removed.size;
    original.forEach((item, index) => {
      if (!sameControl(item, fresh.controls[index])) display.removed.add(index + 1);
    });
    if (display.removed.size >= original.length) return false;
    if (display.removed.size === previous) return true;
    return overlay.show(original, null, "controls", display.removed);
  }

  function monitor(display) {
    refresh = setTimeout(async () => {
      if (current || visible !== display) return;
      const fresh = await scan();
      if (current || visible !== display) return;
      const kept = await refreshBadges(display, fresh).catch(() => false);
      if (current || visible !== display) return;
      if (!kept) {
        clearDisplay();
        void setActive(false);
        report(fail("stale"));
      } else {
        monitor(display);
      }
    }, refreshMs);
    refresh.unref?.();
  }

  function getOverlay() {
    return (overlay ??= require("./desktopVoiceOverlay").createDesktopVoiceOverlay());
  }

  function show(frame, control, mode) {
    return getOverlay().show(frame.controls, control?.id ?? null, mode);
  }

  async function run(plan, token) {
    let frame = await token.scan;
    if (token !== current) return fail("cancelled");
    if (!frame.ok) return fail(frame.error);
    const startWindow = frame.window;
    const generation = frame.generation;
    const startInput = frame.inputStamp;
    for (let i = 0; i < plan.length; i++) {
      const { verb, target, text } = plan[i];
      if (i > 0) {
        // Reacquire after navigation. Only a read may be retried.
        for (const wait of [45, 90, 180, 300]) {
          await delay(wait);
          if (token !== current) return fail("cancelled");
          frame = await scan();
          if (token !== current) return fail("cancelled");
          if (
            !frame.ok ||
            frame.generation !== generation ||
            frame.window !== startWindow ||
            frame.inputStamp !== startInput
          )
            return fail("stale");
          if (!target || matchDesktopControl(target, frame.controls).error !== "missing") break;
        }
      }
      let control;
      if (frame.limited && verb.startsWith("scroll")) return fail("scrollLimited");
      if (frame.limited && verb !== "show" && targetNumber(target) == null) return fail("limited");
      if (target) {
        const number = targetNumber(target);
        if (
          number != null &&
          (i ||
            !visible?.numbered ||
            overlay?.hasNumber?.(number) === false ||
            now() >= visible.until ||
            visible.removed.has(number) ||
            !sameWindow(visible.frame, frame) ||
            !sameControl(visible.frame.controls[number - 1], frame.controls[number - 1]))
        )
          return fail("stale");
        const match = matchDesktopControl(target, frame.controls);
        if (!match.ok) return fail(match.error);
        control = match.control;
        if (verb !== "point" && isBlockedControl(control.label)) return fail("blocked");
      }
      clearDisplay();
      if (verb === "show" || verb === "point") {
        if (!frame.controls.length) return fail("empty");
        if (!(await show(frame, control, control ? "point" : "controls")))
          return fail("unavailable");
        if (token !== current) return fail("cancelled");
        const ttl = control ? 4500 : 20000;
        const removed = new Set();
        if (!control) {
          frame.controls.forEach((_, index) => {
            if (overlay.hasNumber?.(index + 1) === false) removed.add(index + 1);
          });
        }
        visible = {
          frame,
          numbered: !control,
          index: frame.controls.indexOf(control),
          removed,
          until: now() + ttl,
        };
        timer = setTimeout(() => {
          clearDisplay();
          if (!current) void setActive(false);
        }, ttl);
        timer.unref?.();
        monitor(visible);
        return done(control ? "Control highlighted." : "Controls numbered.");
      }
      const result = await worker.request({
        kind: "act",
        window: frame.window,
        id: control?.id || "",
        verb,
        text: text || "",
      });
      if (token !== current) return fail("cancelled");
      if (!result.ok) return fail(result.error);
    }
    return done(plan.length === 1 ? "Desktop action completed." : "Desktop sequence completed.");
  }

  async function handle(request) {
    const { kind, body = "", captureId: id } = request || {};
    if (
      typeof id !== "string" ||
      !/^[\w-]{1,100}$/.test(id) ||
      !["preview", "execute", "cancel"].includes(kind)
    )
      return fail("invalid");
    if (kind === "cancel") {
      if (current?.id === id) cancel();
      retire(id);
      return done("Desktop command cancelled.");
    }
    if (!status.enabled) {
      retire(id);
      return fail("disabled");
    }
    if (retired.has(id)) return fail("cancelled");
    if (typeof body !== "string" || body.length > 512) {
      if (current?.id === id) cancel();
      retire(id);
      return fail("invalid");
    }
    const plan = parseDesktopPlan(body);
    if (kind === "execute" && ["hide", "stop"].includes(plan?.[0]?.verb)) {
      retire(id);
      cancel();
      return report(done("Desktop control stopped."));
    }
    if (current?.committing) {
      retire(id);
      return fail("busy");
    }
    if (current && current.id !== id) cancel();
    if (kind === "execute" && !plan) {
      retire(id);
      if (current) cancel();
      return report(fail("invalid"));
    }
    const start = now();
    const token = (current ??= { id, active: Promise.resolve(setActive(true)), scan: scan() });
    clearTimeout(refresh);
    if (kind === "preview") {
      clearTimeout(token.expire);
      token.expire = setTimeout(() => {
        if (current === token) cancel();
      }, 15000);
      token.expire.unref?.();
      token.body = body;
      const frame = await token.scan;
      if (current !== token || token.committing || token.body !== body) return fail("cancelled");
      if (!frame.ok) return fail(frame.error);
      const target = plan?.[0]?.target;
      if (!(await token.active)) return fail("shortcut");
      if (current !== token || token.committing || token.body !== body) return fail("cancelled");
      if (!visible) {
        const match =
          !frame.limited &&
          target &&
          targetNumber(target) == null &&
          matchDesktopControl(target, frame.controls);
        if (match?.ok) void show(frame, match.control, "preview").catch(() => {});
        else {
          overlay?.hide();
          if (plan?.[0]?.verb === "show") getOverlay().warm?.(frame.controls);
        }
      }
      return done();
    }
    clearTimeout(token.expire);
    token.committing = true;
    retire(id);
    let result;
    try {
      if (!(await token.active)) result = fail("shortcut");
      else if (token === current) result = await run(plan, token);
    } catch {
      result = fail("unavailable");
    }
    if (token !== current) return fail("cancelled");
    current = null;
    if (!result.ok || !visible) {
      clearDisplay();
      void setActive(false);
    }
    return report(result, Math.round(now() - start), request.sinceVoiceMs);
  }

  function destroy() {
    cancel();
    worker.stop();
    status = { enabled: false };
    overlay?.destroy();
  }

  return { setEnabled, handle, cancel, destroy, status: () => ({ ...status }) };
}

module.exports = { createDesktopVoice };
