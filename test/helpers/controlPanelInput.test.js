"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizePanelInput } = require("../../src/helpers/controlPanelInput");

const width = 1280,
  height = 720;
const pointer = (fields = {}) => ({
  kind: "pointer",
  x: 24,
  y: 48,
  action: "move",
  button: "none",
  buttons: 0,
  ...fields,
});
const key = (fields = {}) => ({ kind: "key", action: "down", key: "a", code: "KeyA", ...fields });
const translate = (event) => normalizePanelInput(event, width, height);
const reject = (event) => assert.throws(() => translate(event), RangeError);

test("press, release, drag and multi-click match the webview's mouse button masks", () => {
  for (const [button, mask] of [
    ["left", 1],
    ["middle", 4],
    ["right", 2],
  ]) {
    for (const [action, type, buttons] of [
      ["down", "mousePressed", mask],
      ["up", "mouseReleased", 0],
    ]) {
      for (const count of [undefined, 1, 2, 3]) {
        const event = pointer({ action, button, buttons, clickCount: count, modifiers: 3 });
        assert.deepEqual(translate(event), {
          method: "Input.dispatchMouseEvent",
          params: {
            type,
            x: 24,
            y: 48,
            button,
            buttons,
            clickCount: count ?? 1,
            modifiers: 3,
          },
        });
      }
    }
    assert.equal(translate(pointer({ button, buttons: mask })).params.clickCount, 0);
  }
  assert.equal(translate(pointer({ action: "up", button: "right", buttons: 1 })).params.buttons, 1);
});

test("wheel delta signs, modifiers and viewport coordinates survive normalization", () => {
  for (const [dx, dy] of [
    [-40, 120],
    [40, -120],
  ]) {
    const out = translate(pointer({ action: "wheel", dx, dy, modifiers: 8 }));
    assert.equal(out.method, "Input.dispatchMouseEvent");
    assert.deepEqual(out.params, {
      type: "mouseWheel",
      x: 24,
      y: 48,
      button: "none",
      buttons: 0,
      clickCount: 0,
      modifiers: 8,
      deltaX: dx,
      deltaY: dy,
    });
  }
  for (const [x, y] of [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 0.1, height - 0.1],
  ]) {
    assert.deepEqual(
      [translate(pointer({ x, y })).params.x, translate(pointer({ x, y })).params.y],
      [x, y]
    );
  }
  for (const fields of [{ x: -1 }, { x: width }, { y: -1 }, { y: height }, { x: "0" }])
    reject(pointer(fields));
  for (const bad of [NaN, Infinity, -Infinity]) {
    for (const fields of [
      { x: bad },
      { y: bad },
      { buttons: bad },
      { modifiers: bad },
      { action: "wheel", dx: bad, dy: 0 },
      { action: "wheel", dx: 0, dy: bad },
    ])
      reject(pointer(fields));
  }
});

test("key events keep physical codes and platform editing shortcuts, with text only on Enter down", () => {
  const shortcut = process.platform === "darwin" ? 4 : 2;
  for (const [ch, command] of [
    ["a", "selectAll"],
    ["c", "copy"],
    ["x", "cut"],
  ]) {
    const code = "Key" + ch.toUpperCase();
    const out = translate(key({ key: ch, code, modifiers: shortcut, commands: ["ignoreMe"] }));
    assert.equal(out.method, "Input.dispatchKeyEvent");
    assert.deepEqual(out.params, {
      type: "rawKeyDown",
      key: ch,
      code,
      modifiers: shortcut,
      windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0),
      commands: [command],
    });
    assert.equal(
      translate(key({ key: ch, code, action: "up", modifiers: shortcut })).params.commands,
      undefined
    );
  }
  for (const [code, vk] of [
    ["KeyZ", 90],
    ["Digit7", 55],
    ["Tab", 9],
    ["Backspace", 8],
  ]) {
    assert.equal(translate(key({ code, modifiers: 8 })).params.windowsVirtualKeyCode, vk);
  }
  for (const code of ["Enter", "NumpadEnter"]) {
    for (const modifiers of [0, 8]) {
      const down = translate(key({ key: "Enter", code, modifiers })).params;
      assert.equal(down.type, "keyDown");
      assert.equal(down.text, "\r");
    }
    assert.equal(translate(key({ key: "Enter", code, action: "up" })).params.text, undefined);
    assert.equal(translate(key({ key: "Enter", code, modifiers: 2 })).params.text, undefined);
  }
  assert.equal(
    translate(key({ key: "V", code: "KeyV", modifiers: shortcut })).params.commands,
    undefined
  );
});

test("committed text preserves exact Unicode and limits one message to 16384 UTF-16 code units", () => {
  for (const text of ["café", "e\u0301", "你好", "こんにちは", "한글", "🙂".repeat(8192)]) {
    assert.deepEqual(translate({ kind: "text", text }), {
      method: "Input.insertText",
      params: { text },
    });
  }
  for (const text of ["", "x".repeat(16385), "x".repeat(1024 * 1024), 1, false, ["text"]]) {
    reject({ kind: "text", text });
  }
});

test("invalid geometry, gesture combinations, aliases and caller-supplied protocol methods fail", () => {
  for (const bad of [0, -1, NaN, Infinity, undefined, null, "1280", 3.5]) {
    assert.throws(() => normalizePanelInput(pointer(), bad, height), RangeError);
    assert.throws(() => normalizePanelInput(key(), width, bad), RangeError);
  }
  for (const fields of [
    { action: "down", button: "none" },
    { action: "down", button: "left", buttons: 2 },
    { action: "down", button: "left", buttons: 1, clickCount: 0 },
    { action: "up", button: "left", buttons: 1 },
    { button: "left", buttons: 2 },
    { button: "none", buttons: 1 },
    { buttons: 8 },
    { buttons: "1" },
    { clickCount: 1 },
    { action: "wheel", button: "left", buttons: 1, dx: 0, dy: 1 },
    { action: "wheel", dx: undefined, dy: 1 },
    { action: "wheel", dx: 65536, dy: 1 },
    { action: "down", button: "back", buttons: 8 },
    { action: "dblclick" },
    { action: "constructor" },
    { action: "__proto__" },
    { modifiers: 16 },
  ])
    reject(pointer(fields));
  for (const event of [
    null,
    undefined,
    1,
    [],
    "pointer",
    { kind: "Runtime.evaluate" },
    { kind: "Input.insertText" },
    { kind: "mouse" },
    { kind: "text", action: "insert", text: "hi" },
    key({ action: "rawKeyDown" }),
    key({ key: "" }),
    key({ code: "" }),
    key({ code: "Key A" }),
    key({ key: 65 }),
    key({ modifiers: NaN }),
  ])
    reject(event);
});
