const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("production history IPC receiver admits only the current control-panel main frame", async () => {
  const source = fs.readFileSync(path.join(__dirname, "../../src/helpers/ipcHandlers.js"), "utf8");
  const start = source.indexOf('    ipcMain.handle("db-get-transcription-page"');
  const end = source.indexOf('    ipcMain.handle("db-get-transcriptions"', start);
  assert.ok(start >= 0 && end > start);
  let handler;
  const calls = [];
  const contents = { mainFrame: {} };
  const win = { isDestroyed: () => false, webContents: contents };
  vm.runInNewContext(`(function() { ${source.slice(start, end)} }).call(manager)`, {
    ipcMain: {
      handle: (_name, fn) => {
        handler = fn;
      },
    },
    manager: {
      windowManager: { controlPanelWindow: win },
      databaseManager: {
        getTranscriptionPage: (options) => {
          calls.push(options);
          return "page";
        },
      },
    },
  });
  assert.equal(
    await handler({ sender: contents, senderFrame: contents.mainFrame }, { search: "%_" }),
    "page"
  );
  assert.deepEqual(calls, [{ search: "%_" }]);
  for (const event of [
    { sender: {} },
    { sender: contents, senderFrame: {} },
    { sender: contents, senderFrame: null },
  ]) {
    await assert.rejects(async () => handler(event, {}), /restricted/);
  }
  win.isDestroyed = () => true;
  await assert.rejects(
    async () => handler({ sender: contents, senderFrame: contents.mainFrame }, {}),
    /restricted/
  );
  assert.equal(calls.length, 1);
});
