(function () {
  "use strict";

  const vscode = acquireVsCodeApi();
  const stage = document.getElementById("stage");
  const jpeg = document.getElementById("surface");
  const pixels = document.getElementById("pixels");
  let surface = jpeg;
  const statusEl = document.getElementById("status");
  const sizing = document.getElementById("sizing");
  if (!stage || !surface || !statusEl) {
    throw new Error("Remote panel webview needs #stage, #surface and #status.");
  }

  // CDP Input.dispatch*Event modifier bits.
  const MOD_ALT = 1,
    MOD_CTRL = 2,
    MOD_META = 4,
    MOD_SHIFT = 8;
  // DOM MouseEvent.button index -> contract name and buttons bit (DOM and CDP share the bits).
  const BUTTONS = [
    { name: "left", bit: 1 },
    { name: "middle", bit: 4 },
    { name: "right", bit: 2 },
  ];
  const MULTI_CLICK_MS = 500;
  const MULTI_CLICK_PX = 4;
  const LINE_HEIGHT_PX = 16;
  const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
  const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  // Keys that never become key events: text for them arrives through the input sink.
  const NO_KEY_EVENT = new Set(["Dead", "Process", "Unidentified", ""]);
  const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock"]);

  // Chords left to VS Code even while the surface has focus. Everything else typed on the
  // surface goes to the remote panel. Outside the stage nothing is intercepted at all.
  const HOST_SHORTCUTS = [
    (e) => e.key === "F1", // command palette
    (e) => (e.ctrlKey || e.metaKey) && !e.altKey && lower(e.key) === "p", // quick open / palette
    (e) =>
      e.ctrlKey && !e.altKey && (e.key === "Tab" || e.key === "PageUp" || e.key === "PageDown"), // switch editor
  ];

  let instance = null; // instance of the frame on screen; input is addressed to it
  let frameW = 0; // remote coordinate space of the frame on screen
  let frameH = 0;
  let pendingFrame = null; // newest frame waiting for the current decode
  let decoding = false;
  let generation = 0;
  const saved = vscode.getState();
  sizing.value = saved?.sizeMode || (saved?.actualSize ? "actual" : "fill");
  if (!sizing.value) sizing.value = "fill";
  stage.dataset.sizing = sizing.value;
  let lastViewport = "";
  sizing.addEventListener("change", () => {
    stage.dataset.sizing = sizing.value;
    vscode.setState({ sizeMode: sizing.value });
    stage.scrollTo(0, 0);
    reportViewport();
  });

  let heldButtons = 0; // CDP bits of buttons reported down and not yet up
  let lastPos = null; // last position reported to the remote
  let pendingMove = null;
  let moveRaf = 0;
  let click = { button: "", time: 0, cx: 0, cy: 0, count: 0 };

  const heldKeys = new Map(); // keyId -> { key, code } reported down and not yet up
  let composing = false;

  // Hidden textarea that owns keyboard focus so IME, dead keys, emoji pickers and paste work.
  const sink = document.createElement("textarea");
  sink.setAttribute("aria-label", "Remote control panel keyboard input");
  sink.setAttribute("autocomplete", "off");
  sink.setAttribute("autocorrect", "off");
  sink.setAttribute("autocapitalize", "off");
  sink.spellcheck = false;
  sink.tabIndex = -1;
  Object.assign(sink.style, {
    position: "absolute",
    left: "0px",
    top: "0px",
    width: "1px",
    height: "1px",
    padding: "0",
    border: "0",
    margin: "0",
    opacity: "0",
    resize: "none",
    overflow: "hidden",
    pointerEvents: "none",
    caretColor: "transparent",
  });
  stage.appendChild(sink);
  surface.draggable = false;

  // ---- outbound ---------------------------------------------------------------

  function send(event) {
    if (instance === null) return; // nothing to address until a frame is on screen
    vscode.postMessage({ type: "input", instance, event });
  }

  function pointerEvent(action, pos, button, buttons, clickCount, dx, dy, mods) {
    return {
      kind: "pointer",
      action,
      x: pos.x,
      y: pos.y,
      button,
      buttons,
      clickCount,
      dx,
      dy,
      modifiers: mods,
    };
  }

  function modifiers(e) {
    let m =
      (e.altKey ? MOD_ALT : 0) |
      (e.ctrlKey ? MOD_CTRL : 0) |
      (e.metaKey ? MOD_META : 0) |
      (e.shiftKey ? MOD_SHIFT : 0);
    // Windows reports AltGr as Ctrl+Alt; the character is the point, not a shortcut.
    if (e.getModifierState && e.getModifierState("AltGraph")) m &= ~(MOD_ALT | MOD_CTRL);
    return m;
  }

  // ---- frames and layout ------------------------------------------------------

  function createPainter(canvas, finished) {
    const ctx = canvas.getContext("2d", { alpha: false });
    let version = 0,
      shown = null;
    function reset() {
      version++;
      shown = null;
    }
    async function paint(packet) {
      const current = ++version;
      const { id, base, pixelWidth: w, pixelHeight: h, patches } = packet;
      try {
        if (
          !id ||
          !packet.instance ||
          !positive(packet.width) ||
          !positive(packet.height) ||
          ![w, h].every((n) => Number.isInteger(n) && n > 0 && n <= 16384) ||
          w * h > 16777216 ||
          !patches.length ||
          patches.length > 8 ||
          (base === null
            ? patches.length !== 1
            : !shown || base !== shown || w !== canvas.width || h !== canvas.height)
        ) {
          throw Error("Missing base or invalid panel size");
        }
        const images = await Promise.all(
          patches.map(async ({ x, y, data }) => {
            if (![x, y].every((n) => Number.isInteger(n) && n >= 0) || typeof data !== "string")
              throw Error("Invalid patch");
            const img = new Image();
            img.src = "data:image/png;base64," + data;
            await img.decode();
            if (
              x + img.naturalWidth > w ||
              y + img.naturalHeight > h ||
              (base === null && (img.naturalWidth !== w || img.naturalHeight !== h))
            )
              throw Error("Patch out of bounds");
            return { x, y, img };
          })
        );
        if (version !== current) return;
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        for (const { x, y, img } of images) ctx.drawImage(img, x, y);
        shown = id;
      } catch {
        if (version === current) finished(packet, false);
        return;
      }
      finished(packet, true);
    }
    return { paint, reset };
  }

  const painter = createPainter(pixels, (frame, ok) => {
    if (ok) showFrame(frame, pixels);
    vscode.postMessage({ type: "painted", id: frame.id, ok });
  });

  function onFrame(msg) {
    if (typeof msg.instance !== "string" || msg.instance === "") return;
    if (typeof msg.data !== "string" || !BASE64.test(msg.data)) return;
    painter.reset();
    pendingFrame = {
      generation,
      url: "data:image/jpeg;base64," + msg.data,
      width: positive(msg.width),
      height: positive(msg.height),
      instance: msg.instance,
    };
    if (!decoding) decodeNext();
  }

  // Decode off-screen and swap in only finished frames, so the surface never shows a
  // half-loaded image and coordinates always map against the frame actually on screen.
  // Frames arriving during a decode are coalesced to the newest.
  function decodeNext() {
    const frame = pendingFrame;
    pendingFrame = null;
    if (!frame) {
      decoding = false;
      return;
    }
    decoding = true;
    const img = new Image();
    img.src = frame.url;
    img
      .decode()
      .then(
        () => showFrame(frame, img),
        () => {} // undecodable frame: keep the previous one
      )
      .then(decodeNext);
  }

  function showFrame(frame, img) {
    if (frame.generation !== generation) return;
    const next = img === pixels ? pixels : jpeg;
    const switched = next !== surface;
    if (switched) {
      surface.hidden = true;
      surface = next;
    }
    if (frame.instance !== instance) {
      releaseAll(); // the old instance still gets ups for anything held
      instance = frame.instance;
      click = { button: "", time: 0, cx: 0, cy: 0, count: 0 };
    }
    const width = frame.width || img.naturalWidth;
    const height = frame.height || img.naturalHeight;
    const resized = width !== frameW || height !== frameH;
    frameW = width;
    frameH = height;
    if (resized || switched) {
      surface.style.setProperty("--ratio", String(width / height));
      surface.style.setProperty("--native-width", width + "px");
    }
    if (surface === jpeg) surface.src = frame.url;
    surface.hidden = false;
    setStatus("");
    if (resized) centerFill();
  }

  function centerFill() {
    if (sizing.value === "fill" && !surface.hidden) {
      stage.scrollLeft = (stage.scrollWidth - stage.clientWidth) / 2;
    }
  }

  function reportViewport() {
    // The outer stage stays the same size as a desktop frame gains or loses scrollbars.
    const width = stage.offsetWidth;
    const height = stage.offsetHeight;
    const mode = sizing.value;
    const viewport = [width, height, mode].join(":");
    if (!width || !height || viewport === lastViewport) return;
    lastViewport = viewport;
    vscode.postMessage({ type: "viewport", width, height, mode });
    centerFill();
  }

  new ResizeObserver(reportViewport).observe(stage, { box: "border-box" });

  // Client point -> remote frame coordinates, measured against the rendered image box.
  // Returns null outside the image unless clamp is set (drags that leave the image).
  function mapPoint(e, clamp) {
    if (instance === null || !frameW || !frameH || surface.hidden) return null;
    const r = surface.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    let x = ((e.clientX - r.left) * frameW) / r.width;
    let y = ((e.clientY - r.top) * frameH) / r.height;
    const inside = x >= 0 && y >= 0 && x < frameW && y < frameH;
    if (!inside && !clamp) return null;
    x = Math.min(Math.max(x, 0), frameW - 1);
    y = Math.min(Math.max(y, 0), frameH - 1);
    return { x: round2(x), y: round2(y) };
  }

  // ---- pointer ----------------------------------------------------------------

  function heldButtonName() {
    const held = BUTTONS.find((b) => heldButtons & b.bit);
    return held ? held.name : "none";
  }

  function countClick(name, e) {
    const repeat =
      click.button === name &&
      e.timeStamp - click.time <= MULTI_CLICK_MS &&
      Math.abs(e.clientX - click.cx) <= MULTI_CLICK_PX &&
      Math.abs(e.clientY - click.cy) <= MULTI_CLICK_PX;
    click = {
      button: name,
      time: e.timeStamp,
      cx: e.clientX,
      cy: e.clientY,
      count: repeat ? Math.min(3, click.count + 1) : 1,
    };
    return click.count;
  }

  // Handles pointerdown, pointerup and chorded presses (pointermove with button >= 0).
  function onButtonChange(e) {
    const b = BUTTONS[e.button];
    if (!b) return; // back/forward and pen eraser are outside the contract
    flushMove();
    if (e.buttons & b.bit) {
      if (heldButtons & b.bit) return;
      const pos = mapPoint(e, false);
      if (!pos) return; // presses in the letterbox are not sent
      if (!heldButtons) stage.setPointerCapture(e.pointerId);
      heldButtons |= b.bit;
      lastPos = pos;
      send(
        pointerEvent("down", pos, b.name, heldButtons, countClick(b.name, e), 0, 0, modifiers(e))
      );
    } else {
      if (!(heldButtons & b.bit)) return;
      const pos = mapPoint(e, true) || lastPos;
      heldButtons &= ~b.bit;
      lastPos = pos;
      const count = click.button === b.name ? click.count : 1;
      send(pointerEvent("up", pos, b.name, heldButtons, count, 0, 0, modifiers(e)));
    }
  }

  function flushMove() {
    if (moveRaf) {
      cancelAnimationFrame(moveRaf);
      moveRaf = 0;
    }
    const m = pendingMove;
    pendingMove = null;
    if (!m) return;
    lastPos = m.pos;
    send(pointerEvent("move", m.pos, heldButtonName(), heldButtons, 0, 0, 0, m.mods));
  }

  function releaseButtons() {
    flushMove();
    if (!heldButtons) return;
    for (const b of BUTTONS) {
      if (!(heldButtons & b.bit)) continue;
      heldButtons &= ~b.bit;
      if (lastPos) send(pointerEvent("up", lastPos, b.name, heldButtons, 1, 0, 0, 0));
    }
    heldButtons = 0;
  }

  stage.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary) return;
    const bounds = stage.getBoundingClientRect();
    if (
      e.clientX >= bounds.left + stage.clientWidth ||
      e.clientY >= bounds.top + stage.clientHeight
    )
      return;
    e.preventDefault(); // no native focus, selection, image drag or autoscroll
    focusSink(e);
    onButtonChange(e);
  });

  stage.addEventListener("pointerup", (e) => {
    if (!e.isPrimary) return;
    e.preventDefault();
    onButtonChange(e);
  });

  stage.addEventListener("pointermove", (e) => {
    if (!e.isPrimary) return;
    if (e.button !== -1) {
      onButtonChange(e);
      return;
    } // chorded press or release
    const pos = mapPoint(e, heldButtons !== 0);
    if (!pos) return;
    // Coalesce to one move per animation frame; down/up/wheel flush first to keep order.
    pendingMove = { pos, mods: modifiers(e) };
    if (!moveRaf) moveRaf = requestAnimationFrame(flushMove);
  });

  stage.addEventListener("pointercancel", releaseButtons);
  stage.addEventListener("lostpointercapture", releaseButtons);

  stage.addEventListener(
    "wheel",
    (e) => {
      if (sizing.value !== "fit" && e.altKey) return; // Pan the editor viewport using Alt + wheel.
      e.preventDefault();
      const pos = mapPoint(e, false);
      if (!pos) return;
      flushMove();
      const kx = e.deltaMode === 1 ? LINE_HEIGHT_PX : e.deltaMode === 2 ? stage.clientWidth : 1;
      const ky = e.deltaMode === 1 ? LINE_HEIGHT_PX : e.deltaMode === 2 ? stage.clientHeight : 1;
      lastPos = pos;
      send(
        pointerEvent(
          "wheel",
          pos,
          "none",
          heldButtons,
          0,
          round2(e.deltaX * kx),
          round2(e.deltaY * ky),
          modifiers(e)
        )
      );
    },
    { passive: false }
  );

  for (const type of ["mousedown", "auxclick", "contextmenu", "dragstart", "dragover", "drop"]) {
    stage.addEventListener(type, (e) => e.preventDefault());
  }

  // ---- keyboard and text --------------------------------------------------------

  function focusSink(e) {
    // Park the sink at the pointer so IME candidate windows open near where the user works.
    const r = stage.getBoundingClientRect();
    sink.style.left = Math.max(0, e.clientX - r.left) + "px";
    sink.style.top = Math.max(0, e.clientY - r.top) + "px";
    if (document.activeElement !== sink) sink.focus({ preventScroll: true });
  }

  stage.addEventListener("focus", (e) => {
    if (e.target === stage) sink.focus({ preventScroll: true });
  });

  function keyId(e) {
    return e.code || "key:" + e.key;
  }

  function isPasteChord(e) {
    return (
      ((e.ctrlKey || e.metaKey) && !e.altKey && lower(e.key) === "v") ||
      (e.shiftKey && e.key === "Insert")
    );
  }

  // True when the browser should be allowed to insert the keystroke into the sink.
  function producesText(e) {
    if (e.key === "Dead") return true;
    if (Array.from(e.key).length !== 1) return false; // named keys: Enter, Tab, ArrowLeft...
    const altGraph = e.getModifierState("AltGraph");
    if ((e.ctrlKey || e.metaKey) && !altGraph) return false;
    if (e.altKey && !altGraph && !IS_MAC) return false; // macOS Option composes characters
    return true;
  }

  function sendKeyUp(id, k, mods) {
    heldKeys.delete(id);
    send({ kind: "key", action: "up", key: k.key, code: k.code, modifiers: mods });
  }

  function releaseKeys() {
    for (const [id, k] of heldKeys) sendKeyUp(id, k, 0);
  }

  stage.addEventListener("keydown", (e) => {
    if (composing || e.isComposing || e.keyCode === 229) return; // IME owns this keystroke
    if (HOST_SHORTCUTS.some((match) => match(e))) return; // VS Code handles it
    if (isPasteChord(e)) return; // the host delivers a 'paste' event to the sink
    e.stopPropagation(); // keep VS Code keybindings away from keys meant for the panel
    if (!producesText(e)) e.preventDefault(); // no reload, find, focus traversal, scrolling...
    if (NO_KEY_EVENT.has(e.key)) return;
    const k = { key: e.key, code: e.code };
    heldKeys.set(keyId(e), k);
    send({ kind: "key", action: "down", key: k.key, code: k.code, modifiers: modifiers(e) });
  });

  stage.addEventListener("keyup", (e) => {
    const id = keyId(e);
    const k = heldKeys.get(id);
    if (!k) return; // never reported down: IME, host shortcut or paste chord
    e.stopPropagation();
    e.preventDefault();
    const mods = modifiers(e);
    sendKeyUp(id, k, mods);
    if (IS_MAC && e.key === "Meta") {
      // macOS drops keyup for keys pressed while Command was held.
      for (const [otherId, other] of heldKeys) {
        if (!MODIFIER_KEYS.has(other.key)) sendKeyUp(otherId, other, mods);
      }
    }
  });

  function flushText() {
    const text = sink.value;
    sink.value = "";
    if (text) send({ kind: "text", text });
  }

  sink.addEventListener("compositionstart", () => {
    composing = true;
  });
  sink.addEventListener("compositionend", () => {
    composing = false;
    setTimeout(flushText, 0); // let the browser finish committing before clearing
  });
  sink.addEventListener("input", (e) => {
    if (!composing && !e.isComposing) flushText();
  });
  sink.addEventListener("paste", (e) => {
    e.preventDefault();
    const text = (e.clipboardData && e.clipboardData.getData("text/plain")) || "";
    if (text) send({ kind: "text", text: text.replace(/\r\n?/g, "\n") });
  });

  // ---- lifecycle ----------------------------------------------------------------

  function releaseAll() {
    releaseKeys();
    releaseButtons();
  }

  sink.addEventListener("blur", releaseKeys);
  window.addEventListener("blur", releaseAll);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) releaseAll();
  });

  function setStatus(message) {
    statusEl.textContent = message == null ? "" : String(message);
    statusEl.hidden = statusEl.textContent === "";
  }

  window.addEventListener("message", (ev) => {
    const msg = ev.data;
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "frame") onFrame(msg);
    else if (msg.type === "patches") {
      generation++;
      pendingFrame = null;
      painter.paint({ ...msg, generation });
    } else if (msg.type === "status") {
      generation++;
      painter.reset();
      pendingFrame = null;
      instance = null;
      releaseAll();
      const keepFrame = msg.keepFrame === true && !surface.hidden;
      statusEl.classList.toggle("retrying", keepFrame);
      if (!keepFrame) {
        surface.hidden = true;
        jpeg.removeAttribute("src");
        pixels.width = 0;
      }
      setStatus(msg.message);
    }
  });

  // ---- helpers ------------------------------------------------------------------

  function positive(v) {
    return typeof v === "number" && isFinite(v) && v > 0 ? v : 0;
  }

  function round2(v) {
    return Math.round(v * 100) / 100;
  }

  function lower(key) {
    return key.length === 1 ? key.toLowerCase() : key;
  }

  vscode.postMessage({ type: "ready" });
  reportViewport();
})();
