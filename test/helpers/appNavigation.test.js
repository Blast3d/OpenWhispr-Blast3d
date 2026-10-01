const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { pathToFileURL } = require("node:url");
const { isTrustedAppNavigation } = require("../../src/helpers/appNavigation");
const { isExternalBrowserUrl } = require("../../src/helpers/navigationGuard");

const appFilePath = path.resolve("fixture app #1", "src", "dist", "index.html");
const appFileUrl = pathToFileURL(appFilePath).href;

test("development navigation allows only the same app document with query/hash routes", () => {
  const options = { appUrl: "http://localhost:5183/?panel=true" };
  for (const target of [
    "http://localhost:5183/",
    "http://localhost:5183/?panel=true&settings=audio",
    "http://localhost:5183/?panel=true#notes",
  ]) assert.equal(isTrustedAppNavigation(target, options), true, target);

  for (const target of [
    "http://localhost:51830/?panel=true",
    "http://localhost.example.com:5183/?panel=true",
    "http://localhost:5183@evil.example/?panel=true",
    "http://user:password@localhost:5183/?panel=true",
    "https://localhost:5183/?panel=true",
    "http://localhost:5183/other.html?panel=true",
    "http://localhost:5183/index.html?panel=true",
    "file:///C:/Downloads/untrusted.html",
    "devtools://devtools/bundled/inspector.html",
    "data:text/html,<script>attack()</script>",
    "javascript:alert(1)",
    "not a URL",
  ]) assert.equal(isTrustedAppNavigation(target, options), false, target);
});

test("packaged navigation handles a null development URL and reserved path characters", () => {
  const options = { appUrl: null, appFilePath };
  for (const target of [appFileUrl, `${appFileUrl}?panel=true`, `${appFileUrl}?panel=true#notes`])
    assert.equal(isTrustedAppNavigation(target, options), true, target);

  for (const target of [
    pathToFileURL(path.join(path.dirname(appFilePath), "untrusted.html")).href,
    `${appFileUrl}.untrusted`,
    `${appFileUrl}/untrusted.html`,
    `${appFileUrl.replace("file://", "file://other-host")}?panel=true`,
    "https://example.com/index.html",
    "about:blank",
  ]) assert.equal(isTrustedAppNavigation(target, options), false, target);
});

test("missing or malformed trusted document fails closed", () => {
  for (const options of [{}, { appUrl: "invalid" }, { appUrl: "data:text/html,app" }])
    assert.equal(isTrustedAppNavigation(appFileUrl, options), false);
});

function navigationHarness(options) {
  const source = fs.readFileSync(path.join(__dirname, "../../src/helpers/windowManager.js"), "utf8");
  const start = source.indexOf('    this.controlPanelWindow.webContents.on("will-navigate"');
  const end = source.indexOf('    this.controlPanelWindow.webContents.on("did-create-window"', start);
  assert.ok(start >= 0 && end > start, "control panel navigation seam exists");
  let navigate;
  let openWindow;
  const external = [];
  vm.runInNewContext(source.slice(start, end), {
    controlPanelWindow: { webContents: {
      on: (_event, callback) => { navigate = callback; },
      setWindowOpenHandler: (callback) => { openWindow = callback; },
    } },
    DevServerManager: {
      getAppUrl: () => options.appUrl ?? null,
      getAppFilePath: () => options.appFilePath ? { path: options.appFilePath } : null,
    },
    isTrustedAppNavigation,
    isExternalBrowserUrl,
    debugLogger: { debug() {} },
    openExternalUrl: (url) => external.push(url),
  });
  return {
    external,
    navigate(url) {
      let prevented = false;
      navigate({ preventDefault() { prevented = true; } }, url);
      return prevented;
    },
    openWindow,
  };
}

test("control panel blocks foreign documents and keeps external links outside its window", () => {
  for (const options of [{ appUrl: "http://localhost:5183/?panel=true" }, { appFilePath }]) {
    const h = navigationHarness(options);
    const appUrl = options.appUrl || appFileUrl;
    assert.equal(h.navigate(`${appUrl}#settings`), false);
    assert.deepEqual(h.external, []);
    assert.equal(h.navigate("file:///C:/Downloads/untrusted.html"), true);
    assert.deepEqual(h.external, [], "untrusted local files stay blocked");
    assert.equal(h.navigate("https://example.com/help"), true);
    assert.equal(h.external.at(-1), "https://example.com/help");
    assert.equal(h.openWindow({ url: "https://example.com/new" }).action, "deny");
    assert.equal(h.external.at(-1), "https://example.com/new");
  }
});
