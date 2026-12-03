"use strict";

const buttonBits = new Map([
  ["none", 0],
  ["left", 1],
  ["middle", 4],
  ["right", 2],
]);
const editCommands = new Map([
  ["a", "selectAll"],
  ["c", "copy"],
  ["x", "cut"],
]);
const pointerActions = new Map([
  ["down", "mousePressed"],
  ["up", "mouseReleased"],
  ["move", "mouseMoved"],
  ["wheel", "mouseWheel"],
]);
const keyCodes = new Map(
  Object.entries({
    Backspace: 8,
    Tab: 9,
    Enter: 13,
    NumpadEnter: 13,
    ShiftLeft: 16,
    ShiftRight: 16,
    ControlLeft: 17,
    ControlRight: 17,
    AltLeft: 18,
    AltRight: 18,
    Escape: 27,
    Space: 32,
    PageUp: 33,
    PageDown: 34,
    End: 35,
    Home: 36,
    ArrowLeft: 37,
    ArrowUp: 38,
    ArrowRight: 39,
    ArrowDown: 40,
    Insert: 45,
    Delete: 46,
    MetaLeft: 91,
    MetaRight: 92,
  })
);

function invalid() {
  throw new RangeError("Invalid control panel input.");
}
function integer(value, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) invalid();
  return value;
}

function virtualKey(code) {
  if (/^Key[A-Z]$/.test(code)) return code.charCodeAt(3);
  if (/^Digit[0-9]$/.test(code)) return code.charCodeAt(5);
  return keyCodes.get(code) || 0;
}

function normalizePanelInput(event, width, height) {
  if (
    !event ||
    typeof event !== "object" ||
    Array.isArray(event) ||
    !Number.isSafeInteger(width) ||
    width < 1 ||
    !Number.isSafeInteger(height) ||
    height < 1
  )
    invalid();
  if (event.kind === "text") {
    if (
      event.action !== undefined ||
      typeof event.text !== "string" ||
      !event.text.length ||
      event.text.length > 16384
    )
      invalid();
    return { method: "Input.insertText", params: { text: event.text } };
  }
  const modifiers = integer(event.modifiers ?? 0, 0, 15);
  if (event.kind === "key") {
    const { action, key, code } = event;
    if (
      !["down", "up"].includes(action) ||
      typeof key !== "string" ||
      !key ||
      key.length > 48 ||
      typeof code !== "string" ||
      !/^[A-Za-z0-9]{1,48}$/.test(code)
    )
      invalid();
    const params = {
      type: action === "down" ? "rawKeyDown" : "keyUp",
      key,
      code,
      modifiers,
      windowsVirtualKeyCode: virtualKey(code),
    };
    if (action === "down") {
      // Blink handles Enter according to the focused element (button, form or multiline editor).
      // Ordinary character text arrives separately from the webview's IME/paste input sink.
      if (key === "Enter" && ["Enter", "NumpadEnter"].includes(code) && !(modifiers & 7)) {
        params.type = "keyDown";
        params.text = "\r";
        params.unmodifiedText = "\r";
      }
      if (modifiers === (process.platform === "darwin" ? 4 : 2)) {
        const command = editCommands.get(key.toLowerCase());
        if (command) params.commands = [command];
      }
    }
    return { method: "Input.dispatchKeyEvent", params };
  }
  const { x, y, button } = event;
  if (
    event.kind !== "pointer" ||
    !pointerActions.has(event.action) ||
    !buttonBits.has(button) ||
    !Number.isFinite(x) ||
    x < 0 ||
    x >= width ||
    !Number.isFinite(y) ||
    y < 0 ||
    y >= height
  )
    invalid();
  const buttons = integer(event.buttons, 0, 7);
  const bit = buttonBits.get(button);
  const change = event.action === "down" || event.action === "up";
  if (change && (!bit || Boolean(buttons & bit) !== (event.action === "down"))) invalid();
  if (event.action === "move" && (bit ? !(buttons & bit) : buttons !== 0)) invalid();
  if (event.action === "wheel" && bit) invalid();
  const clickCount = change
    ? integer(event.clickCount ?? 1, 1, 3)
    : integer(event.clickCount ?? 0, 0, 0);
  const params = {
    type: pointerActions.get(event.action),
    x,
    y,
    button,
    modifiers,
    buttons,
    clickCount,
  };
  if (event.action === "wheel") {
    if (![event.dx, event.dy].every((value) => Number.isFinite(value) && Math.abs(value) <= 65535))
      invalid();
    params.deltaX = event.dx;
    params.deltaY = event.dy;
  }
  return { method: "Input.dispatchMouseEvent", params };
}

module.exports = { normalizePanelInput };
