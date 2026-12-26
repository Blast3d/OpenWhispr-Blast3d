const path = require("node:path");
const { spawn } = require("node:child_process");

// No action queue. A timeout, cancellation or unexpected exit invalidates the
// entire snapshot and pipe. Never replay a request whose outcome is uncertain.
function createDesktopVoiceWorker({ launch = spawn, timeout = 1500, startup = 6000 } = {}) {
  let child;
  let generation = 0;
  let pending;
  let ready;
  let idle;

  function stop() {
    const current = child;
    clearTimeout(idle);
    child = ready = null;
    if (pending) {
      clearTimeout(pending.timer);
      pending.resolve({ ok: false, error: "unavailable" });
      pending = null;
    }
    current?.kill();
  }

  function wait(ms) {
    return new Promise((resolve) => {
      pending = { resolve, timer: setTimeout(stop, ms) };
    });
  }

  function start() {
    if (ready) return ready;
    const file = path
      .join(__dirname, "windows-desktop-voice.ps1")
      .replace(/([\\/])app\.asar([\\/])/i, "$1app.asar.unpacked$2");
    const exe = path.join(
      process.env.SystemRoot || "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe"
    );
    const proc = launch(
      exe,
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file],
      { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] }
    );
    child = proc;
    generation++;
    const close = () => {
      if (child === proc) stop();
    };
    proc.once("error", close);
    proc.once("exit", close);
    proc.stdin.on("error", close);
    proc.stdout.on("error", close);
    proc.stdout.setEncoding("utf8");
    let buffer = "";
    proc.stdout.on("data", (chunk) => {
      if (child !== proc) return;
      buffer += chunk;
      if (!pending || buffer.length > 262144) return close();
      if (!buffer.includes("\n")) return;
      try {
        const value = JSON.parse(buffer);
        if (typeof value?.ok !== "boolean") return close();
        clearTimeout(pending.timer);
        pending.resolve(value);
        pending = null;
        buffer = "";
        clearTimeout(idle);
        idle = setTimeout(close, 120000);
        idle.unref?.();
      } catch {
        close();
      }
    });
    ready = wait(startup);
    return ready;
  }

  async function request(payload) {
    if (!child && payload.kind === "act") return { ok: false, error: "stale" };
    const handshake = start();
    const result = await handshake;
    if (!result.ok || ready !== handshake || pending) return { ok: false, error: "unavailable" };
    clearTimeout(idle);
    const reply = wait(timeout);
    child.stdin.write(JSON.stringify(payload) + "\n");
    const stamp = generation;
    const output = await reply;
    return output.ok && payload.kind === "inspect" ? { ...output, generation: stamp } : output;
  }

  return { start, stop, request };
}

module.exports = { createDesktopVoiceWorker };
