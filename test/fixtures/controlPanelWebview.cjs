"use strict";

const { app, BrowserWindow, nativeImage } = require("electron");
const assert = require("node:assert/strict");
const path = require("node:path");
const { ControlPanelTab } = require("../../tools/vscode-voice-visualizer/src/controlPanelTab");
const { checkActualSize } = require("./controlPanelSizing.cjs");

function webviewHtml(savedState) {
  const subscribe = () => ({ dispose() {} });
  const panel = { webview: { onDidReceiveMessage: subscribe }, onDidChangeViewState: subscribe };
  const extension = path.resolve(__dirname, "../../tools/vscode-voice-visualizer");
  new ControlPanelTab(panel, extension, () => "fixture/visualizer-link.json", class {});
  const html = panel.webview.html;
  const [script] = html.match(/<script nonce="[^"]+">/);
  const stub = `${script}
    window.testMessages = [];
    window.acquireVsCodeApi = () => ({
      getState: () => (${JSON.stringify(savedState)}), setState: state => { window.savedState = state },
      postMessage: message => window.testMessages.push(message)
    });
  </script>`;
  // VS Code's base webview stylesheet constrains both axes of images. Its height
  // rule previously compressed the native frame and removed vertical scrolling.
  return html
    .replace(
      /(<style nonce="[^"]+">)/,
      "$1img{max-width:100%;max-height:100%}#stage::-webkit-scrollbar{width:15px;height:15px}"
    )
    .replace(script, stub + script);
}

async function exercise(checkSize, data) {
  const stage = document.getElementById("stage");
  const image = document.getElementById("surface");
  const status = document.getElementById("status");
  const sizing = document.getElementById("sizing");
  const paint = () =>
    new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  async function show(instance, width = 3440, height = 1392) {
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { type: "frame", instance, width, height, data },
      })
    );
    await paint();
    while (!image.naturalWidth || image.hidden || !status.hidden) await paint();
  }
  function hover() {
    const box = stage.getBoundingClientRect();
    stage.dispatchEvent(
      new PointerEvent("pointermove", {
        isPrimary: true,
        button: -1,
        clientX: box.x + stage.clientWidth / 2,
        clientY: box.y + stage.clientHeight / 2,
      })
    );
  }

  await show("first");
  const layout = await checkSize({ stage, image, sizing }, { width: 3440, height: 1392 });
  const first = window.testMessages.filter((m) => m.type === "input").at(-1);
  sizing.value = "fill";
  sizing.dispatchEvent(new Event("change"));
  const viewports = () => window.testMessages.filter((m) => m.type === "viewport");
  const beforeResize = viewports().length;
  document.body.style.width = "741px";
  document.body.style.height = "623px";
  await paint();
  const viewport = viewports().at(-1);
  if (
    viewport.width !== stage.offsetWidth ||
    viewport.height !== stage.offsetHeight ||
    viewport.mode !== "fill" ||
    viewports().length !== beforeResize + 1
  ) {
    throw new Error("Resize must report the new outer stage dimensions exactly once");
  }
  stage.scrollLeft = stage.scrollWidth;
  const panned = stage.scrollLeft;
  await show("first");
  if (!panned || stage.scrollLeft !== panned) throw new Error("A new frame reset the pan position");
  hover();
  await paint();
  const hit = window.testMessages.filter((m) => m.type === "input").at(-1).event;
  const painted = image.getBoundingClientRect();
  const centerX = stage.getBoundingClientRect().x + stage.clientWidth / 2;
  const expectedX = ((centerX - painted.x) * 3440) / painted.width;
  if (Math.abs(hit.x - expectedX) > 2) throw new Error("Panned click coordinates shifted");
  await show("tall", 800, 2000);
  const tall = image.getBoundingClientRect();
  if (
    stage.offsetWidth - stage.clientWidth !== 15 ||
    stage.scrollWidth !== stage.clientWidth ||
    Math.abs(tall.width - stage.clientWidth) > 1 ||
    tall.height < stage.clientHeight
  ) {
    throw new Error("Tall frame must fill the visible width with a single vertical scrollbar");
  }
  stage.scrollTop = stage.scrollHeight;
  if (Math.abs(image.getBoundingClientRect().bottom - stage.getBoundingClientRect().bottom) > 1) {
    throw new Error("Could not pan to the bottom of a tall frame");
  }
  await show("reflowed", viewport.width, viewport.height);
  const resized = image.getBoundingClientRect();
  if (
    Math.abs(resized.width - viewport.width) > 1 ||
    Math.abs(resized.height - viewport.height) > 1 ||
    stage.scrollWidth !== stage.clientWidth ||
    stage.scrollHeight !== stage.clientHeight ||
    viewports().length !== beforeResize + 1
  ) {
    throw new Error(
      "Matching frame must use the full viewport without scrollbars or resize feedback"
    );
  }
  const source = image.src;
  window.dispatchEvent(
    new MessageEvent("message", {
      data: { type: "status", keepFrame: true, message: "Reconnecting" },
    })
  );
  const paused = !image.hidden && image.src === source && !status.hidden;
  const pausedCount = window.testMessages.length;
  hover();
  await paint();
  const pausedInputIgnored = pausedCount === window.testMessages.length;
  await show("first");
  hover();
  await paint();
  const resumed = window.testMessages.length > pausedCount && status.hidden;
  window.dispatchEvent(
    new MessageEvent("message", { data: { type: "status", message: "Disconnected" } })
  );
  await paint();
  const cleared = image.hidden && !image.hasAttribute("src");
  const before = window.testMessages.length;
  hover();
  await paint();
  const ignored = before === window.testMessages.length;
  await show("second");
  hover();
  await paint();
  const latest = window.testMessages.at(-1);
  const canvas = document.getElementById("pixels");
  const patch = (x, y, w, h, color) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
    return { x, y, width: w, height: h, data: c.toDataURL().split(",")[1] };
  };
  const send = async (id, base, patches, expected = true) => {
    const packet = {
      type: "patches",
      instance: "third",
      width: viewport.width,
      height: viewport.height,
      id,
      base,
      pixelWidth: 36,
      pixelHeight: 24,
      patches,
    };
    window.dispatchEvent(new MessageEvent("message", { data: packet }));
    for (let i = 0; i < 30; ++i) {
      const ack = window.testMessages.find((m) => m.type === "painted" && m.id === id);
      if (ack?.ok === expected) return;
      await paint();
    }
    throw Error("missing or wrong acknowledgment for " + id);
  };
  await send("one", null, [patch(0, 0, 36, 24, "#112233")]);
  await send("two", "one", [patch(30, 20, 6, 4, "#ddccbb")]);
  await send("stale", "one", [patch(0, 0, 8, 8, "#000")], false);
  await send("bad", "two", [patch(0, 0, 8, 8, "#000"), patch(35, 23, 2, 2, "#000")], false);
  const rgb = (x, y) => Array.from(canvas.getContext("2d").getImageData(x, y, 1, 1).data).join();
  if (
    canvas.hidden ||
    !image.hidden ||
    rgb(0, 0) !== "17,34,51,255" ||
    rgb(35, 23) !== "221,204,187,255"
  )
    throw Error("lossless patches changed pixels outside their bounds");
  hover();
  await paint();
  const click = window.testMessages.filter((m) => m.type === "input").at(-1);
  if (click.instance !== "third" || Math.abs(click.event.x - viewport.width / 2) > 1)
    throw Error("canvas input must use the logical dimensions of the displayed frame");
  return { layout, first, paused, pausedInputIgnored, resumed, cleared, ignored, latest };
}

app
  .whenReady()
  .then(async () => {
    app.dock?.hide();
    const win = new BrowserWindow({
      width: 1398,
      height: 1190,
      useContentSize: true,
      show: false,
      webPreferences: { offscreen: true, backgroundThrottling: false },
    });
    await win.loadURL("data:text/html;charset=UTF-8," + encodeURIComponent(webviewHtml()));
    const native = nativeImage.createFromBitmap(Buffer.alloc(3440 * 1392 * 4, 128), {
      width: 3440,
      height: 1392,
    });
    const data = native.toJPEG(80).toString("base64");
    const result = await win.webContents.executeJavaScript(
      `(${exercise})(${checkActualSize},${JSON.stringify(data)})`
    );
    assert.ok(result.layout.scroll.x > 0 && result.layout.scroll.y > 0);
    assert.equal(result.first.instance, "first");
    assert.equal(result.first.event.action, "move");
    assert.ok(Math.abs(result.first.event.x - result.layout.hit.x) <= 1);
    assert.ok(Math.abs(result.first.event.y - result.layout.hit.y) <= 1);
    assert.ok(result.paused && result.pausedInputIgnored && result.resumed);
    assert.ok(result.cleared && result.ignored);
    assert.equal(result.latest.instance, "second");
    await win.loadURL(
      "data:text/html;charset=UTF-8," + encodeURIComponent(webviewHtml({ actualSize: true }))
    );
    assert.equal(
      await win.webContents.executeJavaScript("document.getElementById('sizing').value"),
      "actual"
    );
    win.destroy();
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
