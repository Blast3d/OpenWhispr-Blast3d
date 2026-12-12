"use strict";

const { app, nativeImage } = require("electron");
const assert = require("node:assert/strict");
const http = require("node:http");
const { setTimeout: delay } = require("node:timers/promises");
const checkClose =
  process.platform === "win32" && process.env.OPENWHISPR_TEST_CLOSE_TO_TRAY === "1";

const bounds = [90, 55, 430, 295];
const parentPage =
  '<body style="margin:0;background:#bf1726"><script>window.clicks = 0; onpointerdown = () => clicks++;</script>';
const childPage = `<body style="margin:0;background:#17ae83;min-height:200vh">
  <input style="position:absolute;left:16px;top:70px" id="edit">
  <script>
    window.hits = [];
    window.wheels = 0;
    onpointerdown = e => hits.push([e.clientX,e.clientY]);
    onwheel = () => wheels++;
  </script>`;

function pixel(image, x, y, logicalWidth = 600, logicalHeight = 420) {
  const { width, height } = image.getSize();
  const buffer = image.toBitmap();
  const row = Math.floor((y * height) / logicalHeight);
  const i = 4 * (row * width + Math.floor((x * width) / logicalWidth));
  return [buffer[i + 2], buffer[i + 1], buffer[i]];
}

async function until(check) {
  const start = Date.now();
  while (true) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() - start >= 4000) throw error;
      await delay(60);
    }
  }
}

async function readFrame(surface, viewport) {
  let timeout;
  try {
    return await Promise.race([
      viewport === undefined ? surface.frame() : surface.frame(viewport),
      new Promise((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error("Control panel frame did not settle within 3s")),
          3000
        );
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

async function exerciseDockedSizing(win, dashboards, surface, child, click) {
  const ownerBounds = win.getNormalBounds();
  const minimized = win.isMinimized();
  const contents = win.webContents;
  const zoom = 1.25;
  contents.setZoomFactor(zoom);
  await contents.insertCSS(`
    body { background: #bf1726 !important }
    @media (max-width: 550px) { body { background: #4730cc !important } }
    #pane-corner { position: fixed; right: 0; bottom: 0; width: 30px; height: 30px; background: #ffe01a }
    #pane-child { position: fixed; left: 8%; right: 12%; top: 62%; bottom: 5% }
  `);
  await contents.executeJavaScript(`
    document.body.insertAdjacentHTML('beforeend', '<div id="pane-corner"></div><div id="pane-child"></div>');
    window.cornerHits = 0;
    document.getElementById('pane-corner').onpointerdown = () => cornerHits++;
    void 0;
  `);
  let previous;
  for (const size of [{ width: 480, height: 850 }, { width: 1000, height: 450 }]) {
    const width = size.width / zoom;
    const height = size.height / zoom;
    const resized = await readFrame(surface, size);
    assert.deepEqual(
      [resized.width, resized.height],
      [width, height],
      "docked frame follows the editor dimensions at the panel zoom"
    );
    const childBounds = await until(async () => {
      const geometry = await contents.executeJavaScript(`
        (() => {
          const r = document.getElementById('pane-child').getBoundingClientRect();
          return [[innerWidth, innerHeight], [r.x, r.y, r.width, r.height]];
        })()
      `);
      assert.deepEqual(geometry[0], [width, height], "the same panel document must reflow");
      return geometry[1];
    });
    assert.equal(
      await dashboards.sync(win, { id: "orchestrator", bounds: childBounds, hidden: false, theme: "dark" }),
      true
    );
    const workspace = dashboards.getDockedView(win);
    assert.ok(workspace, "the native dashboard fits inside the editor viewport");
    const inputRect = await child.executeJavaScript(`
      (() => {
        edit.value = '';
        scrollTo(0, 0);
        const r = edit.getBoundingClientRect();
        return [r.left + 12, r.top + 8];
      })()
    `);
    const inputX = (workspace.bounds.x + inputRect[0] * workspace.zoom) / zoom;
    const inputY = (workspace.bounds.y + inputRect[1] * workspace.zoom) / zoom;
    const sampleX = (workspace.bounds.x + 8) / zoom;
    const sampleY = (workspace.bounds.y + 8) / zoom;
    const narrow = size.width === 480;
    if (narrow) assert.ok(workspace.bounds.y > ownerBounds.height, "tall panel draws below the desktop window");
    const frame = await until(async () => {
      const next = await readFrame(surface);
      const image = nativeImage.createFromBuffer(Buffer.from(next.data, "base64"));
      const sample = (x, y) => pixel(image, x, y, width, height);
      const [red, , blue] = sample(8, 8);
      assert.ok(narrow ? blue > red + 60 : red > blue + 60, "captured parent reflects its CSS breakpoint");
      const [r, g, b] = sample(width - 8, height - 8);
      assert.ok(r > 190 && g > 160 && b < 100, "captured parent includes its bottom-right corner");
      const [childRed, childGreen] = sample(sampleX, sampleY);
      assert.ok(childGreen > childRed + 60, "child image occupies its reflowed bounds");
      return next;
    });
    if (previous) assert.notEqual(frame.instance, previous);
    previous = frame.instance;
    const before = await contents.executeJavaScript("cornerHits");
    await click(frame.instance, width - 8, height - 8);
    assert.equal(await contents.executeJavaScript("cornerHits"), before + 1);
    await click(frame.instance, inputX, inputY);
    await surface.input({ instance: frame.instance, event: { kind: "text", text: "resized" } });
    assert.equal(await child.executeJavaScript("edit.value"), "resized");
    assert.deepEqual(win.getNormalBounds(), ownerBounds);
    assert.equal(win.isVisible(), false);
    assert.equal(win.isMinimized(), minimized);
    assert.equal(win.isFocused(), false);
  }
  const restored = await readFrame(surface, null);
  assert.deepEqual([restored.width, restored.height], [600 / zoom, 420 / zoom]);
  await until(async () => {
    assert.deepEqual(await contents.executeJavaScript("[innerWidth, innerHeight]"), [600 / zoom, 420 / zoom]);
  });
}

async function exercise() {
  const WindowManager = require("../../src/helpers/windowManager");
  const WorkspaceDashboards = require("../../src/helpers/workspaceDashboards");
  const { ControlPanelSurface } = require("../../src/helpers/controlPanelSurface");
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "text/html");
    if (req.url.startsWith("/panel?")) return res.end(parentPage);
    res.end(req.url === "/tasks" ? childPage.replace("#17ae83", "#e4b816") : childPage);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  const panelUrl = origin + "/panel?panel=true";
  const manager = new WindowManager();
  manager.loadControlPanel = () => {
    manager.controlPanelWindow.setContentSize(600, 420);
    return manager.controlPanelWindow.loadURL(panelUrl);
  };
  await manager.createControlPanelWindow({ show: false });
  const win = manager.controlPanelWindow;
  const dashboards = new WorkspaceDashboards({
    windowManager: manager,
    service: { origin: async () => origin, stop: async () => {} },
  });
  manager.workspaceDashboards = dashboards;
  const surface = new ControlPanelSurface(manager, () => ({ appUrl: panelUrl }));
  const sync = (hidden, id = "orchestrator") =>
    dashboards.sync(win, { id, bounds, hidden, theme: "dark" });
  const sampleFrame = (visible) =>
    until(async () => {
      const frame = await readFrame(surface);
      const image = nativeImage.createFromBuffer(Buffer.from(frame.data, "base64"));
      const [outsideRed, outsideGreen] = pixel(image, 25, 25);
      const [insideRed, insideGreen] = pixel(image, 140, 170);
      assert(outsideRed > outsideGreen + 60, "parent chrome must remain red");
      assert(
        visible ? insideGreen > insideRed + 60 : insideRed > insideGreen + 60,
        "incorrect pixel in dashboard bounds: " + [insideRed, insideGreen]
      );
      return frame;
    });

  try {
    if (checkClose) {
      await manager.createControlPanelWindow();
      await until(() => assert.equal(win.isVisible(), true));
      await sampleFrame(false);
      win.close();
      assert.equal(win.isVisible(), false);
      await sampleFrame(false);
    }
    assert.equal(await sync(false), true);
    const child = dashboards.view.webContents;
    assert.equal(child.getBackgroundThrottling(), false);
    const frame = await sampleFrame(true);
    assert.deepEqual([frame.width, frame.height], [600, 420]);
    const send = (event) => surface.input({ instance: frame.instance, event });
    const click = async (instance, x, y) => {
      for (const [action, buttons] of [
        ["down", 1],
        ["up", 0],
      ]) {
        await surface.input({
          instance,
          event: { kind: "pointer", action, x, y, button: "left", buttons },
        });
      }
    };
    await click(frame.instance, 120, 133);
    await send({ kind: "text", text: "workspace" });
    await send({ kind: "key", action: "down", code: "Backspace", key: "Backspace" });
    await send({ kind: "key", action: "up", code: "Backspace", key: "Backspace" });
    assert.equal(await child.executeJavaScript("edit.value"), "workspac");
    assert.deepEqual(await child.executeJavaScript("hits"), [[30, 78]]);
    assert.equal(await win.webContents.executeJavaScript("clicks"), 0);
    await send({
      kind: "pointer",
      action: "wheel",
      x: 250,
      y: 210,
      button: "none",
      buttons: 0,
      dx: 0,
      dy: 75,
    });
    await until(async () => assert.ok(await child.executeJavaScript("wheels > 0 && scrollY > 0")));
    await click(frame.instance, 25, 25);
    assert.equal(await win.webContents.executeJavaScript("clicks"), 1);

    assert.equal(await sync(true), true);
    const overlay = await sampleFrame(false);
    assert.notEqual(overlay.instance, frame.instance);
    await assert.rejects(() => send({ kind: "text", text: "stale" }), { status: 409 });
    await click(overlay.instance, 140, 170);
    assert.equal(await win.webContents.executeJavaScript("clicks"), 2);
    assert.equal(await child.executeJavaScript("hits.length"), 1);
    assert.equal(await sync(false), true);
    const restored = await sampleFrame(true);
    assert.notEqual(restored.instance, overlay.instance);
    assert.equal(win.isVisible(), false);
    assert.equal(win.isFocused(), false);

    // Exercise Windows' shown-to-hidden compositor transition on a private desktop.
    if (checkClose) {
      await manager.createControlPanelWindow();
      await until(() => assert.equal(win.isVisible(), true));
      await sampleFrame(true);
      const pending = readFrame(surface);
      win.close();
      assert.equal(manager.controlPanelWindow, win);
      assert.equal(win.isVisible(), false);
      let shownAgain = false;
      win.on("show", () => {
        shownAgain = true;
      });
      await pending.catch((error) => assert.equal(error.status, 409));
      for (const shade of [110, 220]) {
        await win.webContents.executeJavaScript(
          `document.body.style.background = 'rgb(0,0,${shade})'`
        );
        await child.executeJavaScript(
          `document.body.style.background = 'rgb(${shade},${shade},0)'`
        );
        const updated = await until(async () => {
          const next = await readFrame(surface);
          const image = nativeImage.createFromBuffer(Buffer.from(next.data, "base64"));
          const outer = pixel(image, 25, 25);
          const inner = pixel(image, 140, 170);
          assert.ok(
            Math.abs(outer[2] - shade) < 25 && outer[2] > outer[0] + 65,
            "hidden panel must repaint: " + outer
          );
          assert.ok(
            Math.abs(inner[1] - shade) < 25 && inner[2] < 30,
            "hidden Workspace must repaint: " + inner
          );
          return next;
        });
        await click(updated.instance, shade, 230);
        assert.deepEqual(await child.executeJavaScript("hits.at(-1)"), [shade - bounds[0], 175]);
      }
      assert.equal(shownAgain, false);
      assert.equal(win.isVisible(), false);
      assert.equal(win.isFocused(), false);
      await manager.createControlPanelWindow();
      await until(() => {
        assert.equal(win.isVisible(), true);
        assert.ok(win.contentView.children.includes(dashboards.view));
      });
      assert.equal(dashboards.view.webContents, child);
      assert.equal(await child.executeJavaScript("edit.value"), "workspac");
      assert.deepEqual(await child.executeJavaScript("hits.at(-1)"), [130, 175]);
      await win.webContents.executeJavaScript("document.body.style.background = '#bf1726'");
      await child.executeJavaScript("document.body.style.background = '#17ae83'");
      await sampleFrame(true);
      win.close();
      assert.equal(win.isVisible(), false);
      shownAgain = false;
      assert.equal(await sync(false, "tasks"), true);
      const tasks = await until(async () => {
        const next = await readFrame(surface);
        const image = nativeImage.createFromBuffer(Buffer.from(next.data, "base64"));
        const [red, green, blue] = pixel(image, 140, 170);
        assert.ok(red > 170 && green > 140 && blue < 75, "new dashboard must paint after close");
        return next;
      });
      await click(tasks.instance, 120, 133);
      await surface.input({ instance: tasks.instance, event: { kind: "text", text: "tasks" } });
      assert.deepEqual(await child.executeJavaScript("[location.pathname, edit.value]"), [
        "/tasks",
        "tasks",
      ]);
      assert.equal(shownAgain, false);
      assert.equal(win.isVisible(), false);
      assert.equal(win.isFocused(), false);
      assert.equal(await sync(false), true);
    }

    // Opt in on a private Windows desktop. Minimizing a native window changes
    // shell state and can disturb a developer's active desktop during normal tests.
    if (process.platform === "win32" && process.env.OPENWHISPR_TEST_MINIMIZED_WINDOW === "1") {
      win.minimize();
      await until(() => {
        assert.equal(win.isMinimized(), true);
        assert.deepEqual(win.getContentSize(), [0, 0]);
      });
      assert.equal(await sync(false), true);
      const minimized = await sampleFrame(true);
      assert.deepEqual([minimized.width, minimized.height], [600, 420]);
      await click(minimized.instance, 230, 230);
      assert.deepEqual(await child.executeJavaScript("hits.at(-1)"), [140, 175]);
      assert.equal(win.isMinimized(), true);
      assert.equal(win.isFocused(), false);
    }
    await exerciseDockedSizing(win, dashboards, surface, child, click);

    // A full panel reload can skip React cleanup and land on Mission Control.
    // An in-page change must keep the current dashboard and its form state.
    win.webContents.setZoomFactor(1);
    await win.webContents.executeJavaScript("location.hash = 'workspace'; void 0");
    assert.equal(dashboards.view.webContents, child);
    await win.webContents.loadURL(panelUrl);
    assert.equal(dashboards.view, null, "old Workspace must not cover the new Home document");
    assert.equal(dashboards.getDockedView(win), null);
    await sampleFrame(false);

    // A first request may still be waiting for the viewer, with no child yet.
    let release;
    dashboards.service.origin = () => new Promise((resolve) => { release = resolve; });
    const connecting = sync(false);
    await win.webContents.loadURL(panelUrl);
    release(origin);
    await connecting;
    assert.equal(dashboards.view, null, "a late viewer must not attach over Home");
    await sampleFrame(false);
  } finally {
    surface.dispose();
    await dashboards.stop();
    win.destroy();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

function fail(error) {
  console.error(error);
  app.exit(1);
}

process.on("uncaughtException", fail);
process.on("unhandledRejection", fail);
app
  .whenReady()
  .then(exercise)
  .then(() => app.exit(0), fail);
