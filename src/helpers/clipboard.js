const { clipboard, shell, systemPreferences } = require("electron");
const { spawn, spawnSync } = require("child_process");
const { killProcess } = require("../utils/process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const debugLogger = require("./debugLogger");
const { getLinuxSessionInfo } = require("./linuxSession");
const { buildDiscordOpenUrl } = require("./discordDesktop");
const { readWindowHandle } = require("./windowsPasteTarget");
const { missionGuard } = require("./missionPin");
const {
  QUESTION_ROUTE_TTL_MS,
  isCodexQuestionTarget,
  questionTargetSignature,
  runQuestionAutomation,
} = require("./windowsCodexQuestion");

const CACHE_TTL_MS = 30000;

// isTrustedAccessibilityClient() is a cheap synchronous syscall, so the cache
// only exists to debounce the dialog shown on denial.
const ACCESSIBILITY_CHECK_TTL_MS = 5000;

const PASTE_DELAYS = {
  darwin: 120,
  win32_fast: 10,
  win32_nircmd: 30,
  win32_pwsh: 40,
  linux: 50,
};

const RESTORE_DELAYS = {
  darwin: 450,
  win32_nircmd: 500,
  win32_pwsh: 500,
  linux: 800,
  linux_kde_wayland: 1200,
};

// How long to wait for a just-launched editor to paint its main window, and
// how long to let its webview mount before hunting for the composer.
const AUTO_SUBMIT_LAUNCH_TIMEOUT_MS = 30000;
const AUTO_SUBMIT_LAUNCH_POLL_MS = 500;
const AUTO_SUBMIT_LAUNCH_SETTLE_MS = 2500;

// Finding a paste target's window and identifying it. The fast-paste helper
// answers in milliseconds when it advertises this capability. PowerShell is the
// fallback and pays process startup on every call, so its budget has to clear a
// busy desktop: a lookup cut off early reads as "that app is not running".
const WINDOWS_LOOKUP_CAPABILITY = "window-lookup-v1";
const WINDOWS_NATIVE_LOOKUP_TIMEOUT_MS = 1500;
const WINDOWS_POWERSHELL_LOOKUP_TIMEOUT_MS = 5000;
const WINDOWS_FOCUS_FAILURE_CODES = new Set([
  "pin_changed",
  "modifier_key_down",
  "target_not_foreground",
  "root_not_found",
  "root_not_found_after_tab",
  "composer_not_found",
  "composer_focus_not_confirmed",
]);
const WINDOWS_POWERSHELL_ARGS = [
  "-NoProfile",
  "-NonInteractive",
  "-WindowStyle",
  "Hidden",
  "-ExecutionPolicy",
  "Bypass",
  "-Command",
];

const DEFAULT_AUTO_SUBMIT_EXES = [
  "code.exe",
  "cursor.exe",
  "windsurf.exe",
  "code - insiders.exe",
  "codium.exe",
];

const VS_CODE_AUTO_SUBMIT_EXES = new Set(["code.exe", "code - insiders.exe", "codium.exe"]);
// Cursor is a VS Code fork, so its agent pane is reachable with the same
// composer-focus machinery — only the tab name and the accessible-name
// patterns differ. It gets its own mode rather than reusing a VS Code one so
// those patterns never cross-match (a Cursor window has no "Codex" tab, and
// matching loosely is how text ends up pasted into a source file).
const CURSOR_AGENT_AUTO_SUBMIT_MODE = "cursor-agent-chat";
const CURSOR_AUTO_SUBMIT_EXES = new Set(["cursor.exe"]);
const VS_CODE_CHAT_AUTO_SUBMIT_MODES = new Set([
  "vscode-codex-chat",
  "vscode-claude-code",
  "vscode-antigravity",
  CURSOR_AGENT_AUTO_SUBMIT_MODE,
]);

const VS_CODE_CHAT_MODE_LABELS = {
  "vscode-claude-code": "Claude Code",
  "vscode-antigravity": "Antigravity",
  [CURSOR_AGENT_AUTO_SUBMIT_MODE]: "Cursor",
};

function isNotepadTarget(exes) {
  return exes.length === 1 && exes[0] === "notepad.exe";
}

function isAntigravityTarget(exes) {
  return exes.length === 1 && exes[0] === "antigravity.exe";
}

function getAntigravityDefaultLaunchPath() {
  const override = String(process.env.OPENWHISPR_ANTIGRAVITY_PATH || "").trim();
  if (override) return override;
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(localAppData, "Programs", "antigravity", "Antigravity.exe");
}

function normalizeWindowsWindowHandle(value) {
  if (typeof value !== "string") return null;
  const hex = value.replace(/^0x/i, "");
  if (!/^[0-9a-f]{1,16}$/i.test(hex)) return null;
  // Native TARGET %p pads the pointer; EnumWindows emits unpadded hex. Compare
  // their exact integer identity without converting a 64-bit handle to Number.
  return hex.replace(/^0+/, "").toLowerCase() || null;
}

function normalizeVsCodeAutoSubmitMode(targetMode) {
  const mode = String(targetMode || "")
    .trim()
    .toLowerCase();
  return mode === "vscode-terminal" ? "vscode-codex-chat" : mode;
}

function isVsCodeChatAutoSubmitMode(targetMode) {
  return VS_CODE_CHAT_AUTO_SUBMIT_MODES.has(normalizeVsCodeAutoSubmitMode(targetMode));
}

function isCursorAgentAutoSubmitMode(targetMode) {
  return normalizeVsCodeAutoSubmitMode(targetMode) === CURSOR_AGENT_AUTO_SUBMIT_MODE;
}

function chatModeMatchesWindowExe(targetMode, exeName) {
  const mode = normalizeVsCodeAutoSubmitMode(targetMode);
  const exe = String(exeName || "").toLowerCase();
  if (!mode || !exe) return false;
  if (mode === CURSOR_AGENT_AUTO_SUBMIT_MODE) return CURSOR_AUTO_SUBMIT_EXES.has(exe);
  if (VS_CODE_CHAT_AUTO_SUBMIT_MODES.has(mode)) {
    return VS_CODE_AUTO_SUBMIT_EXES.has(exe);
  }
  return false;
}

function isMissionPinCurrent(target) {
  try {
    return target.missionValid() === true;
  } catch {
    return false;
  }
}

function getVsCodeChatModeLabel(targetMode) {
  return VS_CODE_CHAT_MODE_LABELS[normalizeVsCodeAutoSubmitMode(targetMode)] || "Codex";
}
// Window classes that identify terminal emulators, which expect
// Ctrl+Shift+V/C instead of Ctrl+V/C. Mirrors terminal_classes in
// resources/linux-fast-paste.c — keep the two lists in sync.
const LINUX_TERMINAL_CLASSES = [
  "konsole",
  "gnome-terminal",
  "terminal",
  "kitty",
  "alacritty",
  "terminator",
  "xterm",
  "urxvt",
  "rxvt",
  "tilix",
  "terminology",
  "wezterm",
  "foot",
  "st",
  "yakuake",
  "ghostty",
  "guake",
  "tilda",
  "hyper",
  "tabby",
  "sakura",
  "warp",
  "termius",
  "waveterm",
  "ptyxis",
  "kgx",
  "org.gnome.console",
];

// macOS reports localized app names rather than window classes, and iTerm2 has
// no entry above because it has no Linux window class. Matching it on Linux too
// is harmless — no such window class exists there.
const TERMINAL_SIGNATURES = [...LINUX_TERMINAL_CLASSES, "iterm"];

function writeClipboardInRenderer(webContents, text) {
  if (!webContents || !webContents.executeJavaScript) {
    return Promise.reject(new Error("Invalid webContents for clipboard write"));
  }
  const escaped = JSON.stringify(text);
  return webContents.executeJavaScript(`navigator.clipboard.writeText(${escaped})`);
}

class ClipboardManager {
  constructor() {
    this.accessibilityCache = { value: null, expiresAt: 0 };
    this.commandAvailabilityCache = new Map();
    this.nircmdPath = null;
    this.nircmdChecked = false;
    this.fastPastePath = null;
    this.fastPasteChecked = false;
    this.winFastPastePath = null;
    this.winFastPasteChecked = false;
    this.winLookupHelper = null;
    this.winLookupHelperChecked = false;
    this.linuxFastPastePath = null;
    this.linuxFastPasteChecked = false;
    this.portalDenied = false;
    this.portalUnavailable = false;
    this.portalTokenPasteFailed = false;
    this.portalKeysymChecked = false;
    this.portalKeysymAvailable = false;
    this.portalFailed = false;
    this.uinputTimedOut = false;
    this.xtestTimedOut = false;
    this._kwinScriptPath = null;
    this.pasteQueue = Promise.resolve();

    process.on("exit", () => {
      if (this._kwinScriptPath) {
        try {
          fs.unlinkSync(this._kwinScriptPath);
        } catch {}
      }
    });
  }

  _isWayland() {
    if (process.platform !== "linux") return false;
    const { isWayland } = getLinuxSessionInfo();
    return isWayland;
  }

  _writeClipboardWayland(text, webContents) {
    const { isKde } = getLinuxSessionInfo();

    // On KDE with XWayland, write to X11 clipboard directly because
    // wl-copy targets the Wayland clipboard which is desynced from X11
    if (isKde) {
      if (this.commandExists("xclip")) {
        try {
          const result = spawnSync("xclip", ["-selection", "clipboard"], {
            input: text,
            timeout: 200,
          });
          if (result.status === 0) {
            clipboard.writeText(text);
            return;
          }
        } catch {}
      }
      if (this.commandExists("xsel")) {
        try {
          const result = spawnSync("xsel", ["--clipboard", "--input"], {
            input: text,
            timeout: 200,
          });
          if (result.status === 0) {
            clipboard.writeText(text);
            return;
          }
        } catch {}
      }
      // Last resort: Electron's clipboard.writeText should work on XWayland
      clipboard.writeText(text);
      return;
    }

    if (this.commandExists("wl-copy")) {
      try {
        const result = spawnSync("wl-copy", ["--", text], { timeout: 50 });
        if (result.status === 0) {
          clipboard.writeText(text);
          return;
        }
      } catch {}
    }

    if (webContents && !webContents.isDestroyed()) {
      writeClipboardInRenderer(webContents, text).catch(() => {});
    }

    clipboard.writeText(text);
  }

  // PRIMARY selection (X11's "highlight to copy") is what terminals like alacritty,
  // foot, konsole, xterm, and st bind Shift+Insert to. Mirror the transcription
  // there so Shift+Insert pastes reliably regardless of which selection the
  // terminal uses. Falls through wl-copy → xclip → xsel → Electron's selection
  // target so we cover Wayland, X11, and XWayland setups.
  _writePrimarySelection(text) {
    if (process.platform !== "linux") return;

    const { isWayland } = getLinuxSessionInfo();

    if (isWayland && this.commandExists("wl-copy")) {
      try {
        const result = spawnSync("wl-copy", ["--primary", "--", text], { timeout: 50 });
        if (result.status === 0) return;
      } catch {}
    }

    if (this.commandExists("xclip")) {
      try {
        const result = spawnSync("xclip", ["-selection", "primary"], {
          input: text,
          timeout: 200,
        });
        if (result.status === 0) return;
      } catch {}
    }

    if (this.commandExists("xsel")) {
      try {
        const result = spawnSync("xsel", ["--primary", "--input"], {
          input: text,
          timeout: 200,
        });
        if (result.status === 0) return;
      } catch {}
    }

    try {
      clipboard.writeText(text, "selection");
    } catch {}
  }

  _readPrimarySelection() {
    if (process.platform !== "linux") return null;

    const { isWayland } = getLinuxSessionInfo();

    if (isWayland && this.commandExists("wl-paste")) {
      try {
        const result = spawnSync("wl-paste", ["--primary", "--no-newline"], { timeout: 200 });
        if (result.status === 0) return result.stdout.toString();
      } catch {}
    }

    if (this.commandExists("xclip")) {
      try {
        const result = spawnSync("xclip", ["-selection", "primary", "-o"], { timeout: 200 });
        if (result.status === 0) return result.stdout.toString();
      } catch {}
    }

    if (this.commandExists("xsel")) {
      try {
        const result = spawnSync("xsel", ["--primary", "--output"], { timeout: 200 });
        if (result.status === 0) return result.stdout.toString();
      } catch {}
    }

    try {
      return clipboard.readText("selection") || "";
    } catch {}
    return null;
  }

  // Accepts a Linux window class or a macOS app name.
  isTerminalSignature(signature) {
    if (!signature) return false;
    const normalized = String(signature).toLowerCase();
    return TERMINAL_SIGNATURES.some((term) => normalized.includes(term));
  }

  isLinuxTerminalWindowClass(windowClass) {
    return this.isTerminalSignature(windowClass);
  }

  // Selection capture (SelectionManager) seeds a sentinel and polls until a
  // synthetic copy replaces it. On Wayland — KDE especially — the X11 and
  // Wayland clipboards can be desynced, so write and read BOTH sides; a value
  // appearing on either side counts.
  _writeClipboardTextAll(text) {
    if (this._isWayland() && this.commandExists("wl-copy")) {
      try {
        spawnSync("wl-copy", ["--", text], { timeout: 200 });
      } catch {}
    }
    if (process.platform === "linux" && this.commandExists("xclip")) {
      try {
        spawnSync("xclip", ["-selection", "clipboard"], { input: text, timeout: 200 });
      } catch {}
    }
    if (process.platform === "linux" && this.commandExists("xsel")) {
      try {
        spawnSync("xsel", ["--clipboard", "--input"], { input: text, timeout: 200 });
      } catch {}
    }
    clipboard.writeText(text);
  }

  _readClipboardTextAll() {
    const texts = [];
    if (this._isWayland() && this.commandExists("wl-paste")) {
      try {
        const result = spawnSync("wl-paste", ["--no-newline"], { timeout: 200 });
        if (result.status === 0) texts.push(result.stdout.toString());
      } catch {}
    }
    if (process.platform === "linux" && this.commandExists("xclip")) {
      try {
        const result = spawnSync("xclip", ["-selection", "clipboard", "-o"], { timeout: 200 });
        if (result.status === 0) texts.push(result.stdout.toString());
      } catch {}
    }
    if (process.platform === "linux" && this.commandExists("xsel")) {
      try {
        const result = spawnSync("xsel", ["--clipboard", "--output"], { timeout: 200 });
        if (result.status === 0) texts.push(result.stdout.toString());
      } catch {}
    }
    try {
      texts.push(clipboard.readText());
    } catch {}
    return [...new Set(texts.filter((text) => typeof text === "string"))];
  }

  getNircmdPath() {
    if (this.nircmdChecked) {
      return this.nircmdPath;
    }

    this.nircmdChecked = true;

    if (process.platform !== "win32") {
      return null;
    }

    const possiblePaths = [
      ...(process.resourcesPath ? [path.join(process.resourcesPath, "bin", "nircmd.exe")] : []),
      path.join(__dirname, "..", "..", "resources", "bin", "nircmd.exe"),
      path.join(process.cwd(), "resources", "bin", "nircmd.exe"),
    ];

    for (const nircmdPath of possiblePaths) {
      try {
        if (fs.existsSync(nircmdPath)) {
          this.safeLog(`✅ Found nircmd.exe at: ${nircmdPath}`);
          this.nircmdPath = nircmdPath;
          return nircmdPath;
        }
      } catch {}
    }

    this.safeLog("⚠️ nircmd.exe not found, will use PowerShell fallback");
    return null;
  }

  getNircmdStatus() {
    if (process.platform !== "win32") {
      return { available: false, reason: "Not Windows" };
    }
    const nircmdPath = this.getNircmdPath();
    return {
      available: !!nircmdPath,
      path: nircmdPath,
    };
  }

  _resolveNativeBinary(binaryName, platform, cacheKeyChecked, cacheKeyPath) {
    if (this[cacheKeyChecked]) {
      return this[cacheKeyPath];
    }
    this[cacheKeyChecked] = true;

    if (process.platform !== platform) {
      return null;
    }

    const candidates = new Set([
      path.join(__dirname, "..", "..", "resources", "bin", binaryName),
      path.join(__dirname, "..", "..", "resources", binaryName),
    ]);

    if (process.resourcesPath) {
      [
        path.join(process.resourcesPath, binaryName),
        path.join(process.resourcesPath, "bin", binaryName),
        path.join(process.resourcesPath, "resources", binaryName),
        path.join(process.resourcesPath, "resources", "bin", binaryName),
        path.join(process.resourcesPath, "app.asar.unpacked", "resources", binaryName),
        path.join(process.resourcesPath, "app.asar.unpacked", "resources", "bin", binaryName),
      ].forEach((candidate) => candidates.add(candidate));
    }

    for (const candidate of candidates) {
      try {
        const stats = fs.statSync(candidate);
        if (stats.isFile()) {
          try {
            fs.accessSync(candidate, fs.constants.X_OK);
          } catch {
            fs.chmodSync(candidate, 0o755);
          }
          this[cacheKeyPath] = candidate;
          return candidate;
        }
      } catch {
        continue;
      }
    }

    return null;
  }

  resolveFastPasteBinary() {
    return this._resolveNativeBinary(
      "macos-fast-paste",
      "darwin",
      "fastPasteChecked",
      "fastPastePath"
    );
  }

  resolveWindowsFastPasteBinary() {
    return this._resolveNativeBinary(
      "windows-fast-paste.exe",
      "win32",
      "winFastPasteChecked",
      "winFastPastePath"
    );
  }

  resolveWindowsChatInputBinary() {
    // Older generic helpers can interpret an unknown flag as an unguarded paste.
    return this._resolveNativeBinary(
      "windows-fast-paste-chat.exe",
      "win32",
      "winChatInputChecked",
      "winChatInputPath"
    );
  }

  resolveLinuxFastPasteBinary() {
    return this._resolveNativeBinary(
      "linux-fast-paste",
      "linux",
      "linuxFastPasteChecked",
      "linuxFastPastePath"
    );
  }

  _isYdotoolDaemonRunning() {
    const uid = process.getuid?.();
    const socketPaths = [
      process.env.YDOTOOL_SOCKET,
      uid != null ? `/run/user/${uid}/.ydotool_socket` : null,
      "/tmp/.ydotool_socket",
    ].filter(Boolean);

    for (const socketPath of socketPaths) {
      try {
        fs.accessSync(socketPath, fs.constants.W_OK);
        // Export so spawned ydotool clients inherit this socket instead of their own default.
        process.env.YDOTOOL_SOCKET = socketPath;
        return true;
      } catch {}
    }

    try {
      return spawnSync("pidof", ["ydotoold"], { timeout: 1000 }).status === 0;
    } catch {
      return false;
    }
  }

  _isYdotoolLegacy() {
    if (this._ydotoolLegacyChecked !== undefined) return this._ydotoolLegacyChecked;
    try {
      const result = spawnSync("ydotool", ["help"], { stdio: "pipe", timeout: 2000 });
      const output = (result.stdout?.toString() || "") + (result.stderr?.toString() || "");
      // ydotool 1.0.x has 'bakers' subcommand that 0.1.x doesn't
      this._ydotoolLegacyChecked = !output.includes("bakers");
    } catch {
      this._ydotoolLegacyChecked = false;
    }
    debugLogger.debug(
      "ydotool version detection",
      { legacy: this._ydotoolLegacyChecked },
      "clipboard"
    );
    return this._ydotoolLegacyChecked;
  }

  _canAccessUinput() {
    if (process.platform !== "linux") return false;
    const now = Date.now();
    if (this._uinputCache && now < this._uinputCache.expiresAt) {
      return this._uinputCache.accessible;
    }
    let accessible = false;
    try {
      fs.accessSync("/dev/uinput", fs.constants.W_OK);
      accessible = true;
    } catch {}
    this._uinputCache = { accessible, expiresAt: now + 30000 };
    return accessible;
  }

  _getPortalTokenPath() {
    const cacheDir = path.join(
      process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"),
      "openwhispr"
    );
    return path.join(cacheDir, "portal-paste-token");
  }

  _readPortalToken() {
    try {
      return fs.readFileSync(this._getPortalTokenPath(), "utf8").trim() || null;
    } catch {
      return null;
    }
  }

  _savePortalToken(token) {
    try {
      const tokenPath = this._getPortalTokenPath();
      const dir = path.dirname(tokenPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(tokenPath, token);
    } catch (err) {
      debugLogger.warn("Failed to save portal-paste token", { error: err.message }, "clipboard");
    }
  }

  _runPortalPaste(fastPasteBinary, { shiftInsert = false, terminal = false, copy = false } = {}) {
    return new Promise((resolve, reject) => {
      const args = ["--portal"];
      if (copy) args.push("--copy");
      if (shiftInsert) args.push("--shift-insert");
      else if (terminal) args.push("--terminal");

      const restoreToken = this._readPortalToken();
      if (restoreToken) {
        args.push("--restore-token", restoreToken);
      }

      debugLogger.debug(
        "Attempting linux-fast-paste --portal (RemoteDesktop D-Bus)",
        { binary: fastPasteBinary, hasToken: !!restoreToken },
        "clipboard"
      );

      const proc = spawn(fastPasteBinary, args);
      let stdout = "";
      let stderr = "";

      proc.stdout?.on("data", (data) => {
        stdout += data.toString();
      });

      proc.stderr?.on("data", (data) => {
        stderr += data.toString();
      });

      let timedOut = false;
      // 15s only for the first grant (no token yet) so the permission dialog has
      // time. With a saved token the session is pre-approved, so fail fast instead
      // of hanging on a stale RemoteDesktop session that no longer responds (#1614).
      const timeoutMs = restoreToken ? 2500 : 15000;
      const timeoutId = setTimeout(() => {
        timedOut = true;
        killProcess(proc, "SIGKILL");
      }, timeoutMs);

      proc.on("close", (code) => {
        if (timedOut) return reject(new Error("linux-fast-paste --portal timed out"));
        clearTimeout(timeoutId);
        const newToken = stdout.trim();
        if (newToken) {
          this._savePortalToken(newToken);
        }
        if (code === 0) {
          resolve(newToken || null);
        } else if (code === 3) {
          // User explicitly clicked "Deny" in the portal dialog.
          reject(new Error("portal-denied"));
        } else if (code === 5) {
          reject(new Error("portal support not compiled in"));
        } else if (code === 6) {
          reject(new Error("portal symbolic keyboard input unavailable"));
        } else {
          reject(
            new Error(
              `linux-fast-paste --portal exited with code ${code}${stderr ? `: ${stderr.trim()}` : ""}`
            )
          );
        }
      });

      proc.on("error", (error) => {
        if (timedOut) return;
        clearTimeout(timeoutId);
        reject(error);
      });
    });
  }

  _detectKdeWindowClass() {
    if (this.commandExists("kdotool")) {
      try {
        const idResult = spawnSync("kdotool", ["getactivewindow"], { timeout: 1000 });
        if (idResult.status === 0) {
          const winId = idResult.stdout.toString().trim();
          const classResult = spawnSync("kdotool", ["getwindowclassname", winId], {
            timeout: 1000,
          });
          if (classResult.status === 0) {
            const cls = classResult.stdout.toString().toLowerCase().trim();
            if (cls) return cls;
          }
        }
      } catch {}
    }

    // Fallback (KDE 5 and 6): load a tiny script into KWin via D-Bus that
    // prints the active window's resourceClass to the journal, read it back.
    const qdbus = ["qdbus6", "qdbus"].find((cmd) => this.commandExists(cmd));
    if (qdbus) {
      const journalMarker = `OW_CLASS_${process.pid}`;
      try {
        if (!this._kwinScriptPath) {
          this._kwinScriptPath = path.join(os.tmpdir(), `kwin-active-class-${process.pid}.js`);
          fs.writeFileSync(
            this._kwinScriptPath,
            `print("${journalMarker}:" + (workspace.activeWindow ? workspace.activeWindow.resourceClass : ""))`
          );
        }
        const loadResult = spawnSync(
          qdbus,
          ["org.kde.KWin", "/Scripting", "loadScript", this._kwinScriptPath],
          { timeout: 1000, stdio: "pipe" }
        );
        if (loadResult.status === 0) {
          const scriptId = loadResult.stdout.toString().trim();
          spawnSync(qdbus, ["org.kde.KWin", `/Scripting/Script${scriptId}`, "run"], {
            timeout: 1000,
            stdio: "pipe",
          });
          // KWin script executes in the compositor; brief pause lets the journal flush.
          spawnSync("sleep", ["0.03"], { timeout: 100 });

          const baseJournalArgs = [
            // KDE 6 logs KWin output under this identifier
            "--identifier=kwin_wayland_wrapper",
            "--since=3 seconds ago",
            "-n",
            "5",
            "--no-pager",
            "-o",
            "cat",
          ];

          let windowClass = null;
          // Try user journal first; fall back to system journal when
          // /var/log/journal/ is missing and entries land there instead.
          for (const prefix of [["--user"], []]) {
            const journalResult = spawnSync("journalctl", [...prefix, ...baseJournalArgs], {
              timeout: 1000,
              stdio: "pipe",
            });
            if (journalResult.status === 0) {
              const lines = journalResult.stdout.toString().split("\n");
              for (let i = lines.length - 1; i >= 0; i--) {
                const idx = lines[i].indexOf(`${journalMarker}:`);
                if (idx !== -1) {
                  const cls = lines[i]
                    .slice(idx + journalMarker.length + 1)
                    .trim()
                    .toLowerCase();
                  if (cls) {
                    windowClass = cls;
                    break;
                  }
                }
              }
              if (windowClass) break;
            }
          }

          spawnSync(qdbus, ["org.kde.KWin", `/Scripting/Script${scriptId}`, "stop"], {
            timeout: 1000,
            stdio: "pipe",
          });

          if (windowClass) return windowClass;
        }
      } catch (err) {
        debugLogger.warn("KWin script fallback failed", { error: err?.message }, "clipboard");
      }
    }

    return null;
  }

  _detectHyprlandWindowClass() {
    if (!this.commandExists("hyprctl")) return null;
    try {
      const result = spawnSync("hyprctl", ["activewindow", "-j"], { timeout: 1000 });
      if (result.status !== 0) return null;
      const win = JSON.parse(result.stdout.toString());
      return win.class?.toLowerCase() || null;
    } catch (err) {
      debugLogger.warn("hyprctl window detection failed", { error: err?.message }, "clipboard");
      return null;
    }
  }

  _runLinuxPasteCommand(command, args, label, { expectedOutput } = {}) {
    return new Promise((resolve, reject) => {
      debugLogger.debug("Attempting Linux paste command", { command, args, label }, "clipboard");
      const proc = spawn(command, args);
      let stdout = "";
      let stderr = "";
      let timedOut = false;

      proc.stdout?.on("data", (data) => {
        stdout += data.toString();
      });

      proc.stderr?.on("data", (data) => {
        stderr += data.toString();
      });

      const timeoutId = setTimeout(() => {
        timedOut = true;
        killProcess(proc, "SIGKILL");
        reject(new Error(`${label} timed out`));
      }, 2000);

      proc.on("close", (code) => {
        if (timedOut) return;
        clearTimeout(timeoutId);
        const output = stdout.trim();
        if (code === 0 && (expectedOutput === undefined || output === expectedOutput)) {
          resolve();
        } else {
          const errorOutput = stderr.trim() || output;
          reject(
            new Error(`${label} exited with code ${code}${errorOutput ? `: ${errorOutput}` : ""}`)
          );
        }
      });

      proc.on("error", (error) => {
        if (timedOut) return;
        clearTimeout(timeoutId);
        reject(error);
      });
    });
  }

  _saveClipboard() {
    const formats = clipboard.availableFormats();
    const data = {};

    const text = clipboard.readText();
    if (text) data.text = text;

    if (formats.includes("text/html")) {
      const html = clipboard.readHTML();
      if (html) data.html = html;
    }

    if (formats.includes("text/rtf") || formats.includes("public.rtf")) {
      const rtf = clipboard.readRTF();
      if (rtf) data.rtf = rtf;
    }

    if (formats.some((f) => f.startsWith("image/"))) {
      const image = clipboard.readImage();
      if (image && !image.isEmpty()) data.image = image;
    }

    const keys = Object.keys(data);
    if (keys.length === 1 && keys[0] === "image") {
      return { type: "image", data: data.image };
    }
    if (keys.length === 1 && keys[0] === "text") {
      return { type: "text", data: data.text };
    }
    if (keys.length > 0) return { type: "formats", data };

    return { type: "text", data: text };
  }

  _restoreClipboard(original) {
    if (!original) return;
    if (original.type === "formats") {
      clipboard.write(original.data);
    } else if (original.type === "image") {
      clipboard.writeImage(original.data);
    } else {
      clipboard.writeText(original.data);
    }
    this.safeLog("🔄 Clipboard restored");
  }

  async _restoreClipboardAfterDelay(original, { delayMs, expectedText, restore } = {}) {
    if (!original) return;
    await new Promise((resolve) => setTimeout(resolve, delayMs));

    if (typeof expectedText === "string") {
      let currentText = null;
      try {
        currentText = clipboard.readText();
      } catch {}

      if (currentText !== expectedText) {
        debugLogger.debug(
          "Skipping clipboard restore because clipboard changed",
          {
            expectedLength: expectedText.length,
            currentLength: typeof currentText === "string" ? currentText.length : null,
          },
          "clipboard"
        );
        return;
      }
    }

    if (restore) {
      restore();
      return;
    }

    this._restoreClipboard(original);
  }

  safeLog(...args) {
    if (process.env.NODE_ENV === "development") {
      try {
        console.log(...args);
      } catch (error) {
        // Silently ignore EPIPE errors in logging
        if (error.code !== "EPIPE") {
          process.stderr.write(`Log error: ${error.message}\n`);
        }
      }
    }
  }

  commandExists(cmd) {
    const now = Date.now();
    const cached = this.commandAvailabilityCache.get(cmd);
    if (cached && now < cached.expiresAt) {
      return cached.exists;
    }
    try {
      const res = spawnSync("sh", ["-c", `command -v ${cmd}`], {
        stdio: "ignore",
      });
      const exists = res.status === 0;
      this.commandAvailabilityCache.set(cmd, {
        exists,
        expiresAt: now + CACHE_TTL_MS,
      });
      return exists;
    } catch {
      this.commandAvailabilityCache.set(cmd, {
        exists: false,
        expiresAt: now + CACHE_TTL_MS,
      });
      return false;
    }
  }

  async pasteText(text, options = {}) {
    return this._runClipboardOperation(
      () => this._pasteText(text, options),
      (result) => result?.restoreComplete
    );
  }

  async runClipboardOperation(operation) {
    return this._runClipboardOperation(operation);
  }

  async _runClipboardOperation(operation, completionForResult = null) {
    const previousPaste = this.pasteQueue.catch(() => {});
    let markRestoreComplete;
    const restoreGate = new Promise((resolve) => {
      markRestoreComplete = resolve;
    });

    this.pasteQueue = previousPaste.then(() => restoreGate).catch(() => {});
    await previousPaste;

    try {
      const result = await operation();
      const completion = completionForResult ? completionForResult(result) : null;
      Promise.resolve(completion).then(markRestoreComplete, markRestoreComplete);
      return result;
    } catch (error) {
      markRestoreComplete();
      throw error;
    }
  }

  async _pasteText(text, options = {}) {
    const startTime = Date.now();
    const platform = process.platform;
    let method = "unknown";
    const webContents = options.webContents;
    const allowClipboardFallback = options.allowClipboardFallback === true;

    try {
      const shouldRestore = options.restoreClipboard !== false;
      const originalClipboard = shouldRestore ? this._saveClipboard() : null;
      const originalPrimary =
        platform === "linux" && shouldRestore ? this._readPrimarySelection() : null;
      if (shouldRestore) {
        this.safeLog("💾 Saved original clipboard:", originalClipboard.type);
      }

      if (platform === "linux") {
        if (this._isWayland()) {
          this._writeClipboardWayland(text, webContents);
        } else {
          clipboard.writeText(text);
        }
        this._writePrimarySelection(text);
      } else {
        clipboard.writeText(text);
      }
      this.safeLog("📋 Text copied to clipboard:", text.substring(0, 50) + "...");

      let pasteResult = { restoreComplete: Promise.resolve() };

      if (platform === "darwin") {
        method = this.resolveFastPasteBinary() ? "cgevent" : "applescript";
        this.safeLog("🔍 Checking accessibility permissions for paste operation...");
        const hasPermissions = await this.checkAccessibilityPermissions(allowClipboardFallback);

        if (!hasPermissions) {
          this.safeLog("⚠️ No accessibility permissions - text copied to clipboard only");
          if (allowClipboardFallback) {
            this.safeLog("✅ Clipboard fallback used (manual paste required)");
            return { restoreComplete: Promise.resolve(), pasted: false };
          }
          const errorMsg =
            "Accessibility permissions required for automatic pasting. Text has been copied to clipboard - please paste manually with Cmd+V.";
          throw new Error(errorMsg);
        }

        this.safeLog("✅ Permissions granted, attempting to paste...");
        try {
          pasteResult = await this.pasteMacOS(originalClipboard, {
            ...options,
            expectedClipboardText: text,
          });
        } catch (firstError) {
          this.safeLog("⚠️ First paste attempt failed, retrying...", firstError?.message);
          clipboard.writeText(text);
          await new Promise((r) => setTimeout(r, 200));
          pasteResult = await this.pasteMacOS(originalClipboard, {
            ...options,
            expectedClipboardText: text,
          });
        }
      } else if (platform === "win32") {
        const winFastPaste = this.resolveWindowsFastPasteBinary();
        if (winFastPaste) {
          method = "sendinput";
        } else {
          const nircmdPath = this.getNircmdPath();
          method = nircmdPath ? "nircmd" : "powershell";
        }
        pasteResult = await this.pasteWindows(originalClipboard, {
          ...options,
          expectedClipboardText: text,
          targetWindow: options.targetWindow,
        });
      } else {
        pasteResult = await this.pasteLinux(originalClipboard, {
          ...options,
          originalPrimary,
          expectedClipboardText: text,
        });
        method = pasteResult?.method || "linux-tools";
      }

      this.safeLog("✅ Paste operation complete", {
        platform,
        method,
        elapsedMs: Date.now() - startTime,
        textLength: text.length,
      });
      return pasteResult || { restoreComplete: Promise.resolve() };
    } catch (error) {
      this.safeLog("❌ Paste operation failed", {
        platform,
        method,
        elapsedMs: Date.now() - startTime,
        error: error.message,
      });
      throw error;
    }
  }

  async pasteMacOS(originalClipboard, options = {}) {
    const fastPasteBinary = this.resolveFastPasteBinary();
    const useFastPaste = !!fastPasteBinary;
    const pasteDelay = options.fromStreaming ? (useFastPaste ? 15 : 50) : PASTE_DELAYS.darwin;

    return new Promise((resolve, reject) => {
      setTimeout(() => {
        const pasteProcess = useFastPaste
          ? spawn(fastPasteBinary)
          : spawn("osascript", [
              "-e",
              'tell application "System Events" to key code 9 using command down',
            ]);

        let errorOutput = "";
        let hasTimedOut = false;

        pasteProcess.stderr.on("data", (data) => {
          errorOutput += data.toString();
        });

        pasteProcess.on("close", (code) => {
          if (hasTimedOut) return;
          clearTimeout(timeoutId);
          pasteProcess.removeAllListeners();

          if (code === 0) {
            this.safeLog(`Text pasted successfully via ${useFastPaste ? "CGEvent" : "osascript"}`);
            if (originalClipboard != null) {
              resolve({
                restoreComplete: this._restoreClipboardAfterDelay(originalClipboard, {
                  delayMs: RESTORE_DELAYS.darwin,
                  expectedText: options.expectedClipboardText,
                }),
              });
            } else {
              resolve({ restoreComplete: Promise.resolve() });
            }
          } else if (useFastPaste) {
            this.safeLog(
              code === 2
                ? "CGEvent binary lacks accessibility trust, falling back to osascript"
                : `CGEvent paste failed (code ${code}), falling back to osascript`,
              { stderr: errorOutput.trim() }
            );
            this.fastPasteChecked = true;
            this.fastPastePath = null;
            this.pasteMacOSWithOsascript(originalClipboard, options).then(resolve).catch(reject);
          } else {
            this.accessibilityCache = { value: null, expiresAt: 0 };
            const stderr = errorOutput.trim();
            const errorMsg = `Paste failed (code ${code}${stderr ? `: ${stderr}` : ""}). Text is copied to clipboard - please paste manually with Cmd+V.`;
            reject(new Error(errorMsg));
          }
        });

        pasteProcess.on("error", (error) => {
          if (hasTimedOut) return;
          clearTimeout(timeoutId);
          pasteProcess.removeAllListeners();

          if (useFastPaste) {
            this.safeLog("CGEvent paste error, falling back to osascript");
            this.fastPasteChecked = true;
            this.fastPastePath = null;
            this.pasteMacOSWithOsascript(originalClipboard, options).then(resolve).catch(reject);
          } else {
            const errorMsg = `Paste command failed: ${error.message}. Text is copied to clipboard - please paste manually with Cmd+V.`;
            reject(new Error(errorMsg));
          }
        });

        const timeoutId = setTimeout(() => {
          hasTimedOut = true;
          killProcess(pasteProcess, "SIGKILL");
          pasteProcess.removeAllListeners();
          const errorMsg =
            "Paste operation timed out. Text is copied to clipboard - please paste manually with Cmd+V.";
          reject(new Error(errorMsg));
        }, 3000);
      }, pasteDelay);
    });
  }

  async pasteMacOSWithOsascript(originalClipboard, options = {}) {
    return new Promise((resolve, reject) => {
      const pasteProcess = spawn("osascript", [
        "-e",
        'tell application "System Events" to key code 9 using command down',
      ]);

      let hasTimedOut = false;

      pasteProcess.on("close", (code) => {
        if (hasTimedOut) return;
        clearTimeout(timeoutId);
        pasteProcess.removeAllListeners();

        if (code === 0) {
          this.safeLog("Text pasted successfully via osascript fallback");
          if (originalClipboard != null) {
            resolve({
              restoreComplete: this._restoreClipboardAfterDelay(originalClipboard, {
                delayMs: RESTORE_DELAYS.darwin,
                expectedText: options.expectedClipboardText,
              }),
            });
          } else {
            resolve({ restoreComplete: Promise.resolve() });
          }
        } else {
          this.accessibilityCache = { value: null, expiresAt: 0 };
          const errorMsg = `Paste failed (code ${code}). Text is copied to clipboard - please paste manually with Cmd+V.`;
          reject(new Error(errorMsg));
        }
      });

      pasteProcess.on("error", (error) => {
        if (hasTimedOut) return;
        clearTimeout(timeoutId);
        pasteProcess.removeAllListeners();
        const errorMsg = `Paste command failed: ${error.message}. Text is copied to clipboard - please paste manually with Cmd+V.`;
        reject(new Error(errorMsg));
      });

      const timeoutId = setTimeout(() => {
        hasTimedOut = true;
        killProcess(pasteProcess, "SIGKILL");
        pasteProcess.removeAllListeners();
        reject(
          new Error(
            "Paste operation timed out. Text is copied to clipboard - please paste manually with Cmd+V."
          )
        );
      }, 3000);
    });
  }

  async pasteWindows(originalClipboard, options = {}) {
    if (
      options.questionAnswer &&
      (!this.hasWindowsCodexQuestionRoute() || this.codexQuestionRoute !== options.questionRoute)
    ) {
      throw new Error(
        "Question selection changed while your dictation was waiting. Your text is on the clipboard. Say Clanker answer question to retry."
      );
    }
    if (this.hasWindowsCodexQuestionRoute()) {
      return this._pasteWindowsCodexQuestion(originalClipboard, options);
    }
    const fastPastePath = this.resolveWindowsFastPasteBinary();
    let shouldAutoSubmit = await this._shouldAutoSubmitWindowsTarget(options.targetWindow, options);
    const targetMode = normalizeVsCodeAutoSubmitMode(shouldAutoSubmit?.targetMode);
    const windowExe = (shouldAutoSubmit?.exeName || "").toLowerCase();
    const configuredExes = this._getConfiguredWindowsAutoSubmitTargetExes();
    if (isNotepadTarget(configuredExes) && windowExe !== "notepad.exe") {
      throw new Error("Notepad is unavailable. Your text is on the clipboard.");
    }
    if (isAntigravityTarget(configuredExes) && windowExe !== "antigravity.exe") {
      throw new Error("Antigravity is unavailable. Your text is on the clipboard.");
    }
    const configuredMode = normalizeVsCodeAutoSubmitMode(
      process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE
    );
    const requiresChatComposer = configuredExes.some((exe) =>
      configuredMode
        ? chatModeMatchesWindowExe(configuredMode, exe)
        : VS_CODE_AUTO_SUBMIT_EXES.has(exe) || CURSOR_AUTO_SUBMIT_EXES.has(exe)
    );
    if (
      requiresChatComposer &&
      (!shouldAutoSubmit?.enabled || !chatModeMatchesWindowExe(targetMode, windowExe))
    ) {
      throw new Error(
        "The selected chat editor is unavailable. Open its chat pane and try again. Your text is on the clipboard."
      );
    }
    if (
      shouldAutoSubmit?.enabled &&
      isVsCodeChatAutoSubmitMode(targetMode) &&
      chatModeMatchesWindowExe(targetMode, windowExe)
    ) {
      shouldAutoSubmit = await this._focusWindowsChatTarget(shouldAutoSubmit);
      const result = await this.pasteWithNircmdOrPowerShell(originalClipboard, {
        ...options,
        targetWindow: shouldAutoSubmit.targetWindow,
        verifiedChatTarget: shouldAutoSubmit,
      });
      if (shouldAutoSubmit.pressEnterAfterTargetPaste !== false) {
        await this._sendWindowsEnter(shouldAutoSubmit);
      }
      return result;
    }
    if (fastPastePath) {
      return this._withWindowsAutoSubmit(
        this.pasteWithFastPaste(fastPastePath, originalClipboard, options),
        shouldAutoSubmit
      );
    }

    return this._withWindowsAutoSubmit(
      this.pasteWithNircmdOrPowerShell(originalClipboard, options),
      shouldAutoSubmit
    );
  }

  async _focusWindowsChatTarget(autoSubmitInfo) {
    const { targetMode, targetWindow } = autoSubmitInfo;
    const isAntigravityEditor = targetMode === "vscode-antigravity";
    let canRestoreCodex =
      targetMode === "vscode-codex-chat" &&
      normalizeVsCodeAutoSubmitMode(process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE) === targetMode &&
      autoSubmitInfo.exeName?.toLowerCase() === "code.exe";
    const tryWindow = async (hwnd) => {
      let focus = await this._focusWindowsVsCodeChatComposer(hwnd, targetMode);
      if (
        !focus.success && focus.error === "ERROR target_not_foreground" &&
        (isAntigravityEditor || canRestoreCodex)
      ) {
        canRestoreCodex = false;
        const restored = await this._restoreWindowsTargetWindow(
          hwnd,
          isAntigravityEditor ? VS_CODE_AUTO_SUBMIT_EXES : new Set(["code.exe"]),
          isAntigravityEditor ? "focus-antigravity-editor" : "focus-codex-editor"
        );
        if (restored) focus = await this._focusWindowsVsCodeChatComposer(hwnd, targetMode);
      }
      if (
        !focus.success &&
        ["vscode-codex-chat", "vscode-antigravity"].includes(targetMode) &&
        /^ERROR (composer_not_found|composer_focus_not_confirmed)\b/.test(focus.error || "") &&
        (await this._openWindowsVsCodeChatPane(hwnd, targetMode))
      ) {
        // A newly revealed webview may mount after the palette closes.
        for (let attempt = 0; attempt < 3; attempt++) {
          focus = await this._focusWindowsVsCodeChatComposer(hwnd, targetMode);
          if (focus.success || !/^ERROR composer_not_found\b/.test(focus.error || "")) break;
          if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
      if (
        !focus.success &&
        isCursorAgentAutoSubmitMode(targetMode) &&
        (await this._openWindowsCursorAgentPane(hwnd))
      ) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        focus = await this._focusWindowsVsCodeChatComposer(hwnd, targetMode);
      }
      this.safeLog(
        focus.success ? "VS Code chat composer focused" : "VS Code chat composer focus failed",
        { ...focus, targetWindow: hwnd, targetMode }
      );
      return focus;
    };
    const capturedFocus = await tryWindow(targetWindow);
    if (capturedFocus.success) {
      return { ...autoSubmitInfo, composerRuntimeId: capturedFocus.runtimeId };
    }

    // VS Code's separate Agents window shares Code.exe with its editor windows
    // but does not contain the Codex/Claude extension composer. Check other
    // windows for the selected provider before reporting a paste failure.
    const targetExes = (autoSubmitInfo.allowedExes || [autoSubmitInfo.exeName]).filter((exe) =>
      chatModeMatchesWindowExe(targetMode, exe)
    );
    const windows = await this._findWindowsTargetWindowsByExe(targetExes);
    for (const hwnd of windows) {
      const normalized = normalizeWindowsWindowHandle(hwnd);
      if (!normalized || normalized === normalizeWindowsWindowHandle(targetWindow)) continue;
      const focus = await tryWindow(hwnd);
      if (focus.success) {
        return { ...autoSubmitInfo, targetWindow: hwnd, composerRuntimeId: focus.runtimeId };
      }
    }
    if (isCursorAgentAutoSubmitMode(targetMode) && this._launchWindowsCursorEditor()) {
      const deadline = Date.now() + 12000;
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, AUTO_SUBMIT_LAUNCH_POLL_MS));
        const editorWindows = await this._findWindowsTargetWindowsByExe(targetExes);
        for (const hwnd of editorWindows) {
          const normalized = normalizeWindowsWindowHandle(hwnd);
          if (!normalized || normalized === normalizeWindowsWindowHandle(targetWindow)) continue;
          const focus = await tryWindow(hwnd);
          if (focus.success) {
            return { ...autoSubmitInfo, targetWindow: hwnd, composerRuntimeId: focus.runtimeId };
          }
        }
      }
    }
    throw new Error(
      `${getVsCodeChatModeLabel(targetMode)} composer could not be focused in an open editor window. Open its chat pane and try again. Your text is on the clipboard.`
    );
  }

  focusWindowsConfiguredCodexComposer(capturedWindow) {
    return this.focusWindowsConfiguredChatComposer(capturedWindow, "vscode-codex-chat");
  }

  async detectStartupForeground(ownWindowHandles = []) {
    const binary = this.resolveWindowsFastPasteBinary();
    if (!binary) return null;
    const ownWindows = new Set(ownWindowHandles.map((buffer) => readWindowHandle(buffer).toString(16)));
    const readForeground = async () => {
      const output = await this._runWindowsLookup(
        binary,
        ["--detect-only"],
        750,
        "startup-foreground"
      );
      const hwnd = normalizeWindowsWindowHandle(output?.match(/^TARGET (\S+)/m)?.[1]);
      const exeName = ownWindows.has(hwnd)
        ? "openwhispr.exe"
        : output?.match(/^EXE_NAME (.+)$/m)?.[1]?.trim().toLowerCase();
      return hwnd && exeName ? { hwnd, exeName } : null;
    };

    let foreground = await readForeground();
    for (let attempt = 0; attempt < 2 && foreground; attempt++) {
      const { hwnd, exeName } = foreground;
      const isEditor = VS_CODE_AUTO_SUBMIT_EXES.has(exeName);
      if (!isEditor && !["antigravity.exe", "codex.exe", "cursor.exe"].includes(exeName))
        return { exeName };

      // Read the nearest owned webview of the focused element. Documents such
      // as the inner Chromium root may be closer than the ownership marker.
      const script = String.raw`
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$hwnd = [IntPtr]([Convert]::ToInt64('${hwnd}', 16))
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
if ($null -eq $root) { return }
$focused = [System.Windows.Automation.AutomationElement]::FocusedElement
$node = $focused
$walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
$document = $null
$ownedDocument = $null
$codexComposer = $null
$extension = ''
$inWindow = $false
for ($depth = 0; $depth -lt 64 -and $null -ne $node; $depth++) {
  if ($node.Equals($root)) { $inWindow = $true; break }
  if ($null -eq $document -and $null -eq $codexComposer -and
      $node.Current.ClassName -match '(?:^| )_ComposerLayoutBody_') {
    $codexComposer = $node
  }
  if ($null -eq $ownedDocument -and $node.Current.ControlType -eq [System.Windows.Automation.ControlType]::Document) {
    if ($null -eq $document) { $document = $node }
    $pattern = $null
    if ($node.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern) -and
        $pattern.Current.Value -like 'vscode-webview://*') {
      $ownedDocument = $node
      if ($pattern.Current.Value -match '[?&]extensionId=([^&#]+)') {
        $extension = [Uri]::UnescapeDataString($Matches[1]).ToLowerInvariant()
      }
    } elseif ($node.Current.AutomationId -eq 'active-frame') {
      $ownedDocument = $node
      switch -Exact ($node.Current.Name) {
        'Codex' { $extension = 'openai.chatgpt' }
        'Claude Code' { $extension = 'anthropic.claude-code' }
        'Antigravity' { $extension = 'google.google-antigravity' }
        'GitHub Copilot' { $extension = 'github.copilot-chat' }
      }
    }
  }
  $node = $walker.GetParent($node)
}
if (!$inWindow) { '{"focusChanged":true}'; return }

$provider = $extension
if (!$provider -and $null -eq $ownedDocument) {
  $provider = switch ('${exeName}') {
    'antigravity.exe' { 'google.google-antigravity' }
    'codex.exe' { 'openai.chatgpt' }
    'cursor.exe' { 'cursor' }
  }
}
$modelPattern = switch ($provider) {
  'openai.chatgpt' { '^GPT-[0-9][a-z0-9 ._+-]{0,64}$' }
  'anthropic.claude-code' { '^(?:Claude )?(?:Opus|Sonnet|Haiku)(?: [a-z0-9.()-]+){0,8}$' }
  { $_ -in 'google.google-antigravity', 'github.copilot-chat', 'cursor' } {
    '^(?:Gemini [0-9]|Claude (?:Opus|Sonnet|Haiku)|GPT-[0-9]|Grok [0-9]|(?:Neon|Carbon)\b)[a-z0-9 ._+()-]{0,64}$'
  }
}
$models = @()
$modelScope = if ($provider -eq 'openai.chatgpt' -and $null -ne $codexComposer) { $codexComposer } else { $document }
if ($modelPattern -and $null -ne $modelScope) {
  $button = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Button)
  $combo = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::ComboBox)
  $condition = [System.Windows.Automation.OrCondition]::new($button, $combo)
  foreach ($element in $modelScope.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)) {
    $properties = $element.Current
    if ($properties.IsOffscreen -or !$properties.IsEnabled) { continue }
    $label = ([string]$properties.Name).Trim()
    if ($provider -eq 'anthropic.claude-code') {
      if ($properties.ControlType -ne [System.Windows.Automation.ControlType]::ComboBox) { continue }
      if ($label -match '(?:^|\. )Switch model \(([^()]+)\)$') { $label = $Matches[1] }
    }
    if ($label -notmatch $modelPattern) { continue }
    if ($provider -eq 'openai.chatgpt' -and $properties.ClassName -notmatch '\bh-token-button-composer\b') { continue }
    $expand = $null
    if ($element.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$expand)) {
      $models += [pscustomobject]@{ label = $label; name = $properties.Name; element = $element }
    }
  }
}
$latest = [System.Windows.Automation.AutomationElement]::FocusedElement
if ($null -eq $latest -or !$latest.Equals($focused)) { '{"focusChanged":true}'; return }
if ($models.Count -eq 1 -and $models[0].element.Current.Name -cne $models[0].name) {
  '{"focusChanged":true}'; return
}
[pscustomobject]@{
  extension = $extension
  # Windows PowerShell serializes a missing branch as an empty object.
  model = if ($models.Count -eq 1) { $models[0].label } else { $null }
} | ConvertTo-Json -Compress
`;
      const output = await this._runWindowsLookup(
        "powershell.exe",
        [...WINDOWS_POWERSHELL_ARGS, script],
        1800,
        "startup-editor"
      );
      let details;
      try {
        details = JSON.parse(output);
      } catch {
        // Accessibility may be unavailable. The foreground executable is still usable.
      }
      foreground = await readForeground();
      if (foreground?.hwnd === hwnd && foreground.exeName === exeName && !details?.focusChanged) {
        return {
          exeName,
          extension: isEditor ? details?.extension : undefined,
          model: typeof details?.model === "string" ? details.model.trim() || undefined : undefined,
        };
      }
    }
    return foreground ? { exeName: foreground.exeName } : null;
  }

  _focusWindowsSingleExeTarget(exeName, lookupLabel) {
    const targetExe = String(exeName || "").toLowerCase();
    const isExpectedTarget = () => {
      const exes = this._getConfiguredWindowsAutoSubmitTargetExes();
      return exes.length === 1 && exes[0] === targetExe;
    };
    return this.runClipboardOperation(async () => {
      if (!isExpectedTarget()) return false;
      const hwnd = normalizeWindowsWindowHandle(
        await this.resolveWindowsConfiguredAutoSubmitTargetWindow()
      );
      if (!hwnd || !isExpectedTarget()) return false;
      return this._restoreWindowsTargetWindow(hwnd, new Set([targetExe]), lookupLabel);
    });
  }

  async _restoreWindowsTargetWindow(targetWindow, allowedExes, lookupLabel) {
    const hwnd = normalizeWindowsWindowHandle(targetWindow);
    const binary = this.resolveWindowsFastPasteBinary();
    if (!hwnd || !binary) return false;
    // Detect-only reports the actual foreground window without sending input.
    const output = await this._runWindowsLookup(
      binary,
      ["--detect-only", "--restore-window", hwnd],
      WINDOWS_NATIVE_LOOKUP_TIMEOUT_MS,
      lookupLabel
    );
    const exe = output?.match(/^EXE_NAME (.+)$/m)?.[1]?.trim().toLowerCase();
    return normalizeWindowsWindowHandle(output?.match(/^TARGET (\S+)/m)?.[1]) === hwnd && allowedExes.has(exe);
  }

  focusWindowsNotepad() {
    return this._focusWindowsSingleExeTarget("notepad.exe", "focus-notepad");
  }

  focusWindowsAntigravity() {
    return this._focusWindowsSingleExeTarget("antigravity.exe", "focus-antigravity");
  }

  focusWindowsConfiguredChatComposer(capturedWindow, expectedMode) {
    return this.runClipboardOperation(async () => {
      const targetWindow =
        await this.resolveWindowsConfiguredAutoSubmitTargetWindow(capturedWindow);
      const target = await this._shouldAutoSubmitWindowsTarget(targetWindow, {
        pressEnterAfterTargetPaste: false,
      });
      if (
        !target.enabled ||
        !chatModeMatchesWindowExe(expectedMode, target.exeName) ||
        normalizeVsCodeAutoSubmitMode(target.targetMode) !== expectedMode
      ) {
        throw new Error(
          `The selected ${getVsCodeChatModeLabel(expectedMode)} editor is unavailable.`
        );
      }
      return this._focusWindowsChatTarget(target);
    });
  }

  async _openWindowsVsCodeChatPane(targetWindow, targetMode) {
    const hwndHex = normalizeWindowsWindowHandle(targetWindow);
    if (!hwndHex) return false;
    const paneCommand = {
      "vscode-codex-chat": "Codex: Open Codex Sidebar",
      "vscode-antigravity": "Antigravity: Focus on Antigravity View",
    }[targetMode];
    if (typeof paneCommand !== "string") return false;
    const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class CodexPaneFocus {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
}
"@
$hwnd = [IntPtr]([Convert]::ToInt64('${hwndHex}', 16))
function Assert-TargetInput {
  if ([CodexPaneFocus]::GetForegroundWindow() -ne $hwnd) { throw 'target_not_foreground' }
  foreach ($key in @(0x10, 0x11, 0x12, 0x5B, 0x5C)) {
    if (([CodexPaneFocus]::GetAsyncKeyState($key) -band 0x8000) -ne 0) { throw 'modifier_key_down' }
  }
}
function Get-FocusedPalette {
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  $element = [System.Windows.Automation.AutomationElement]::FocusedElement
  $palette = $null
  for ($depth = 0; $depth -lt 20 -and $null -ne $element; $depth++) {
    if ($element.Equals($root)) { return $palette }
    if ($element.Current.ClassName -match '\\bquick-input-widget\\b' -and -not $element.Current.IsOffscreen) { $palette = $element }
    $element = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($element)
  }
  return $null
}
$ownedPalette = $null
try {
  Assert-TargetInput
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  $processName = (Get-Process -Id $root.Current.ProcessId).ProcessName
  if ($processName -notin @('Code', 'Code - Insiders', 'VSCodium')) { exit 0 }
  # Do not overwrite a command/search palette the user already has open.
  if ($null -ne (Get-FocusedPalette)) { exit 0 }
  [System.Windows.Forms.SendKeys]::SendWait('{F1}')
  $deadline = [DateTime]::UtcNow.AddMilliseconds(1000)
  do {
    Start-Sleep -Milliseconds 50
    Assert-TargetInput
    $palette = Get-FocusedPalette
  } while ($null -eq $palette -and [DateTime]::UtcNow -lt $deadline)
  if ($null -eq $palette) { exit 0 }
  $ownedPalette = $palette.GetRuntimeId() -join ','
  $editCondition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)
  $inputs = @($palette.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCondition) | Where-Object { $_.Current.IsEnabled -and $_.Current.IsKeyboardFocusable -and -not $_.Current.IsOffscreen })
  if ($inputs.Count -ne 1) { exit 0 }
  $value = $inputs[0].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value
  if ($value -ne '>') { exit 0 }
  Assert-TargetInput
  $palette = Get-FocusedPalette
  if ($null -eq $palette -or ($palette.GetRuntimeId() -join ',') -ne $ownedPalette) { exit 0 }
  # Set only this verified palette input, so focus drift cannot scatter text
  # into another field. Chromium dispatches filtering for ValuePattern.SetValue.
  $inputValue = $inputs[0].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
  $inputValue.SetValue('>${paneCommand}')
  $listCondition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::ListItem)
  $deadline = [DateTime]::UtcNow.AddMilliseconds(1000)
  do {
    Start-Sleep -Milliseconds 50
    Assert-TargetInput
    $palette = Get-FocusedPalette
    if ($null -eq $palette -or ($palette.GetRuntimeId() -join ',') -ne $ownedPalette) { exit 0 }
    $commands = @($palette.FindAll([System.Windows.Automation.TreeScope]::Descendants, $listCondition) | Where-Object { $_.Current.IsEnabled -and -not $_.Current.IsOffscreen -and $_.Current.Name -in @('${paneCommand}', '${paneCommand}, recently used') })
  } while ($commands.Count -eq 0 -and [DateTime]::UtcNow -lt $deadline)
  if ($commands.Count -ne 1) { exit 0 }
  Assert-TargetInput
  if ($inputValue.Current.Value -ne '>${paneCommand}') { exit 0 }
  # Invoke the exact command row. UIA exposes an active descendant instead of
  # the input as focused; moving focus to a row can strand the palette there.
  $commands[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
  $deadline = [DateTime]::UtcNow.AddMilliseconds(1000)
  do {
    Start-Sleep -Milliseconds 50
    Assert-TargetInput
    $palette = Get-FocusedPalette
  } while ($null -ne $palette -and [DateTime]::UtcNow -lt $deadline)
  if ($null -eq $palette) { Write-Output 'OPENED' }
} catch {
  # Failure is bounded and leaves paste blocked; no UI content goes to logs.
} finally {
  if ($null -ne $ownedPalette) {
    try {
      Assert-TargetInput
      $palette = Get-FocusedPalette
      if ($null -ne $palette -and ($palette.GetRuntimeId() -join ',') -eq $ownedPalette) {
        [System.Windows.Forms.SendKeys]::SendWait('{ESC}')
      }
    } catch {}
  }
}
`;
    const output = await this._runWindowsLookup(
      "powershell.exe",
      [...WINDOWS_POWERSHELL_ARGS, script],
      5000,
      targetMode
    );
    return output?.trim() === "OPENED";
  }

  _launchWindowsCursorEditor() {
    const launchPath = String(process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_LAUNCH || "").trim();
    if (!launchPath || !fs.existsSync(launchPath)) return false;
    try {
      const child = spawn(launchPath, ["--classic"], {
        detached: true,
        stdio: "ignore",
        windowsHide: false,
      });
      child.unref();
      return true;
    } catch (error) {
      this.safeLog("Cursor editor launch failed", { error: error.message });
      return false;
    }
  }

  _openWindowsCursorAgentPane(targetWindow) {
    const hwndHex = normalizeWindowsWindowHandle(targetWindow);
    if (!hwndHex) return Promise.resolve(false);
    const script = `
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class CursorAgentPaneFocus {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
$hwnd = [IntPtr]([Convert]::ToInt64('${hwndHex}', 16))
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
if ($null -eq $root) { exit 0 }
$all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
$isEditor = $false
for ($i = 0; $i -lt $all.Count; $i++) {
  if ($all.Item($i).Current.ClassName -match 'monaco-workbench') { $isEditor = $true; break }
}
if (-not $isEditor) { exit 0 }
$editCondition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)
$edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCondition)
for ($i = 0; $i -lt $edits.Count; $i++) {
  $edit = $edits.Item($i)
  if ($edit.Current.ClassName -match 'aislash-editor-input' -and -not $edit.Current.IsOffscreen) {
    Write-Output 'opened'
    exit 0
  }
}
[void][CursorAgentPaneFocus]::SetForegroundWindow($hwnd)
Start-Sleep -Milliseconds 120
if ([CursorAgentPaneFocus]::GetForegroundWindow() -ne $hwnd) { exit 0 }
[System.Windows.Forms.SendKeys]::SendWait('^i')
Write-Output 'opened'
`;
    return new Promise((resolve) => {
      const child = spawn(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-WindowStyle",
          "Hidden",
          "-ExecutionPolicy",
          "Bypass",
          "-Command",
          script,
        ],
        { windowsHide: true }
      );
      let output = "";
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(output.trim() === "opened");
      };
      child.stdout?.on("data", (data) => {
        output += data.toString();
      });
      child.on("error", finish);
      child.on("close", finish);
      const timer = setTimeout(() => {
        try {
          killProcess(child, "SIGKILL");
        } catch {}
        finish();
      }, 2500);
    });
  }

  clearWindowsCodexQuestionRoute() {
    this.codexQuestionRoute = null;
  }

  pasteTextToWindowsCodexQuestion(text, options = {}) {
    // Capture the route before joining the clipboard queue. A target switch or
    // another question-selection command while waiting must invalidate it.
    return this.pasteText(text, {
      ...options,
      questionAnswer: true,
      questionRoute: this.codexQuestionRoute,
      pressEnterAfterTargetPaste: false,
    });
  }

  hasWindowsCodexQuestionRoute() {
    const route = this.codexQuestionRoute;
    if (!route) return false;
    if (route.targetSignature !== questionTargetSignature() || (route.automatic && route.isAnswered?.())) {
      this.clearWindowsCodexQuestionRoute();
      return false;
    }
    return true;
  }

  async prepareWindowsCodexQuestion(capturedWindow, options = {}) {
    return this.runClipboardOperation(async () => {
      const valid = async () =>
        process.platform === "win32" &&
        isCodexQuestionTarget() &&
        typeof options.expectedQuestionText === "string" &&
        !!options.expectedQuestionText.trim() &&
        options.expectedQuestionText.length <= 100000 &&
        typeof options.validate === "function" &&
        (await options.validate());
      if (!(await valid())) return { success: false, blocked: true, error: "question_changed" };
      if (this.hasWindowsCodexQuestionRoute() && !this.codexQuestionRoute.automatic)
        return { success: false, blocked: true, error: "question_manual_route_active" };
      this.codexQuestionRoute = {
        targetSignature: questionTargetSignature(),
        automatic: true,
        blocked: true,
        isAnswered: options.isAnswered,
      };
      const preferred = normalizeWindowsWindowHandle(capturedWindow);
      const windows = [
        ...new Map(
          (
            await this._findWindowsTargetWindowsByExe(
              this._getConfiguredWindowsAutoSubmitTargetExes()
            )
          )
            .map((hwnd) => [normalizeWindowsWindowHandle(hwnd), hwnd])
            .filter(([normalized]) => normalized)
        ).values(),
      ];
      const targetWindow =
        windows.find((hwnd) => preferred && normalizeWindowsWindowHandle(hwnd) === preferred) ||
        (windows.length === 1 ? windows[0] : null);
      if (!targetWindow)
        return { success: false, blocked: true, error: "question_window_not_verified" };
      if (!(await valid())) return { success: false, blocked: true, error: "question_changed" };
      const result = await this._runWindowsCodexQuestion(targetWindow, {
        action: "probe",
        expectedQuestionText: options.expectedQuestionText,
      });
      if (!(await valid())) return { success: false, blocked: true, error: "question_changed" };
      return result?.success === true ? { ...result, targetWindow } : result;
    });
  }

  async focusWindowsCodexQuestion(capturedWindow, options = {}) {
    return this.runClipboardOperation(async () => {
      const automatic = options.expectedQuestionText !== undefined;
      if (
        automatic &&
        (typeof options.expectedQuestionText !== "string" ||
          !options.expectedQuestionText.trim() ||
          options.expectedQuestionText.length > 100000 ||
          !/^[0-9a-f]{64}$/.test(options.identity || "") ||
          !normalizeWindowsWindowHandle(options.expectedForegroundWindow) ||
          typeof options.validate !== "function" ||
          !(await options.validate()))
      ) {
        return { success: false, blocked: true, error: "question_changed" };
      }
      this.clearWindowsCodexQuestionRoute();
      if (process.platform !== "win32" || !isCodexQuestionTarget()) {
        return {
          success: false,
          blocked: true,
          message: "Switch to Codex first, then say Clanker answer question.",
        };
      }
      // A failed or expired answer attempt stays blocked until the user repeats
      // this command or switches targets. A later answer must not fall into chat.
      const route = { targetSignature: questionTargetSignature(), blocked: true, automatic,
        isAnswered: automatic ? options.isAnswered : undefined };
      this.codexQuestionRoute = route;
      const windows = (
        await this._findWindowsTargetWindowsByExe(this._getConfiguredWindowsAutoSubmitTargetExes())
      ).filter((hwnd) => normalizeWindowsWindowHandle(hwnd));
      const preferred = normalizeWindowsWindowHandle(capturedWindow);
      // Do not guess between conversations in different VS Code windows.
      const targetWindow =
        (preferred && windows.find((hwnd) => normalizeWindowsWindowHandle(hwnd) === preferred)) ||
        (!automatic && windows.length === 1 ? windows[0] : null);
      if (!targetWindow) {
        debugLogger.warn(
          "Codex question selection held",
          { reason: "question_window_not_verified" },
          "clipboard"
        );
        return {
          success: false,
          blocked: true,
          message:
            "Open the Codex question in the active editor, then repeat Clanker answer question. Dictation is held until you retry or switch targets.",
        };
      }
      if (automatic && !(await options.validate())) {
        return { success: false, blocked: true, error: "question_changed" };
      }
      const focus = await this._runWindowsCodexQuestion(
        targetWindow,
        automatic
          ? {
              expectedQuestionText: options.expectedQuestionText,
              identity: options.identity,
              expectedForegroundWindow: options.expectedForegroundWindow,
            }
          : undefined
      ).catch(() => ({
        success: false,
      }));
      if (automatic && !(await options.validate())) {
        return { success: false, blocked: true, error: "question_changed" };
      }
      if (
        !focus.success ||
        this.codexQuestionRoute !== route ||
        route.targetSignature !== questionTargetSignature()
      ) {
        debugLogger.warn(
          "Codex question selection held",
          { reason: focus.error || "question_not_verified" },
          "clipboard"
        );
        return {
          success: false,
          blocked: true,
          message:
            "I couldn't verify one visible Codex question answer field. Open the question, then repeat Clanker answer question, or switch targets to resume ordinary dictation.",
        };
      }
      Object.assign(route, {
        targetWindow,
        identity: focus.identity,
        expiresAt: Date.now() + QUESTION_ROUTE_TTL_MS,
        blocked: false,
      });
      debugLogger.info(
        "Codex question answer selected",
        { expiresInMs: QUESTION_ROUTE_TTL_MS },
        "clipboard"
      );
      return {
        success: true,
        questionFocused: true,
        message: route.automatic
          ? "Question answer selected. Your next spoken answer will fill it and send it."
          : "Question answer selected. Your next dictation will fill it without sending. Repeat Clanker answer question for another dictation.",
      };
    });
  }

  _runWindowsCodexQuestion(targetWindow, options) {
    return runQuestionAutomation(targetWindow, options);
  }

  async _pasteWindowsCodexQuestion(originalClipboard, options = {}) {
    const route = this.codexQuestionRoute;
    if (!route || route.blocked || Date.now() >= route.expiresAt) {
      if (route) route.blocked = true;
      throw new Error(
        "Question answer routing needs to be selected again. Say Clanker answer question to retry, or Clanker switch to Codex to resume normal chat. Your text is on the clipboard."
      );
    }
    // Consume before any await to prevent a retry from inserting the answer twice.
    route.blocked = true;
    const result = await this._runWindowsCodexQuestion(route.targetWindow, {
      action: "paste",
      identity: route.identity,
      appendAtEnd: route.automatic === true,
      submitAnswer: route.automatic === true,
      ...(route.automatic ? { expectedAnswerText: options.expectedClipboardText } : {}),
    });
    if (
      !result.success ||
      result.identity !== route.identity ||
      (route.automatic && result.submitted !== true)
    ) {
      if (route.automatic) {
        const message =
          typeof result.submitAttempted !== "boolean"
            ? "Your answer or submission could not be confirmed. Please review the question card before doing anything else. Your text is on the clipboard."
            : result.submitAttempted
              ? "Your answer was filled, but I couldn't confirm it was submitted. Please review the question card before doing anything else. I won't send it again."
              : result.pasted
                ? "Your answer was filled but was not sent. Please review the question card before continuing."
                : "Your answer may be filled, but I couldn't verify it or send it. Please review the question card before trying again. Your text is on the clipboard.";
        throw Object.assign(new Error(message), {
          code: result.error || "question_submit_unconfirmed",
        });
      }
      throw new Error(
        "The selected question changed or could not be focused. Your text is on the clipboard. Repeat Clanker answer question to retry, or Clanker switch to Codex to resume normal chat."
      );
    }
    if (this.codexQuestionRoute === route) this.clearWindowsCodexQuestionRoute();
    return {
      submitted: result.submitted === true,
      restoreComplete: this._restoreClipboardAfterDelay(originalClipboard, {
        delayMs: RESTORE_DELAYS.win32_pwsh,
        expectedText: options.expectedClipboardText,
      }),
    };
  }

  async _withWindowsAutoSubmit(pastePromise, autoSubmitInfo) {
    const result = await pastePromise;
    if (
      autoSubmitInfo?.enabled &&
      autoSubmitInfo.pressEnterAfterTargetPaste !== false &&
      !isVsCodeChatAutoSubmitMode(autoSubmitInfo.targetMode)
    ) {
      await this._sendWindowsEnter(autoSubmitInfo);
    }
    return result;
  }

  _getConfiguredWindowsAutoSubmitTargetExes() {
    if (process.platform !== "win32") return [];
    if (!/^true$/i.test(process.env.OPENWHISPR_AUTO_SUBMIT_VSCODE || "")) return [];
    return (process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_EXES || "")
      .split(",")
      .map((exe) => exe.trim().toLowerCase())
      .filter(Boolean);
  }

  async resolveWindowsConfiguredAutoSubmitTargetWindow(capturedTargetWindow = null) {
    const targetExes = this._getConfiguredWindowsAutoSubmitTargetExes();
    if (targetExes.length === 0) return null;

    let resolvedTargetWindow = await this._findWindowsMainWindowByExe(
      targetExes,
      capturedTargetWindow
    );
    if (!resolvedTargetWindow) {
      // A target the user just switched to may not be running yet. When the
      // target declares a launch path, start it and wait for its window
      // rather than dropping the dictation on the floor.
      resolvedTargetWindow = await this._launchWindowsAutoSubmitTarget(targetExes);
    }
    if (!resolvedTargetWindow) {
      this.safeLog("Configured auto-submit target window not found", {
        capturedTargetWindow,
        targetExes,
      });
      return null;
    }

    if (
      normalizeWindowsWindowHandle(resolvedTargetWindow) !==
      normalizeWindowsWindowHandle(capturedTargetWindow)
    ) {
      this.safeLog("Routing paste to configured auto-submit target", {
        capturedTargetWindow,
        resolvedTargetWindow,
        targetExes,
      });
    }
    return resolvedTargetWindow;
  }

  /**
   * Starts the configured target application and waits for its main window.
   * Notepad uses its Windows system launcher and Antigravity falls back to its
   * per-user install path, including for previously saved targets. Other apps
   * must declare OPENWHISPR_AUTO_SUBMIT_TARGET_LAUNCH.
   */
  async _launchWindowsAutoSubmitTarget(targetExes) {
    if (process.platform !== "win32") return null;
    const notepad = isNotepadTarget(targetExes);
    const antigravity = isAntigravityTarget(targetExes);
    const launchPath = notepad
      ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "notepad.exe")
      : String(process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_LAUNCH || "").trim() ||
        (antigravity ? getAntigravityDefaultLaunchPath() : "");
    if (!launchPath) return null;
    if (!fs.existsSync(launchPath)) {
      this.safeLog("Auto-submit target launch path missing", { launchPath });
      return null;
    }

    this.safeLog("Launching auto-submit target", { launchPath, targetExes });
    try {
      // detached + unref so the editor outlives OpenWhispr; ignoring stdio
      // keeps a slow-starting Electron app from blocking on a full pipe.
      const child = spawn(launchPath, targetExes.includes("cursor.exe") ? ["--classic"] : [], {
        detached: true,
        stdio: "ignore",
        windowsHide: false,
      });
      await new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("spawn", resolve);
      });
      child.unref();
    } catch (error) {
      this.safeLog("Auto-submit target launch failed", { launchPath, error: error.message });
      return null;
    }

    // An Electron editor takes a few seconds to paint its first window.
    const deadline = Date.now() + AUTO_SUBMIT_LAUNCH_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, AUTO_SUBMIT_LAUNCH_POLL_MS));
      const hwnd = await this._findWindowsMainWindowByExe(targetExes);
      if (hwnd) {
        this.safeLog("Auto-submit target window appeared after launch", {
          launchPath,
          waitedMs: AUTO_SUBMIT_LAUNCH_TIMEOUT_MS - (deadline - Date.now()),
        });
        // The window exists but its webview may still be mounting; the
        // composer search runs against an empty tree otherwise.
        if (!notepad)
          await new Promise((resolve) => setTimeout(resolve, AUTO_SUBMIT_LAUNCH_SETTLE_MS));
        return hwnd;
      }
    }

    this.safeLog("Auto-submit target did not open a window in time", { launchPath });
    return null;
  }

  async _findWindowsMainWindowByExe(targetExes, preferredWindow = null) {
    const windows = (await this._findWindowsTargetWindowsByExe(targetExes)).filter((hwnd) =>
      normalizeWindowsWindowHandle(hwnd)
    );
    const preferred = normalizeWindowsWindowHandle(preferredWindow);
    return (
      (preferred && windows.find((hwnd) => normalizeWindowsWindowHandle(hwnd) === preferred)) ||
      windows[0] ||
      null
    );
  }

  // Runs one short-lived Windows lookup process. Resolves its stdout, or null
  // when it could not start, exited non-zero or outlived timeoutMs. Failures
  // are logged: an empty answer is otherwise indistinguishable from an app that
  // is not running.
  _runWindowsLookup(command, args, timeoutMs, lookup) {
    return new Promise((resolve) => {
      const startedAt = Date.now();
      let child = null;
      let stdout = "";
      let settled = false;
      const finish = (outcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (outcome === "ok") {
          this._logWindowsPasteStage(`lookup:${lookup}`, startedAt, outcome);
        } else {
          debugLogger.warn(
            "Windows target lookup failed",
            {
              lookup,
              outcome,
              timeoutMs,
              elapsedMs: Math.max(0, Date.now() - startedAt),
              tool: path.basename(command),
            },
            "clipboard"
          );
        }
        resolve(outcome === "ok" ? stdout : null);
      };
      const timer = setTimeout(() => {
        try {
          killProcess(child, "SIGKILL");
        } catch {}
        finish("timeout");
      }, timeoutMs);

      try {
        child = spawn(command, args, { windowsHide: true });
      } catch {
        finish("spawn_error");
        return;
      }
      child.stdout?.on("data", (data) => {
        stdout += data.toString();
      });
      child.on("error", () => finish("spawn_error"));
      child.on("close", (code) => finish(code === 0 ? "ok" : `exit_${code}`));
    });
  }

  _logWindowsPasteStage(stage, startedAt, outcome) {
    debugLogger[outcome === "ok" ? "info" : "warn"](
      "Windows paste stage",
      { stage, outcome, elapsedMs: Math.max(0, Date.now() - startedAt) },
      "clipboard"
    );
  }

  // The bundled fast-paste helper when it can answer window lookups, else null.
  // Prebuilt helpers predate lookup, so the answer is kept; a probe that failed
  // outright is asked again on the next lookup.
  async _getWindowsLookupHelper() {
    if (this.winLookupHelperChecked) return this.winLookupHelper;
    const binary = this.resolveWindowsFastPasteBinary();
    const capabilities = binary
      ? await this._runWindowsLookup(
          binary,
          ["--capabilities"],
          WINDOWS_NATIVE_LOOKUP_TIMEOUT_MS,
          "capabilities"
        )
      : "";
    if (capabilities === null) return null;
    this.winLookupHelper = capabilities.split(/\s+/).includes(WINDOWS_LOOKUP_CAPABILITY)
      ? binary
      : null;
    this.winLookupHelperChecked = true;
    return this.winLookupHelper;
  }

  // Top-level windows owned by the given executables, foreground first.
  async _findWindowsTargetWindowsByExe(targetExes) {
    if (targetExes.length === 0) return [];
    const helper = await this._getWindowsLookupHelper();
    const listed = helper
      ? await this._runWindowsLookup(
          helper,
          ["--find-windows", targetExes.join(",")],
          WINDOWS_NATIVE_LOOKUP_TIMEOUT_MS,
          "find-windows"
        )
      : null;
    if (listed !== null) {
      return Array.from(listed.matchAll(/^WINDOW (\S+)\s*$/gm), (match) => match[1]).filter(
        (hwnd) => normalizeWindowsWindowHandle(hwnd)
      );
    }
    const stdout = await this._runWindowsLookup(
      "powershell.exe",
      [...WINDOWS_POWERSHELL_ARGS, this._windowsTargetWindowsScript(targetExes)],
      WINDOWS_POWERSHELL_LOOKUP_TIMEOUT_MS,
      "find-windows"
    );
    return (stdout ?? "")
      .trim()
      .split(/\s+/)
      .filter((hwnd) => normalizeWindowsWindowHandle(hwnd));
  }

  _windowsTargetWindowsScript(targetExes) {
    const escapedTargetExes = targetExes.map((exe) => exe.replace(/'/g, "''")).join(",");
    return `
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class User32ConfiguredTarget {
  public delegate bool EnumWindowsCallback(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")]
  public static extern bool EnumWindows(EnumWindowsCallback callback, IntPtr lParam);
  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern IntPtr GetWindow(IntPtr hWnd, uint command);
  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("user32.dll")]
  public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();
  public static List<IntPtr> GetWindows() {
    var windows = new List<IntPtr>();
    EnumWindows((hwnd, _) => {
      // Exclude owned dialogs/tool windows, as Process.MainWindowHandle does.
      if (IsWindowVisible(hwnd) && GetWindow(hwnd, 4) == IntPtr.Zero && GetWindowTextLength(hwnd) > 0) windows.Add(hwnd);
      return true;
    }, IntPtr.Zero);
    return windows;
  }
}
"@
$targetExes = '${escapedTargetExes}'.Split(',') | ForEach-Object { $_.Trim().ToLowerInvariant() } | Where-Object { $_ }
$foreground = [User32ConfiguredTarget]::GetForegroundWindow()
# Ask for the target processes by name. Reading the path of every running
# process took over a second on a busy desktop, longer than this lookup used to
# be allowed.
$targetNames = @($targetExes | ForEach-Object { [System.Management.Automation.WildcardPattern]::Escape([System.IO.Path]::GetFileNameWithoutExtension($_)) })
$targetPids = @{}
if ($targetNames.Count -gt 0) {
  foreach ($proc in Get-Process -Name $targetNames -ErrorAction SilentlyContinue) {
    $targetPids[[uint32]$proc.Id] = $true
  }
}
# MainWindowHandle exposes only one window per process. Enumerate the actual
# top-level windows, including additional editor and Agents windows.
$matches = @()
foreach ($hwnd in [User32ConfiguredTarget]::GetWindows()) {
  [uint32]$ownerId = 0
  [void][User32ConfiguredTarget]::GetWindowThreadProcessId($hwnd, [ref]$ownerId)
  if (-not $targetPids.ContainsKey($ownerId)) { continue }
  $matches += [pscustomobject]@{
    Hwnd = $hwnd
    Foreground = ($hwnd -eq $foreground)
    Index = $matches.Count
  }
}
$matches | Sort-Object @{ Expression = 'Foreground'; Descending = $true }, Index | ForEach-Object { $_.Hwnd.ToInt64().ToString('X') }
`;
  }

  async _shouldAutoSubmitWindowsTarget(targetWindow, options = {}) {
    const info = {
      enabled: false,
      targetWindow: targetWindow || null,
      exeName: "",
      reason: "not_checked",
    };
    if (process.platform !== "win32") {
      info.reason = "not_windows";
      return info;
    }
    if (!/^true$/i.test(process.env.OPENWHISPR_AUTO_SUBMIT_VSCODE || "")) {
      info.reason = "disabled_env";
      this.safeLog("Auto-submit skipped", info);
      return info;
    }
    info.pressEnterAfterTargetPaste =
      !/^false$/i.test(process.env.OPENWHISPR_PRESS_ENTER_AFTER_TARGET_PASTE || "") &&
      options.pressEnterAfterTargetPaste !== false;
    if (!targetWindow) {
      info.reason = "missing_target_window";
      this.safeLog("Auto-submit skipped", info);
      return info;
    }

    // One native query supplies both fields. Keep this snapshot local to this decision.
    const infoSnapshot = await this._getWindowsTargetInfo(targetWindow);
    const exeName = await this._getWindowsTargetExeName(targetWindow, infoSnapshot);
    const ancestorExes = await this._getWindowsTargetAncestorExeNames(targetWindow, infoSnapshot);
    const targetExes = (process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_EXES || "")
      .split(",")
      .map((exe) => exe.trim().toLowerCase())
      .filter(Boolean);
    const targetMode = (process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE || "").trim().toLowerCase();
    const allowedExes = new Set(targetExes.length > 0 ? targetExes : DEFAULT_AUTO_SUBMIT_EXES);
    const normalizedExeName = (exeName || "").toLowerCase();
    const shellExes = new Set(["powershell.exe", "pwsh.exe", "cmd.exe", "conhost.exe"]);
    const matchedAncestor = ancestorExes.find((exe) => allowedExes.has(exe.toLowerCase()));
    const normalizedTargetMode = normalizeVsCodeAutoSubmitMode(targetMode);
    const inferredVsCodeCodexChatMode =
      !normalizedTargetMode &&
      targetExes.some((exe) => VS_CODE_AUTO_SUBMIT_EXES.has(exe.toLowerCase()));
    // Cursor must not fall through to the Codex inference above: its window
    // has no Codex tab, so a Codex-mode focus attempt would miss the composer
    // and paste wherever focus happened to be.
    const inferredCursorAgentMode =
      !normalizedTargetMode &&
      !inferredVsCodeCodexChatMode &&
      targetExes.some((exe) => CURSOR_AUTO_SUBMIT_EXES.has(exe.toLowerCase()));
    info.exeName = exeName || "";
    info.ancestorExes = ancestorExes;
    info.allowedExes = Array.from(allowedExes);
    const resolvedMode =
      normalizedTargetMode ||
      (inferredVsCodeCodexChatMode ? "vscode-codex-chat" : "") ||
      (inferredCursorAgentMode ? CURSOR_AGENT_AUTO_SUBMIT_MODE : "");
    // A leftover Cursor mode after a Discord switch must not drive composer
    // focus or spoken status — the window hunt already used allowedExes.
    info.targetMode = chatModeMatchesWindowExe(resolvedMode, normalizedExeName) ? resolvedMode : "";
    info.enabled =
      allowedExes.has(normalizedExeName) || (shellExes.has(normalizedExeName) && !!matchedAncestor);
    info.reason = info.enabled
      ? matchedAncestor
        ? "matched_editor_parent_process"
        : "matched_target_exe"
      : "target_exe_not_allowed";
    this.safeLog(
      info.enabled ? "Auto-submit enabled for Windows target" : "Auto-submit skipped",
      info
    );
    return info;
  }

  // A window's own executable and its process ancestry from the native helper,
  // or null when the helper cannot say.
  async _getWindowsTargetInfo(targetWindow) {
    const hwnd = normalizeWindowsWindowHandle(targetWindow);
    const helper = hwnd ? await this._getWindowsLookupHelper() : null;
    const stdout = helper
      ? await this._runWindowsLookup(
          helper,
          ["--window-info", hwnd],
          WINDOWS_NATIVE_LOOKUP_TIMEOUT_MS,
          "window-info"
        )
      : null;
    if (stdout === null) return null;
    return {
      exeName: stdout.match(/^EXE_NAME (.+?)\s*$/m)?.[1] ?? "",
      ancestorExes: (stdout.match(/^ANCESTOR_EXES (.*?)\s*$/m)?.[1] ?? "")
        .split(",")
        .map((exe) => exe.trim())
        .filter(Boolean),
    };
  }

  async _getWindowsTargetExeName(targetWindow, snapshot) {
    const info = snapshot === undefined ? await this._getWindowsTargetInfo(targetWindow) : snapshot;
    if (info) return info.exeName;
    const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class User32 {
  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
}
"@
$hwnd = [IntPtr]([Convert]::ToInt64('${String(targetWindow).replace(/^0x/i, "")}', 16))
$targetPid = 0
[void][User32]::GetWindowThreadProcessId($hwnd, [ref]$targetPid)
if ($targetPid -gt 0) {
  try { [System.IO.Path]::GetFileName((Get-Process -Id $targetPid -ErrorAction Stop).Path) } catch { "" }
}
`;
    const stdout = await this._runWindowsLookup(
      "powershell.exe",
      [...WINDOWS_POWERSHELL_ARGS, script],
      WINDOWS_POWERSHELL_LOOKUP_TIMEOUT_MS,
      "window-exe"
    );
    return (stdout ?? "").trim();
  }

  async _getWindowsTargetAncestorExeNames(targetWindow, snapshot) {
    const info = snapshot === undefined ? await this._getWindowsTargetInfo(targetWindow) : snapshot;
    if (info) return info.ancestorExes;
    const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class User32ParentWalk {
  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
}
"@
$hwnd = [IntPtr]([Convert]::ToInt64('${String(targetWindow).replace(/^0x/i, "")}', 16))
$targetPid = 0
[void][User32ParentWalk]::GetWindowThreadProcessId($hwnd, [ref]$targetPid)
$names = @()
$seen = @{}
while ($targetPid -gt 0 -and -not $seen.ContainsKey([string]$targetPid)) {
  $seen[[string]$targetPid] = $true
  try {
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $targetPid" -ErrorAction Stop
    if ($proc.ExecutablePath) { $names += [System.IO.Path]::GetFileName($proc.ExecutablePath) }
    $targetPid = [int]$proc.ParentProcessId
  } catch {
    $targetPid = 0
  }
}
$names -join ','
`;
    const stdout = await this._runWindowsLookup(
      "powershell.exe",
      [...WINDOWS_POWERSHELL_ARGS, script],
      WINDOWS_POWERSHELL_LOOKUP_TIMEOUT_MS,
      "window-ancestors"
    );
    return (stdout ?? "")
      .trim()
      .split(",")
      .map((exe) => exe.trim())
      .filter(Boolean);
  }

  _focusWindowsVsCodeChatComposer(targetWindow, targetMode = "vscode-codex-chat", missionProof) {
    return new Promise((resolve) => {
      const startedAt = Date.now();
      const hwndHex = normalizeWindowsWindowHandle(targetWindow);
      if (!hwndHex) {
        this._logWindowsPasteStage("focus", startedAt, "invalid_target");
        resolve({ success: false, error: "Missing VS Code window handle." });
        return;
      }

      const normalizedTargetMode = normalizeVsCodeAutoSubmitMode(targetMode);
      const modeLabel = getVsCodeChatModeLabel(normalizedTargetMode);
      const escapedHwnd = hwndHex.replace(/'/g, "''");
      const escapedTargetMode = normalizedTargetMode.replace(/'/g, "''");
      const script = `
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class User32VsCodeChatComposerFocus {
  [DllImport("user32.dll")]
  public static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")]
  public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")]
  public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("kernel32.dll")]
  public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, IntPtr processId);
  [DllImport("user32.dll")]
  public static extern bool AttachThreadInput(uint from, uint to, bool attach);
  [DllImport("user32.dll")]
  public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern IntPtr SetFocus(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")]
  public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")]
  public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
  // Match the native fast-paste helper's foreground restoration. A background
  // PowerShell process cannot always activate another app with a bare call.
  // Attach only for activation, never across UIA discovery or simulated input.
  public static bool RestoreForegroundWindow(IntPtr target) {
    if (!IsWindow(target)) return false;
    if (GetForegroundWindow() == target) return true;
    // SW_RESTORE would also unmaximize/unsnap an already visible editor.
    if (IsIconic(target)) ShowWindowAsync(target, 9);
    SetForegroundWindow(target);
    if (GetForegroundWindow() == target) return true;
    uint current = GetCurrentThreadId();
    uint targetThread = GetWindowThreadProcessId(target, IntPtr.Zero);
    IntPtr foreground = GetForegroundWindow();
    uint foregroundThread = foreground == IntPtr.Zero ? 0 : GetWindowThreadProcessId(foreground, IntPtr.Zero);
    bool targetAttached = false;
    bool foregroundAttached = false;
    try {
      if (targetThread != 0 && targetThread != current)
        targetAttached = AttachThreadInput(current, targetThread, true);
      if (foregroundThread != 0 && foregroundThread != current && foregroundThread != targetThread)
        foregroundAttached = AttachThreadInput(current, foregroundThread, true);
      BringWindowToTop(target);
      SetForegroundWindow(target);
      SetFocus(target);
    } finally {
      if (foregroundAttached) AttachThreadInput(current, foregroundThread, false);
      if (targetAttached) AttachThreadInput(current, targetThread, false);
    }
    return GetForegroundWindow() == target;
  }
}
"@
$mouseLeftDown = 0x0002
$mouseLeftUp = 0x0004
$targetMode = '${escapedTargetMode}'
switch ($targetMode) {
  'vscode-claude-code' { $targetTabName = 'Claude Code'; $targetLabel = 'Claude Code' }
  'vscode-antigravity' { $targetTabName = 'Antigravity'; $targetLabel = 'Antigravity' }
  # Cursor's agent lives in a side pane, not an editor tab, so there is no tab
  # to click. Select-TargetTab returns tab_not_found and the composer search
  # below runs against the whole window, which is the intended path here.
  'cursor-agent-chat' { $targetTabName = ''; $targetLabel = 'Cursor' }
  default { $targetTabName = 'Codex'; $targetLabel = 'Codex' }
}
$hwnd = [IntPtr]([Convert]::ToInt64('${escapedHwnd}', 16))
${missionGuard(missionProof)}
# Physical modifiers can change a subsequent tab click or paste. Do not
# synthesize key releases or rely on state reset by AttachThreadInput.
foreach ($key in @(0x10, 0x11, 0x12, 0x5B, 0x5C)) {
  if (([User32VsCodeChatComposerFocus]::GetAsyncKeyState($key) -band 0x8000) -ne 0) { Write-Output "ERROR modifier_key_down"; exit 0 }
}
if ([User32VsCodeChatComposerFocus]::GetForegroundWindow() -ne $hwnd) {
  [void][User32VsCodeChatComposerFocus]::RestoreForegroundWindow($hwnd)
  Start-Sleep -Milliseconds 120
}
if ([User32VsCodeChatComposerFocus]::GetForegroundWindow() -ne $hwnd) { Write-Output "ERROR target_not_foreground"; exit 0 }
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
if ($null -eq $root) { Write-Output "ERROR root_not_found"; exit 0 }
function Get-ElementContext($element) {
  $parts = New-Object System.Collections.Generic.List[string]
  $provider = ''
  $insideAntigravityComposer = $false
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $maxDepth = 24
  if ($targetMode -eq 'vscode-antigravity') {
    # Chromium can omit the composer group from the control view while the
    # raw tree retains its exact ID and the owning webview several levels up.
    $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
    $maxDepth = 64
  }
  $current = $element
  for ($depth = 0; $depth -lt $maxDepth -and $null -ne $current; $depth++) {
    if ($current.Equals($root) -or $current.Current.ClassName -match 'monaco-workbench') { break }
    if ($current.Current.AutomationId -eq 'antigravity.agentSidePanelInputBox') { $insideAntigravityComposer = $true }
    # Conversation titles and group labels are user content, not ownership.
    # Keep structural ancestry for exclusions such as request-card fields.
    $bits = @($current.Current.ClassName, $current.Current.AutomationId)
    if ($depth -eq 0) { $bits += $current.Current.Name }
    $bits = @($bits | Where-Object { $_ })
    if ($bits.Count -gt 0) { $parts.Add(($bits -join ' / ')) }
    if ($current.Current.ControlType -eq [System.Windows.Automation.ControlType]::Document) {
      $valuePattern = $null
      try {
        if ($current.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$valuePattern)) {
          $url = $valuePattern.Current.Value
          if ($url -match '^vscode-webview://[^ ]*[?&]extensionId=([^&#]+)') {
            switch ([Uri]::UnescapeDataString($Matches[1])) {
              'openai.chatgpt' { $provider = 'codex' }
              'anthropic.claude-code' { $provider = 'claude' }
              'google.google-antigravity' { $provider = 'antigravity' }
              'github.copilot-chat' { $provider = 'copilot' }
              default { $provider = 'unknown' }
            }
          }
        }
      } catch {}
      # The nearest webview owns the field. A nested/foreign frame cannot
      # inherit the selected provider from a more distant ancestor.
      if ($provider) { break }
      if ($current.Current.AutomationId -eq 'active-frame') {
        switch -Exact ($current.Current.Name) {
          'Codex' { $provider = 'codex' }
          'Claude Code' { $provider = 'claude' }
          'Antigravity' { $provider = 'antigravity' }
          'GitHub Copilot' { $provider = 'copilot' }
          'Copilot' { $provider = 'copilot' }
          'Cursor' { $provider = 'cursor' }
          default { $provider = 'unknown' }
        }
        break
      }
    }
    $current = $walker.GetParent($current)
  }
  return [pscustomobject]@{ Context=($parts -join ' <- '); Provider=$provider; InsideAntigravityComposer=$insideAntigravityComposer }
}
function Select-TargetTab($rootElement, $tabName) {
  $tabCondition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem)
  $tabs = $rootElement.FindAll([System.Windows.Automation.TreeScope]::Descendants, $tabCondition)
  $tabCandidates = @()
  for ($i = 0; $i -lt $tabs.Count; $i++) {
    $tab = $tabs.Item($i)
    if ($tab.Current.Name -ne $tabName) { continue }
    $class = $tab.Current.ClassName
    $rect = $tab.Current.BoundingRectangle
    if ($rect.Width -le 0 -or $rect.Height -le 0) { continue }
    $score = 0
    if ($class -notmatch '\\bicon\\b') { $score += 10 } else { $score -= 5 }
    if ($rect.Y -lt 200 -and $rect.X -gt 250) { $score += 8 }
    if ($class -match 'active|selected|checked|focused') { $score += 2 }
    $tabCandidates += [pscustomobject]@{
      Element = $tab
      Score = $score
      Index = $i
      X = [int]($rect.X + $rect.Width / 2)
      Y = [int]($rect.Y + $rect.Height / 2)
      Name = $tab.Current.Name
      Class = $class
    }
  }
  $tabMatch = $tabCandidates | Sort-Object @{ Expression = 'Score'; Descending = $true }, @{ Expression = 'Index'; Descending = $true } | Select-Object -First 1
  if ($null -eq $tabMatch) { return "tab_not_found" }
  # Activity-bar tabs toggle their pane when clicked again. An already active
  # Codex/Claude tab must stay open so its composer remains discoverable.
  if ($tabMatch.Class -match '\\b(active|selected|checked)\\b') {
    return ("tab_already_selected name={0}" -f $tabMatch.Name)
  }
  if ([User32VsCodeChatComposerFocus]::GetForegroundWindow() -ne $hwnd) { throw "target_not_foreground" }
  ${missionProof ? "if ((Get-MissionWindow $hwnd).proof -ne $expectedMissionProof) { exit 6 }" : ""}
  foreach ($key in @(0x10, 0x11, 0x12, 0x5B, 0x5C)) {
    if (([User32VsCodeChatComposerFocus]::GetAsyncKeyState($key) -band 0x8000) -ne 0) { throw "modifier_key_down" }
  }
  [void][User32VsCodeChatComposerFocus]::SetCursorPos($tabMatch.X, $tabMatch.Y)
  [User32VsCodeChatComposerFocus]::mouse_event($mouseLeftDown, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 50
  [User32VsCodeChatComposerFocus]::mouse_event($mouseLeftUp, 0, 0, 0, [UIntPtr]::Zero)
  return ("tab_clicked name={0} class={1} score={2}" -f $tabMatch.Name, $tabMatch.Class, $tabMatch.Score)
}
$tabDetail = Select-TargetTab $root $targetTabName
# An already selected pane is mounted; only a changed or missing tab needs
# the existing settling interval before its composer is inspected.
if ($tabDetail -notlike 'tab_already_selected *') { Start-Sleep -Milliseconds 700 }
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
if ($null -eq $root) { Write-Output "ERROR root_not_found_after_tab"; exit 0 }
switch ($targetMode) {
  'vscode-claude-code' {
    $positiveNamePattern = 'Claude|Claude Code|Message input|Ask Claude|Message Claude|Message|prompt|composer'
    $positiveContextPattern = 'Claude|Claude Code|claude'
    $negativeContextPattern = 'Codex|Copilot|GitHub Copilot|Cursor'
  }
  'cursor-agent-chat' {
    # Cursor's agent input is a webview text box, not an editor tab. Its
    # placeholder wording has changed across versions ("Ask anything",
    # "Plan, search, build anything"), so match on several generations plus
    # the stable aislash-editor class Cursor puts on the chat input.
    $positiveNamePattern = 'Ask anything|Plan, search, build anything|Ask, plan, build anything|Edit files|Add context|Message|prompt|composer|chat'
    $positiveContextPattern = 'Cursor|aislash|composer|Chat|Agent'
    $negativeContextPattern = 'Codex|Claude|Claude Code|Copilot|GitHub Copilot|Terminal|Search'
  }
  default {
    $positiveNamePattern = 'Ask for follow-up changes|Ask Codex|Message Codex|Codex|Message|follow-up|prompt|composer'
    $positiveContextPattern = 'Codex|vscode-webview.*codex|Ask for follow-up changes'
    $negativeContextPattern = 'Claude|Claude Code|Copilot|GitHub Copilot|Cursor'
  }
}
$fieldType = if ($targetMode -eq 'vscode-antigravity') { [System.Windows.Automation.ControlType]::ComboBox } else { [System.Windows.Automation.ControlType]::Edit }
$editCondition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, $fieldType)
$edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCondition)
$candidateEdits = @()
for ($i = 0; $i -lt $edits.Count; $i++) {
  $el = $edits.Item($i)
  if (-not $el.Current.IsEnabled -or -not $el.Current.IsKeyboardFocusable -or $el.Current.IsOffscreen) { continue }
  $name = $el.Current.Name
  $class = $el.Current.ClassName
  $automationId = $el.Current.AutomationId
  $elementContext = Get-ElementContext $el
  $context = $elementContext.Context
  if ($context -match '@container/request-card') { continue }
  if ($targetMode -eq 'vscode-antigravity') {
    if ($name -eq 'Message input' -and $elementContext.InsideAntigravityComposer -and $elementContext.Provider -eq 'antigravity') {
      $candidateEdits += [pscustomobject]@{ Element=$el; Name=$name }
    }
    continue
  }
  # Terminals, source editors and search fields must never win on a provider
  # word in their name. The Agents window's generic Monaco input is not the
  # selected provider's extension composer either.
  if ($class -match 'xterm') { continue }
  if ($targetMode -eq 'cursor-agent-chat' -and $class -notmatch 'aislash-editor-input') { continue }
  if ($targetMode -ne 'cursor-agent-chat') {
    if ($class -match 'native-edit-context|monaco-editor') { continue }
    if ($name -match '^(Search|Filter|Find)' -or $automationId -match 'search|find|filter') { continue }
    $expectedProvider = if ($targetMode -eq 'vscode-claude-code') { 'claude' } else { 'codex' }
    if ($elementContext.Provider -ne $expectedProvider) { continue }
    # Ownership alone does not make an extension's settings field a composer.
    if ($class -notmatch 'ProseMirror|messageInput' -and $name -notmatch '^(Ask for follow-up changes|Ask Codex|Message Codex|Ask Claude|Message Claude|Message input)$') { continue }
    if ($targetMode -ne 'vscode-claude-code' -and $class -match 'messageInput') { continue }
  }
  $score = 0
  if ($class -match 'ProseMirror|messageInput|aislash-editor-input') { $score += 8 }
  if ($name -match $positiveNamePattern) { $score += 8 }
  if (($targetMode -ne 'cursor-agent-chat' -and $elementContext.Provider) -or $context -match $positiveContextPattern) { $score += 14 }
  if (($targetMode -eq 'cursor-agent-chat' -or -not $elementContext.Provider) -and $context -match $negativeContextPattern) { $score -= 20 }
  if ($name -match 'Search|Filter|Find') { $score -= 8 }
  if ($class -match 'xterm|native-edit-context|monaco-editor') { $score -= 12 }
  if ($automationId -match 'search|find|filter') { $score -= 8 }
  if ($score -gt 0) {
    $candidateEdits += [pscustomobject]@{ Element = $el; Score = $score; Index = $i; Name = $name; Class = $class; Context = $context }
  }
}
$match = $candidateEdits | Sort-Object @{ Expression = 'Score'; Descending = $true }, @{ Expression = 'Index'; Descending = $true } | Select-Object -First 1
if ($targetMode -eq 'vscode-antigravity' -and $candidateEdits.Count -ne 1) { $match = $null }
if ($null -eq $match) {
  # List what was actually on screen. Without this a wrong name/class pattern
  # is indistinguishable from "the pane was closed", and tuning it turns into
  # guesswork (see the Discord DM matcher, still unverified for that reason).
  $seen = New-Object System.Collections.Generic.List[string]
  for ($i = 0; $i -lt $edits.Count -and $seen.Count -lt 8; $i++) {
    $el = $edits.Item($i)
    $seen.Add(("[name={0}; class={1}; id={2}; focusable={3}]" -f $el.Current.Name, $el.Current.ClassName, $el.Current.AutomationId, $el.Current.IsKeyboardFocusable))
  }
  Write-Output ("ERROR composer_not_found " + $targetLabel + " " + $tabDetail + " candidates=" + ($seen -join " "))
  exit 0
}
try {
  $match.Element.SetFocus()
  Start-Sleep -Milliseconds 80
  ${missionProof ? "if ((Get-MissionWindow $hwnd).proof -ne $expectedMissionProof) { exit 6 }" : ""}
  if ([User32VsCodeChatComposerFocus]::GetForegroundWindow() -ne $hwnd -or -not $match.Element.Current.HasKeyboardFocus) {
    Write-Output "ERROR composer_focus_not_confirmed"
    exit 0
  }
  Write-Output ("OK " + $targetLabel + " " + $match.Name + " " + $tabDetail)
  Write-Output ("FOCUS_ID " + ($match.Element.GetRuntimeId() -join ','))
} catch {
  Write-Output ("ERROR " + $_.Exception.Message)
}
`;
      this.safeLog("Focusing VS Code chat composer", {
        targetWindow,
        targetMode: normalizedTargetMode,
        target: modeLabel,
      });
      const child = spawn(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-WindowStyle",
          "Hidden",
          "-ExecutionPolicy",
          "Bypass",
          "-Command",
          script,
        ],
        { windowsHide: true }
      );

      let stdout = "";
      let stderr = "";
      let settled = false;
      let processOutcome = null;
      const finish = (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const output = missionProof && code === 6 ? "ERROR pin_changed" : stdout.trim();
        if (output.startsWith("OK")) {
          const runtimeId = output.match(/^FOCUS_ID (-?\d+(?:,-?\d+)+)$/m)?.[1];
          this._logWindowsPasteStage("focus", startedAt, "ok");
          resolve({ success: true, detail: output.split(/\r?\n/)[0].slice(2).trim(), runtimeId });
          return;
        }
        const reportedCode = output.match(/^ERROR ([a-z_]+)\b/)?.[1];
        const outcome =
          processOutcome ||
          (WINDOWS_FOCUS_FAILURE_CODES.has(reportedCode) ? reportedCode : "focus_failed");
        this._logWindowsPasteStage("focus", startedAt, outcome);
        resolve({
          success: false,
          error:
            output || stderr.trim() || `${modeLabel} composer was not found in the VS Code window.`,
        });
      };

      child.stdout?.on("data", (data) => {
        stdout += data.toString();
      });
      child.stderr?.on("data", (data) => {
        stderr += data.toString();
      });
      child.on("error", (error) => {
        processOutcome = "spawn_error";
        stderr += error.message;
        finish();
      });
      child.on("close", finish);
      const timer = setTimeout(() => {
        processOutcome = "timeout";
        try {
          killProcess(child, "SIGKILL");
        } catch {}
        stderr += `${modeLabel} composer focus timed out.`;
        finish();
      }, 3500);
    });
  }
  _sendWindowsEnter(autoSubmitInfo = {}) {
    return new Promise((resolve, reject) => {
      const startedAt = Date.now();
      const hwndHex = normalizeWindowsWindowHandle(autoSubmitInfo.targetWindow);
      const chatTarget = isVsCodeChatAutoSubmitMode(autoSubmitInfo.targetMode);
      const runtimeId = String(autoSubmitInfo.composerRuntimeId || "");
      const failure = () =>
        new Error(
          "Auto-send could not be confirmed. Your text may already be in the composer. Check it before sending again."
        );
      if (!hwndHex || (chatTarget && !/^-?\d+(?:,-?\d+){1,31}$/.test(runtimeId))) {
        this._logWindowsPasteStage("enter", startedAt, "invalid_target");
        reject(failure());
        return;
      }
      // The compiled input helper checks HWND and composer only. Pinned input
      // also needs the process lifetime and exact title at the point of input.
      const pinGuard = missionGuard(autoSubmitInfo.missionProof);
      const helper = chatTarget && !pinGuard && this.resolveWindowsChatInputBinary();
      setTimeout(() => {
        if (pinGuard && !isMissionPinCurrent(autoSubmitInfo)) {
          this._logWindowsPasteStage("enter", startedAt, "pin_changed");
          reject(Object.assign(failure(), { inputRefused: true }));
          return;
        }
        this.safeLog("Auto-submit sending Enter", autoSubmitInfo);
        // Enter is global input. Recheck both the OS window and the exact
        // composer selected before paste; another edit in the same window
        // (including a terminal) must not inherit this submission.
        const composerCheck = chatTarget
          ? `Add-Type -AssemblyName UIAutomationClient; ` +
            `$focused = [System.Windows.Automation.AutomationElement]::FocusedElement; ` +
            `if ($null -eq $focused -or -not $focused.Current.HasKeyboardFocus -or ` +
            `($focused.GetRuntimeId() -join ',') -ne '${runtimeId}') { exit 3 }; `
          : "";
        const script =
          `$ErrorActionPreference = 'Stop'; Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class KB { ` +
          `[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, int dwFlags, int dwExtraInfo); ` +
          `[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); ` +
          `[DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key); ` +
          `[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); }'; ` +
          `$hwnd = [IntPtr]([Convert]::ToInt64('${hwndHex}', 16)); ` +
          (pinGuard || `[void][KB]::SetForegroundWindow($hwnd); Start-Sleep -Milliseconds 40; `) +
          `${composerCheck}if ([KB]::GetForegroundWindow() -ne $hwnd) { exit 2 }; ` +
          `foreach ($key in @(0x10, 0x11, 0x12, 0x5B, 0x5C)) { if (([KB]::GetAsyncKeyState($key) -band 0x8000) -ne 0) { exit 4 } }; ` +
          `[KB]::keybd_event(0x0D, 0, 0, 0); Start-Sleep -Milliseconds 30; ` +
          `[KB]::keybd_event(0x0D, 0, 2, 0); Write-Output 'ENTER_SENT'`;
        let child;
        try {
          child = spawn(
            helper || "powershell.exe",
            helper ? ["enter", hwndHex, runtimeId] : [...WINDOWS_POWERSHELL_ARGS, script],
            { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }
          );
        } catch {
          this._logWindowsPasteStage("enter", startedAt, "spawn_error");
          reject(failure());
          return;
        }

        let settled = false;
        let output = "";
        const finish = (success, outcome) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          this._logWindowsPasteStage("enter", startedAt, success ? "ok" : outcome);
          if (success) resolve();
          else {
            const error = failure();
            if (
              pinGuard &&
              ["target_not_foreground", "composer_changed", "modifier_key_down", "pin_changed"].includes(outcome)
            )
              error.inputRefused = true;
            reject(error);
          }
        };

        child.stdout?.on("data", (data) => {
          if (output.length <= 128) output = (output + data.toString()).slice(0, 129);
        });
        child.on("error", () => finish(false, "spawn_error"));
        child.on("close", (code) =>
          finish(
            code === 0 && output.length <= 128 && output.trim() === "ENTER_SENT",
            { 2: "target_not_foreground", 3: "composer_changed", 4: "modifier_key_down", 6: "pin_changed" }[code] ||
              (code === 0 ? "missing_receipt" : "process_failed")
          )
        );
        const timer = setTimeout(() => {
          try {
            killProcess(child, "SIGKILL");
          } catch {}
          finish(false, "timeout");
        }, 3500);
      }, 260);
    });
  }

  // Opens an approved Discord conversation by ID through the official desktop
  // protocol handler — the same as clicking a discord:// link. This does not
  // use a user token, the unofficial API, or Discord's Ctrl+K search (which
  // once sent a real message to a stranger). channelId opens the DM directly;
  // userId opens that person's profile, then tries to click Message.
  async openWindowsDiscordContact(contact) {
    if (process.platform !== "win32") {
      return { success: false, error: "unsupported_platform" };
    }
    const identity = typeof contact === "string" ? { displayName: contact } : contact || {};
    const open = buildDiscordOpenUrl(identity);
    if (!open.url) {
      return { success: false, error: "contact_platform_id_missing" };
    }

    this.safeLog("Opening Discord contact via protocol", {
      alias: identity.alias,
      method: open.method,
    });

    // Launch/focus Discord when a launch path is configured. Don't abort the
    // protocol open if the window hunt fails — Discord's protocol handler can
    // start the app on its own.
    const targetWindow = await this.resolveWindowsConfiguredAutoSubmitTargetWindow();
    const opened = await this._openWindowsProtocolUrl(open.url);
    if (!opened.success) {
      return {
        success: false,
        error: opened.error || "discord_protocol_open_failed",
        method: open.method,
      };
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));

    if (open.method === "user-profile") {
      const hwnd = targetWindow || (await this.resolveWindowsConfiguredAutoSubmitTargetWindow());
      if (hwnd) {
        const clicked = await this._clickWindowsDiscordNamedButton(hwnd, "Message");
        return {
          success: true,
          method: clicked.success ? "protocol-profile-message" : "protocol-profile",
        };
      }
    }
    return { success: true, method: open.method };
  }

  _openWindowsProtocolUrl(url) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };
      Promise.resolve()
        .then(() => shell.openExternal(url))
        .then(() => finish({ success: true }))
        .catch(() => {
          const child = spawn("cmd.exe", ["/c", "start", "", url], {
            windowsHide: true,
            detached: true,
            stdio: "ignore",
          });
          child.unref();
          child.on("error", (error) => finish({ success: false, error: error.message }));
          child.on("close", (code) =>
            finish(
              code === 0 ? { success: true } : { success: false, error: `start exited ${code}` }
            )
          );
        });
    });
  }

  _clickWindowsDiscordNamedButton(targetWindow, buttonName) {
    return new Promise((resolve) => {
      const hwndHex = String(targetWindow || "")
        .replace(/^0x/i, "")
        .replace(/'/g, "''");
      const escapedName = String(buttonName || "").replace(/'/g, "''");
      if (!hwndHex || !escapedName) {
        resolve({ success: false, error: "invalid_target_window" });
        return;
      }
      const script = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class User32DiscordBtn {
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
}
"@
$hwnd = [IntPtr]([Convert]::ToInt64('${hwndHex}', 16))
[void][User32DiscordBtn]::ShowWindowAsync($hwnd, 9)
[void][User32DiscordBtn]::SetForegroundWindow($hwnd)
Start-Sleep -Milliseconds 200
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
if ($null -eq $root) { @{ success = $false; error = 'root_not_found' } | ConvertTo-Json -Compress; exit 0 }
$all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
$search = '${escapedName}'
$match = $null
for ($i = 0; $i -lt $all.Count; $i++) {
  $el = $all.Item($i)
  $type = $el.Current.ControlType.ProgrammaticName -replace '^ControlType\\.', ''
  if ($type -ne 'Button') { continue }
  $name = ([string]$el.Current.Name -replace '\\s+', ' ').Trim()
  if ($name -ieq $search -or $name -ieq ("Send " + $search)) {
    $match = $el
    break
  }
}
if ($null -eq $match) { @{ success = $false; error = 'button_not_found' } | ConvertTo-Json -Compress; exit 0 }
$rect = $match.Current.BoundingRectangle
$clickX = [int]($rect.X + $rect.Width / 2)
$clickY = [int]($rect.Y + $rect.Height / 2)
[void][User32DiscordBtn]::SetCursorPos($clickX, $clickY)
[User32DiscordBtn]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 50
[User32DiscordBtn]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
@{ success = $true } | ConvertTo-Json -Compress
`;
      const child = spawn(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-WindowStyle",
          "Hidden",
          "-ExecutionPolicy",
          "Bypass",
          "-Command",
          script,
        ],
        { windowsHide: true }
      );
      let stdout = "";
      let stderr = "";
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        let parsed = null;
        try {
          parsed = JSON.parse(stdout.trim());
        } catch {
          // Fall through.
        }
        this.safeLog("Discord named button click", {
          buttonName,
          parsed,
          stderr: stderr.trim() || undefined,
        });
        resolve({
          success: Boolean(parsed?.success),
          error: parsed?.error || stderr.trim() || undefined,
        });
      };
      child.stdout?.on("data", (data) => {
        stdout += data.toString();
      });
      child.stderr?.on("data", (data) => {
        stderr += data.toString();
      });
      child.on("error", (error) => {
        stderr += error.message;
        finish();
      });
      child.on("close", finish);
      const timer = setTimeout(() => {
        try {
          killProcess(child, "SIGKILL");
        } catch {}
        stderr += "Discord button click timed out.";
        finish();
      }, 3500);
    });
  }

  async pasteWithFastPaste(fastPastePath, originalClipboard, options = {}) {
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        let hasTimedOut = false;
        const startTime = Date.now();

        // Restore the window captured at record start (#859) so the paste lands
        // where the user was dictating even if focus drifted during
        // transcription. The hex handle comes from --detect-only's TARGET line
        // via selectionManager. An older cached binary ignores the unknown flag
        // and pastes into the current foreground — the pre-fix behavior.
        const args =
          options.targetWindow != null ? ["--restore-window", String(options.targetWindow)] : [];

        this.safeLog("⚡ Windows fast-paste starting", { targetWindow: options.targetWindow });

        const pasteProcess = spawn(fastPastePath, args, {
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });

        let stdoutData = "";
        let stderrData = "";

        pasteProcess.stdout.on("data", (data) => {
          stdoutData += data.toString();
        });

        pasteProcess.stderr.on("data", (data) => {
          stderrData += data.toString();
        });

        pasteProcess.on("close", (code) => {
          if (hasTimedOut) return;
          clearTimeout(timeoutId);

          const elapsed = Date.now() - startTime;
          const output = stdoutData.trim();

          if (code === 0) {
            this.safeLog("✅ Windows fast-paste success", {
              elapsedMs: elapsed,
              output,
            });
            if (originalClipboard != null) {
              resolve({
                restoreComplete: this._restoreClipboardAfterDelay(originalClipboard, {
                  delayMs: RESTORE_DELAYS.win32_nircmd,
                  expectedText: options.expectedClipboardText,
                }),
              });
            } else {
              resolve({ restoreComplete: Promise.resolve() });
            }
          } else {
            this.safeLog(
              `❌ Windows fast-paste failed (code ${code}), falling back to nircmd/PowerShell`,
              { elapsedMs: elapsed, stderr: stderrData.trim() }
            );
            this.pasteWithNircmdOrPowerShell(originalClipboard, options)
              .then(resolve)
              .catch(reject);
          }
        });

        pasteProcess.on("error", (error) => {
          if (hasTimedOut) return;
          clearTimeout(timeoutId);
          this.safeLog("❌ Windows fast-paste error, falling back to nircmd/PowerShell", {
            elapsedMs: Date.now() - startTime,
            error: error.message,
          });
          this.pasteWithNircmdOrPowerShell(originalClipboard, options).then(resolve).catch(reject);
        });

        const timeoutId = setTimeout(() => {
          hasTimedOut = true;
          this.safeLog("⏱️ Windows fast-paste timeout, falling back to nircmd/PowerShell");
          killProcess(pasteProcess, "SIGKILL");
          pasteProcess.removeAllListeners();
          this.pasteWithNircmdOrPowerShell(originalClipboard, options).then(resolve).catch(reject);
        }, 2000);
      }, PASTE_DELAYS.win32_fast);
    });
  }

  async pasteWithNircmdOrPowerShell(originalClipboard, options = {}) {
    // nircmd emits global Ctrl+V without checking the selected composer.
    if (options.verifiedChatTarget) {
      return this._pasteWindowsInput(originalClipboard, options, this.resolveWindowsChatInputBinary());
    }
    const nircmdPath = this.getNircmdPath();
    if (nircmdPath) {
      return this.pasteWithNircmd(nircmdPath, originalClipboard, options);
    }
    return this.pasteWithPowerShell(originalClipboard, options);
  }

  async pasteWithNircmd(nircmdPath, originalClipboard, options = {}) {
    return new Promise((resolve, reject) => {
      const pasteDelay = PASTE_DELAYS.win32_nircmd;
      const restoreDelay = RESTORE_DELAYS.win32_nircmd;

      setTimeout(() => {
        let hasTimedOut = false;
        const startTime = Date.now();

        this.safeLog(`⚡ nircmd paste starting (delay: ${pasteDelay}ms)`);

        const pasteProcess = spawn(nircmdPath, ["sendkeypress", "ctrl+v"], {
          windowsHide: true,
        });

        let errorOutput = "";

        pasteProcess.stderr.on("data", (data) => {
          errorOutput += data.toString();
        });

        pasteProcess.on("close", (code) => {
          if (hasTimedOut) return;
          clearTimeout(timeoutId);

          const elapsed = Date.now() - startTime;

          if (code === 0) {
            this.safeLog(`✅ nircmd paste success`, {
              elapsedMs: elapsed,
              restoreDelayMs: restoreDelay,
            });
            if (originalClipboard != null) {
              resolve({
                restoreComplete: this._restoreClipboardAfterDelay(originalClipboard, {
                  delayMs: restoreDelay,
                  expectedText: options.expectedClipboardText,
                }),
              });
            } else {
              resolve({ restoreComplete: Promise.resolve() });
            }
          } else {
            this.safeLog(`❌ nircmd failed (code ${code}), falling back to PowerShell`, {
              elapsedMs: elapsed,
              stderr: errorOutput,
            });
            this.pasteWithPowerShell(originalClipboard, options).then(resolve).catch(reject);
          }
        });

        pasteProcess.on("error", (error) => {
          if (hasTimedOut) return;
          clearTimeout(timeoutId);
          const elapsed = Date.now() - startTime;
          this.safeLog(`❌ nircmd error, falling back to PowerShell`, {
            elapsedMs: elapsed,
            error: error.message,
          });
          this.pasteWithPowerShell(originalClipboard, options).then(resolve).catch(reject);
        });

        const timeoutId = setTimeout(() => {
          hasTimedOut = true;
          const elapsed = Date.now() - startTime;
          this.safeLog(`⏱️ nircmd timeout, falling back to PowerShell`, { elapsedMs: elapsed });
          killProcess(pasteProcess, "SIGKILL");
          pasteProcess.removeAllListeners();
          this.pasteWithPowerShell(originalClipboard, options).then(resolve).catch(reject);
        }, 2000);
      }, pasteDelay);
    });
  }

  async pasteWithPowerShell(originalClipboard, options = {}) {
    return this._pasteWindowsInput(originalClipboard, options, null);
  }

  _pasteWindowsInput(originalClipboard, options, helper) {
    return new Promise((resolve, reject) => {
      const startedAt = Date.now();
      const pasteDelay = PASTE_DELAYS.win32_pwsh;
      const restoreDelay = RESTORE_DELAYS.win32_pwsh;
      const chatTarget = options.verifiedChatTarget;
      let helperArgs;
      let script =
        "[void][System.Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms');[System.Windows.Forms.SendKeys]::SendWait('^v')";
      if (chatTarget) {
        const hwnd = normalizeWindowsWindowHandle(chatTarget.targetWindow);
        const runtimeId = String(chatTarget.composerRuntimeId || "");
        if (!hwnd || !/^-?\d+(?:,-?\d+){1,31}$/.test(runtimeId)) {
          this._logWindowsPasteStage("paste", startedAt, "invalid_target");
          reject(
            new Error(
              "The selected chat composer could not be verified. Your text is on the clipboard."
            )
          );
          return;
        }
        const pinGuard = missionGuard(chatTarget.missionProof, options.expectedClipboardText);
        if (helper && !pinGuard) helperArgs = ["paste", hwnd, runtimeId];
        else script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class ChatPasteWindow {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
}
"@
$hwnd = [IntPtr]([Convert]::ToInt64('${hwnd}', 16))
${pinGuard}
$focused = [System.Windows.Automation.AutomationElement]::FocusedElement
if ($null -eq $focused -or -not $focused.Current.HasKeyboardFocus -or ($focused.GetRuntimeId() -join ',') -ne '${runtimeId}') { exit 3 }
foreach ($key in @(0x10, 0x11, 0x12, 0x5B, 0x5C)) {
  if (([ChatPasteWindow]::GetAsyncKeyState($key) -band 0x8000) -ne 0) { exit 4 }
}
if ([ChatPasteWindow]::GetForegroundWindow() -ne $hwnd) { exit 2 }
[System.Windows.Forms.SendKeys]::SendWait('^v')
Write-Output 'PASTE_SENT'
`;
      }

      setTimeout(() => {
        let settled = false;
        const startTime = Date.now();

        // Choose one transport before dispatch. A lost receipt is never retried.
        if (chatTarget?.missionProof && !isMissionPinCurrent(chatTarget)) {
          this._logWindowsPasteStage("paste", startedAt, "pin_changed");
          reject(Object.assign(new Error("Pinned input refused."), { inputRefused: true }));
          return;
        }
        this.safeLog(helperArgs ? "Guarded chat paste starting" : "PowerShell paste starting");
        let pasteProcess;
        try {
          pasteProcess = spawn(
            helperArgs ? helper : "powershell.exe",
            helperArgs || [...WINDOWS_POWERSHELL_ARGS, script],
            { windowsHide: true }
          );
        } catch (error) {
          this._logWindowsPasteStage("paste", startedAt, "spawn_error");
          reject(error);
          return;
        }

        let errorOutput = "";
        let output = "";
        pasteProcess.stdout?.on("data", (data) => {
          if (output.length <= 128) output = (output + data.toString()).slice(0, 129);
        });

        pasteProcess.stderr.on("data", (data) => {
          errorOutput += data.toString();
        });

        pasteProcess.on("close", (code) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeoutId);

          const elapsed = Date.now() - startTime;

          if (code === 0 && (!chatTarget || (output.length <= 128 && output.trim() === "PASTE_SENT"))) {
            this._logWindowsPasteStage("paste", startedAt, "ok");
            this.safeLog(`✅ Windows paste success`, {
              elapsedMs: elapsed,
              restoreDelayMs: restoreDelay,
            });
            if (originalClipboard != null) {
              resolve({
                restoreComplete: this._restoreClipboardAfterDelay(originalClipboard, {
                  delayMs: restoreDelay,
                  expectedText: options.expectedClipboardText,
                }),
              });
            } else {
              resolve({ restoreComplete: Promise.resolve() });
            }
          } else {
            this._logWindowsPasteStage(
              "paste",
              startedAt,
              (chatTarget &&
                { 2: "target_not_foreground", 3: "composer_changed", 4: "modifier_key_down", 6: "pin_changed" }[
                  code
                ]) ||
                (code === 0 ? "missing_receipt" : "process_failed")
            );
            this.safeLog(`❌ Windows paste failed`, {
              code,
              elapsedMs: elapsed,
              stderr: errorOutput,
            });
            if (chatTarget?.missionProof && [2, 3, 4, 6].includes(code)) {
              reject(Object.assign(new Error("Pinned input refused."), { inputRefused: true }));
              return;
            }
            reject(
              new Error(
                chatTarget
                  ? [2, 3, 4].includes(code)
                    ? "The selected chat composer lost focus or a modifier key is held. Nothing was pasted. Your text is on the clipboard."
                    : "Chat paste could not be confirmed. Check the composer before retrying. Your text is on the clipboard."
                  : `Windows paste failed with code ${code}. Text is copied to clipboard - please paste manually with Ctrl+V.`
              )
            );
          }
        });

        pasteProcess.on("error", (error) => {
          if (settled) return;
          settled = true;
          this._logWindowsPasteStage("paste", startedAt, "spawn_error");
          clearTimeout(timeoutId);
          const elapsed = Date.now() - startTime;
          this.safeLog(`❌ Windows paste error`, {
            elapsedMs: elapsed,
            error: error.message,
          });
          reject(
            new Error(
              `Windows paste failed: ${error.message}. Text is copied to clipboard - please paste manually with Ctrl+V.`
            )
          );
        });

        const timeoutId = setTimeout(() => {
          if (settled) return;
          settled = true;
          this._logWindowsPasteStage("paste", startedAt, "timeout");
          const elapsed = Date.now() - startTime;
          this.safeLog(`⏱️ Windows paste timeout`, { elapsedMs: elapsed });
          killProcess(pasteProcess, "SIGKILL");
          pasteProcess.removeAllListeners();
          reject(
            new Error(
              chatTarget
                ? "Chat paste timed out and may have completed. Check the composer before retrying. Your text is on the clipboard."
                : "Paste operation timed out. Text is copied to clipboard - please paste manually with Ctrl+V."
            )
          );
        }, 5000);
      }, pasteDelay);
    });
  }

  async pasteLinux(originalClipboard, options = {}) {
    const { isWayland, xwaylandAvailable, isGnome, isKde, isWlroots, isHyprland } =
      getLinuxSessionInfo();
    const webContents = options.webContents;
    const originalPrimary = options.originalPrimary ?? null;
    const expectedText = options.expectedClipboardText;
    const xdotoolExists = this.commandExists("xdotool");
    const wtypeExists = this.commandExists("wtype");
    const ydotoolExists = this.commandExists("ydotool");
    const ydotoolDaemonRunning = ydotoolExists && this._isYdotoolDaemonRunning();
    const linuxFastPaste = this.resolveLinuxFastPasteBinary();

    debugLogger.debug(
      "Linux paste environment",
      {
        isWayland,
        xwaylandAvailable,
        isGnome,
        isKde,
        isWlroots,
        linuxFastPaste: !!linuxFastPaste,
        canAccessUinput: this._canAccessUinput(),
        xdotoolExists,
        wtypeExists,
        ydotoolExists,
        ydotoolDaemonRunning,
        display: process.env.DISPLAY,
        waylandDisplay: process.env.WAYLAND_DISPLAY,
        xdgSessionType: process.env.XDG_SESSION_TYPE,
        xdgCurrentDesktop: process.env.XDG_CURRENT_DESKTOP,
      },
      "clipboard"
    );

    const restoreClipboard = () => {
      const delay = isKde && isWayland ? RESTORE_DELAYS.linux_kde_wayland : RESTORE_DELAYS.linux;
      if (originalClipboard != null) {
        return this._restoreClipboardAfterDelay(originalClipboard, {
          delayMs: delay,
          expectedText,
          restore: () => {
            if (isWayland && originalClipboard.type === "text") {
              this._writeClipboardWayland(originalClipboard.data, webContents);
            } else {
              this._restoreClipboard(originalClipboard);
            }
            if (originalPrimary != null) {
              this._writePrimarySelection(originalPrimary);
            }
          },
        });
      }
      if (originalPrimary != null) {
        return this._restoreClipboardAfterDelay(
          { type: "text", data: "" },
          {
            delayMs: delay,
            expectedText,
            restore: () => this._writePrimarySelection(originalPrimary),
          }
        );
      }
      return Promise.resolve();
    };

    // Pre-detect the target window BEFORE our window takes focus or blurs,
    // so the fast-paste binary and fallback tools know where to send keystrokes.
    const preDetectTargetWindow = () => {
      if (!xdotoolExists || (isWayland && !xwaylandAvailable)) return null;
      try {
        const result = spawnSync("xdotool", ["getactivewindow"]);
        return result.status === 0 ? result.stdout.toString().trim() || null : null;
      } catch {
        return null;
      }
    };

    const preDetectWindowClass = (windowId) => {
      if (!xdotoolExists || (isWayland && !xwaylandAvailable)) return null;
      try {
        const args = windowId
          ? ["getwindowclassname", windowId]
          : ["getactivewindow", "getwindowclassname"];
        const result = spawnSync("xdotool", args);
        return result.status === 0 ? result.stdout.toString().toLowerCase().trim() || null : null;
      } catch {
        return null;
      }
    };

    // Some terminals (notably Konsole on X11) intermittently report no WM_CLASS via
    // xdotool, leaving WM_CLASS detection blind. Fall back to the owning process
    // name from /proc/<pid>/comm so terminal-aware paste keys still get chosen.
    const preDetectWindowPid = (windowId) => {
      if (!xdotoolExists || (isWayland && !xwaylandAvailable)) return null;
      try {
        const args = windowId ? ["getwindowpid", windowId] : ["getactivewindow", "getwindowpid"];
        const result = spawnSync("xdotool", args, { timeout: 1000 });
        if (result.status !== 0) return null;
        const pid = parseInt(result.stdout.toString().trim(), 10);
        return Number.isFinite(pid) && pid > 0 ? pid : null;
      } catch {
        return null;
      }
    };

    const preDetectWindowComm = (pid) => {
      if (!pid) return null;
      try {
        return fs.readFileSync(`/proc/${pid}/comm`, "utf8").toLowerCase().trim() || null;
      } catch {
        return null;
      }
    };

    // Electron apps bundle their runtime next to the executable (resources/app.asar
    // or resources/app). Resolving the window PID to its exe via /proc spots them
    // independent of window class, so this works on KDE and X11, not just on the
    // blind-Wayland case where no class is reported at all.
    const preDetectIsElectron = (pid) => {
      if (!pid) return false;
      try {
        const dir = path.dirname(fs.readlinkSync(`/proc/${pid}/exe`));
        return (
          fs.existsSync(path.join(dir, "resources", "app.asar")) ||
          fs.existsSync(path.join(dir, "resources", "app"))
        );
      } catch {
        return false;
      }
    };

    const targetWindowId = preDetectTargetWindow();
    let detectedWindowClass = preDetectWindowClass(targetWindowId);

    if (!detectedWindowClass && isKde) {
      detectedWindowClass = this._detectKdeWindowClass();
      if (detectedWindowClass) {
        debugLogger.debug("KDE window class detected", { detectedWindowClass }, "clipboard");
      }
    }

    if (!detectedWindowClass && isHyprland) {
      detectedWindowClass = this._detectHyprlandWindowClass();
      if (detectedWindowClass) {
        debugLogger.debug("Hyprland window class detected", { detectedWindowClass }, "clipboard");
      }
    }

    const detectedWindowPid = preDetectWindowPid(targetWindowId);
    const detectedWindowComm = preDetectWindowComm(detectedWindowPid);
    const detectedIsElectron = preDetectIsElectron(detectedWindowPid);
    if (detectedIsElectron) {
      this.safeLog("🪟 Electron window detected, using Shift+Insert paste", {
        pid: detectedWindowPid,
        windowClass: detectedWindowClass,
      });
    }
    const windowSignals = [detectedWindowClass, detectedWindowComm].filter(Boolean);
    const signalsMatch = (needle) => windowSignals.some((signal) => signal.includes(needle));
    const detectedIsKonsole = signalsMatch("konsole");

    // Shift+Insert is the universal Linux paste shortcut — works in terminals and
    // GUI apps, and (unlike Ctrl+V) is not intercepted by TUI agents like Codex,
    // Claude Code, or OpenCode as "paste image". Use it whenever the target window
    // can't be classified, or for Konsole which silently drops simulated Ctrl+Shift+V.
    // Electron apps (VS Code, Cursor) host TUI terminals too, so route them to
    // Shift+Insert on any desktop environment, even when their class is detected.
    const useShiftInsert =
      detectedIsKonsole || detectedIsElectron || (isWayland && windowSignals.length === 0);
    const isTerminalTarget =
      windowSignals.length > 0 && LINUX_TERMINAL_CLASSES.some((term) => signalsMatch(term));
    const hyprlandShortcut = useShiftInsert
      ? { modifiers: "SHIFT", key: "Insert" }
      : isTerminalTarget
        ? { modifiers: "CTRL SHIFT", key: "V" }
        : { modifiers: "CTRL", key: "V" };
    const wtypeArgs = useShiftInsert
      ? ["-M", "shift", "-k", "Insert", "-m", "shift"]
      : isTerminalTarget
        ? ["-M", "ctrl", "-M", "shift", "-k", "v", "-m", "shift", "-m", "ctrl"]
        : ["-M", "ctrl", "-k", "v", "-m", "ctrl"];

    // ydotool 0.1.x (Ubuntu 24.04) uses key names; 1.0.x uses raw keycodes.
    // Wayland's physical fallback is always Shift+Insert to avoid KEY_V's layout-sensitive position.
    const buildYdotoolArgs = () => {
      const legacyYdotool = this._isYdotoolLegacy();
      if (isWayland || useShiftInsert) {
        return legacyYdotool ? ["key", "shift+Insert"] : ["key", "42:1", "110:1", "110:0", "42:0"];
      }
      if (isTerminalTarget) {
        return legacyYdotool
          ? ["key", "ctrl+shift+v"]
          : ["key", "29:1", "42:1", "47:1", "47:0", "42:0", "29:0"];
      }
      return legacyYdotool ? ["key", "ctrl+v"] : ["key", "29:1", "47:1", "47:0", "29:0"];
    };
    let ydotoolAttempted = false;

    // Konsole on X11 silently drops simulated Ctrl+Shift+V via XTest (a long-standing
    // focus/grab quirk), and the native fast-paste binary uses XTest. Route Konsole+X11
    // through the xdotool fallback instead, which sends shift+Insert with
    // windowactivate --sync and reliably reaches the target window.
    const skipFastPasteForKonsole = detectedIsKonsole && !isWayland;

    const appendModeFlag = (args) => {
      if (useShiftInsert) args.push("--shift-insert");
      else if (isTerminalTarget) args.push("--terminal");
    };

    if (isWayland && isWlroots && wtypeExists) {
      try {
        await this._runLinuxPasteCommand("wtype", wtypeArgs, "wtype");
        this.safeLog("✅ Paste successful using wtype");
        return { method: "wtype", restoreComplete: restoreClipboard() };
      } catch (error) {
        debugLogger.warn(
          "wtype paste failed, falling back",
          { error: error?.message },
          "clipboard"
        );
      }
    }

    // sendshortcut resolves keys through the compositor's keymap, so it is
    // layout-independent — but it has a known stuck-modifier bug (synthetic
    // modifiers stay latched in XKB: hyprwm/Hyprland#14099, unresolved as of
    // 0.56). wtype above is equally layout-independent and unaffected, so
    // sendshortcut is only the zero-dependency fallback. The explicit
    // "activewindow" target is the community-reported mitigation for #14099.
    if (isWayland && isHyprland && this.commandExists("hyprctl")) {
      const currentDispatcher = `hl.dsp.send_shortcut({ mods = "${hyprlandShortcut.modifiers}", key = "${hyprlandShortcut.key}", window = "activewindow" })`;
      const legacyDispatcher = `${hyprlandShortcut.modifiers}, ${hyprlandShortcut.key}, activewindow`;
      const dispatchers = [
        { args: ["dispatch", currentDispatcher], label: "hyprctl send_shortcut" },
        {
          args: ["dispatch", "sendshortcut", legacyDispatcher],
          label: "hyprctl legacy sendshortcut",
        },
      ];
      let lastDispatcherError;

      for (const dispatcher of dispatchers) {
        try {
          await this._runLinuxPasteCommand("hyprctl", dispatcher.args, dispatcher.label, {
            expectedOutput: "ok",
          });
          this.safeLog("✅ Paste shortcut dispatched by Hyprland", {
            dispatcher: dispatcher.label,
            shortcut: dispatcher.args.at(-1),
          });
          return { method: "hyprland-sendshortcut", restoreComplete: restoreClipboard() };
        } catch (error) {
          lastDispatcherError = error;
          debugLogger.debug(
            "Hyprland dispatcher failed",
            { dispatcher: dispatcher.label, error: error?.message },
            "clipboard"
          );
        }
      }

      debugLogger.warn(
        "Hyprland symbolic paste failed, falling back",
        { error: lastDispatcherError?.message },
        "clipboard"
      );
    }

    if (linuxFastPaste && !skipFastPasteForKonsole) {
      const spawnFastPaste = (args, label) =>
        this._runLinuxPasteCommand(linuxFastPaste, args, `linux-fast-paste ${label}`);

      if (isWayland) {
        const tryUinputPaste = async () => {
          if (this.uinputTimedOut) {
            throw new Error("uinput timed out earlier this session, skipping");
          }
          const args = ["--uinput", "--shift-insert"];
          try {
            await spawnFastPaste(args, "uinput");
          } catch (error) {
            // A timeout means uinput hangs in this environment (unlike a fast
            // error, which can be transient) — don't re-pay 2s on every paste.
            if (error?.message?.endsWith(" timed out")) {
              this.uinputTimedOut = true;
            }
            throw error;
          }
          this.safeLog("✅ Paste successful using native linux-fast-paste (uinput)");
          debugLogger.info(
            "Paste successful",
            { tool: "linux-fast-paste", method: "uinput", detectedWindowClass },
            "clipboard"
          );
          return { restoreComplete: restoreClipboard() };
        };

        const tryPortalPaste = async () => {
          try {
            await this._runPortalPaste(linuxFastPaste, {
              shiftInsert: useShiftInsert,
              terminal: isTerminalTarget,
            });
            this.safeLog("✅ Paste successful using linux-fast-paste --portal (RemoteDesktop)");
            return { restoreComplete: restoreClipboard() };
          } catch (portalError) {
            if (portalError?.message === "portal-denied") {
              this.portalDenied = true;
            } else if (
              portalError?.message === "portal support not compiled in" ||
              portalError?.message === "portal symbolic keyboard input unavailable"
            ) {
              this.portalUnavailable = true;
            } else {
              // Timeout or service error: the session stays broken until app
              // restart, so skip the portal from now on (#1614).
              this.portalFailed = true;
            }
            debugLogger.warn(
              "linux-fast-paste --portal failed, falling back",
              { error: portalError?.message },
              "clipboard"
            );
            return false;
          }
        };

        // KDE with XWayland: portal first because clipboard and input are both
        // on X11; uinput causes clipboard desync (X11 clipboard vs Wayland input).
        if (isKde && !this.portalDenied && !this.portalUnavailable && !this.portalFailed) {
          const portalPaste = await tryPortalPaste();
          if (portalPaste) return { method: "portal", ...portalPaste };
        }

        // GNOME: only lead with the portal when a saved token lets it run
        // silently — a tokenless portal can stall 10s+ on a permission dialog
        // (issue #494), so first-time pastes try uinput and only fall back to
        // the portal (and its dialog) when uinput is unavailable.
        const shouldPreferGnomePortal =
          isGnome &&
          !this.portalDenied &&
          !this.portalUnavailable &&
          !this.portalFailed &&
          !this.portalTokenPasteFailed &&
          !!this._readPortalToken();
        if (shouldPreferGnomePortal) {
          const portalPaste = await tryPortalPaste();
          if (portalPaste) return { method: "portal", ...portalPaste };
          this.portalTokenPasteFailed = true;
        }

        // GNOME: a running ydotoold already owns a persistent uinput device, so
        // paste through it instead of the throwaway device the binary creates per
        // paste. Mutter can take 150–500 ms to pick up a hotplugged device, but the
        // binary destroys its device ~100 ms after creation and exits 0 regardless,
        // so the keystrokes are dropped and the fallbacks never run (#956).
        if (isGnome && ydotoolDaemonRunning) {
          ydotoolAttempted = true;
          try {
            await this._runLinuxPasteCommand("ydotool", buildYdotoolArgs(), "ydotool");
            this.safeLog("✅ Paste successful using ydotool");
            debugLogger.info("Paste successful", { tool: "ydotool" }, "clipboard");
            return { method: "ydotool", restoreComplete: restoreClipboard() };
          } catch (error) {
            debugLogger.warn(
              "ydotool paste failed on GNOME, trying uinput",
              { error: error?.message },
              "clipboard"
            );
          }
        }

        try {
          const uinputPaste = await tryUinputPaste();
          return { method: "uinput", ...uinputPaste };
        } catch (uinputError) {
          debugLogger.warn("uinput paste failed", { error: uinputError?.message }, "clipboard");
        }

        if (
          isGnome &&
          !shouldPreferGnomePortal &&
          !this.portalDenied &&
          !this.portalUnavailable &&
          !this.portalFailed
        ) {
          const portalPaste = await tryPortalPaste();
          if (portalPaste) return { method: "portal", ...portalPaste };
        }

        // XTest/XWayland fallback: works for XWayland apps on any Wayland compositor
        if (xwaylandAvailable && !this.xtestTimedOut) {
          const xtestArgs = [];
          if (targetWindowId) xtestArgs.push("--window", targetWindowId);
          appendModeFlag(xtestArgs);

          try {
            await spawnFastPaste(xtestArgs, "XTest/XWayland fallback");
            this.safeLog("✅ Paste successful using native linux-fast-paste (XTest/XWayland)");
            debugLogger.info(
              "Paste successful",
              { tool: "linux-fast-paste", method: "xtest-xwayland" },
              "clipboard"
            );
            return {
              method: "xtest-xwayland",
              restoreComplete: restoreClipboard(),
            };
          } catch (xtestError) {
            if (xtestError?.message?.endsWith(" timed out")) {
              this.xtestTimedOut = true;
            }
            debugLogger.warn(
              "XTest/XWayland fallback also failed",
              { error: xtestError?.message },
              "clipboard"
            );
          }
        }

        this.safeLog("⚠️ Native linux-fast-paste failed, falling back to system tools");
      } else {
        const xtestArgs = [];
        if (targetWindowId) xtestArgs.push("--window", targetWindowId);
        appendModeFlag(xtestArgs);

        try {
          await spawnFastPaste(xtestArgs, "XTest");
          this.safeLog("✅ Paste successful using native linux-fast-paste (XTest)");
          debugLogger.info(
            "Paste successful",
            { tool: "linux-fast-paste", method: "xtest" },
            "clipboard"
          );
          return {
            method: "xtest",
            restoreComplete: restoreClipboard(),
          };
        } catch (error) {
          this.safeLog(
            `⚠️ Native linux-fast-paste failed: ${error?.message || error}, falling back to system tools`
          );
          debugLogger.warn(
            "Native linux-fast-paste failed, falling back",
            { error: error?.message },
            "clipboard"
          );
        }
      }
    }

    if (isTerminalTarget) {
      this.safeLog(`🖥️ Terminal detected: ${windowSignals.join(" | ")}`);
    }
    const pasteKeys = useShiftInsert
      ? "shift+Insert"
      : isTerminalTarget
        ? "ctrl+shift+v"
        : "ctrl+v";

    const canUseYdotool = ydotoolDaemonRunning;
    const canUseXdotool = isWayland ? xwaylandAvailable && xdotoolExists : xdotoolExists;

    // windowactivate ensures the target window (not ours) receives the keystroke
    const xdotoolArgs = targetWindowId
      ? ["windowactivate", "--sync", targetWindowId, "key", pasteKeys]
      : ["key", pasteKeys];

    if (targetWindowId) {
      this.safeLog(
        `🎯 Targeting window ID ${targetWindowId} for paste (signals: ${windowSignals.join(" | ") || "none"})`
      );
    }

    const xdotoolEntry = canUseXdotool ? [{ cmd: "xdotool", args: xdotoolArgs }] : [];
    const ydotoolEntry =
      canUseYdotool && !ydotoolAttempted ? [{ cmd: "ydotool", args: buildYdotoolArgs() }] : [];

    // Compositor-aware priority ordering. X11 and wlroots (where wtype already
    // ran): xdotool first — native on X11, no daemon needed. GNOME, KDE, or
    // unknown Wayland: ydotool (uinput) first because it reaches every window,
    // while xdotool exits 0 even when the focused window is native Wayland and
    // never receives the keystroke; its Wayland args are layout-safe Shift+Insert.
    const candidates =
      !isWayland || isWlroots
        ? [...xdotoolEntry, ...ydotoolEntry]
        : [...ydotoolEntry, ...xdotoolEntry];

    const available = candidates.filter((c) => this.commandExists(c.cmd));

    debugLogger.debug(
      "Available paste tools",
      {
        candidateTools: candidates.map((c) => c.cmd),
        availableTools: available.map((c) => c.cmd),
        targetWindowId,
        detectedWindowClass,
        detectedWindowComm,
        inTerminal: isTerminalTarget,
        useShiftInsert,
        pasteKeys,
      },
      "clipboard"
    );

    const pasteWith = (tool) =>
      new Promise((resolve, reject) => {
        const delay = isWayland ? 0 : PASTE_DELAYS.linux;

        setTimeout(() => {
          debugLogger.debug(
            "Attempting paste",
            {
              cmd: tool.cmd,
              args: tool.args,
              delay,
              isWayland,
            },
            "clipboard"
          );

          const proc = spawn(tool.cmd, tool.args);
          let stderr = "";
          let stdout = "";

          proc.stderr?.on("data", (data) => {
            stderr += data.toString();
          });

          proc.stdout?.on("data", (data) => {
            stdout += data.toString();
          });

          let timedOut = false;
          const timeoutId = setTimeout(() => {
            timedOut = true;
            killProcess(proc, "SIGKILL");
            debugLogger.warn(
              "Paste tool timed out",
              {
                cmd: tool.cmd,
                timeoutMs: 2000,
              },
              "clipboard"
            );
          }, 2000);

          proc.on("close", (code) => {
            if (timedOut) return reject(new Error(`Paste with ${tool.cmd} timed out`));
            clearTimeout(timeoutId);

            if (code === 0) {
              debugLogger.debug("Paste successful", { cmd: tool.cmd }, "clipboard");
              resolve({ restoreComplete: restoreClipboard() });
            } else {
              debugLogger.error(
                "Paste command failed",
                {
                  cmd: tool.cmd,
                  args: tool.args,
                  exitCode: code,
                  stderr: stderr.trim(),
                  stdout: stdout.trim(),
                },
                "clipboard"
              );
              reject(
                new Error(
                  `${tool.cmd} exited with code ${code}${stderr ? `: ${stderr.trim()}` : ""}`
                )
              );
            }
          });

          proc.on("error", (error) => {
            if (timedOut) return;
            clearTimeout(timeoutId);
            debugLogger.error(
              "Paste command spawn error",
              {
                cmd: tool.cmd,
                error: error.message,
                code: error.code,
              },
              "clipboard"
            );
            reject(error);
          });
        }, delay);
      });

    const failedAttempts = [];
    for (const tool of available) {
      try {
        const pasteResult = await pasteWith(tool);
        this.safeLog(`✅ Paste successful using ${tool.cmd}`);
        debugLogger.info("Paste successful", { tool: tool.cmd }, "clipboard");
        return { method: tool.cmd, ...pasteResult };
      } catch (error) {
        const failureInfo = {
          tool: tool.cmd,
          args: tool.args,
          error: error?.message || String(error),
        };
        failedAttempts.push(failureInfo);
        this.safeLog(`⚠️ Paste with ${tool.cmd} failed:`, error?.message || error);
        debugLogger.warn("Paste tool failed, trying next", failureInfo, "clipboard");
      }
    }

    debugLogger.error("All paste tools failed", { failedAttempts }, "clipboard");

    // xdotool type fallback for terminals where Ctrl+Shift+V simulation fails
    if (isTerminalTarget && xdotoolExists && !isWayland) {
      debugLogger.debug(
        "Trying xdotool type fallback for terminal",
        {
          textLength: clipboard.readText().length,
          targetWindowId,
        },
        "clipboard"
      );
      this.safeLog("🔄 Trying xdotool type fallback for terminal...");
      const textToType = clipboard.readText();
      const typeArgs = targetWindowId
        ? ["windowactivate", "--sync", targetWindowId, "type", "--clearmodifiers", "--", textToType]
        : ["type", "--clearmodifiers", "--", textToType];

      try {
        const pasteResult = await pasteWith({ cmd: "xdotool", args: typeArgs });
        this.safeLog("✅ Paste successful using xdotool type fallback");
        debugLogger.info("Terminal paste successful via xdotool type", {}, "clipboard");
        return { method: "xdotool-type", ...pasteResult };
      } catch (error) {
        const fallbackFailure = {
          tool: "xdotool type",
          args: typeArgs,
          error: error?.message || String(error),
        };
        failedAttempts.push(fallbackFailure);
        this.safeLog(`⚠️ xdotool type fallback failed:`, error?.message || error);
        debugLogger.warn("xdotool type fallback failed", fallbackFailure, "clipboard");
      }
    }

    const failureSummary =
      failedAttempts.length > 0
        ? `\n\nAttempted tools: ${failedAttempts.map((f) => `${f.tool} (${f.error})`).join(", ")}`
        : "";

    let errorMsg;
    if (isWayland) {
      if (isGnome || isKde) {
        if (!xwaylandAvailable && !ydotoolDaemonRunning) {
          errorMsg =
            "Clipboard copied, but automatic pasting on Wayland requires xdotool (with XWayland) or ydotool (with ydotoold daemon running). Please paste manually with Ctrl+V.";
        } else if (!xdotoolExists && !ydotoolDaemonRunning) {
          errorMsg =
            "Clipboard copied, but automatic pasting requires xdotool (recommended) or ydotool. Please install xdotool or paste manually with Ctrl+V.";
        } else {
          errorMsg =
            "Clipboard copied, but paste simulation failed. Please paste manually with Ctrl+V.";
        }
      } else if (isWlroots) {
        if (!wtypeExists && !xdotoolExists && !ydotoolDaemonRunning) {
          errorMsg =
            "Clipboard copied, but automatic pasting requires wtype (recommended for your compositor) or xdotool. Please install one or paste manually with Ctrl+V.";
        } else {
          errorMsg =
            "Clipboard copied, but paste simulation failed. Please paste manually with Ctrl+V.";
        }
      } else {
        errorMsg =
          "Clipboard copied, but paste simulation failed on Wayland. Please install xdotool or paste manually with Ctrl+V.";
      }
    } else {
      errorMsg =
        "Clipboard copied, but paste simulation failed on X11. Please install xdotool or paste manually with Ctrl+V.";
    }

    if (ydotoolExists && !ydotoolDaemonRunning) {
      errorMsg +=
        "\n\nNote: ydotool is installed but the ydotoold daemon is not running. Start it with: systemctl --user enable --now ydotoold";
    }

    const err = new Error(errorMsg + failureSummary);
    err.code = "PASTE_SIMULATION_FAILED";
    err.failedAttempts = failedAttempts;
    debugLogger.error(
      "Throwing paste simulation failed error",
      {
        errorMsg,
        failedAttempts,
        isWayland,
        isGnome,
        isKde,
        isWlroots,
      },
      "clipboard"
    );
    throw err;
  }

  async checkAccessibilityPermissions(silent = false) {
    if (process.platform !== "darwin") return true;

    if (!silent) {
      const now = Date.now();
      if (now < this.accessibilityCache.expiresAt && this.accessibilityCache.value !== null) {
        return this.accessibilityCache.value;
      }
    }

    const allowed = systemPreferences.isTrustedAccessibilityClient(false);

    if (!silent) {
      this.accessibilityCache = {
        value: allowed,
        expiresAt: Date.now() + ACCESSIBILITY_CHECK_TTL_MS,
      };

      if (!allowed) {
        this.showAccessibilityDialog("not allowed assistive access");
      }
    }

    return allowed;
  }

  showAccessibilityDialog(testError) {
    const isStuckPermission =
      testError.includes("not allowed assistive access") ||
      testError.includes("(-1719)") ||
      testError.includes("(-25006)");

    let dialogMessage;
    if (isStuckPermission) {
      dialogMessage = `🔒 OpenWhispr needs Accessibility permissions, but it looks like you may have OLD PERMISSIONS from a previous version.

❗ COMMON ISSUE: If you've rebuilt/reinstalled OpenWhispr, the old permissions may be "stuck" and preventing new ones.

🔧 To fix this:
1. Open System Settings → Privacy & Security → Accessibility
2. Look for ANY old "OpenWhispr" entries and REMOVE them (click the - button)
3. Also remove any entries that say "Electron" or have unclear names
4. Click the + button and manually add the NEW OpenWhispr app
5. Make sure the checkbox is enabled
6. Restart OpenWhispr

⚠️ This is especially common during development when rebuilding the app.

📝 Without this permission, text will only copy to clipboard (no automatic pasting).

Would you like to open System Settings now?`;
    } else {
      dialogMessage = `🔒 OpenWhispr needs Accessibility permissions to paste text into other applications.

📋 Current status: Clipboard copy works, but pasting (Cmd+V simulation) fails.

🔧 To fix this:
1. Open System Settings (or System Preferences on older macOS)
2. Go to Privacy & Security → Accessibility
3. Click the lock icon and enter your password
4. Add OpenWhispr to the list and check the box
5. Restart OpenWhispr

⚠️ Without this permission, dictated text will only be copied to clipboard but won't paste automatically.

💡 In production builds, this permission is required for full functionality.

Would you like to open System Settings now?`;
    }

    const permissionDialog = spawn("osascript", [
      "-e",
      `display dialog "${dialogMessage}" buttons {"Cancel", "Open System Settings"} default button "Open System Settings"`,
    ]);

    permissionDialog.on("close", (dialogCode) => {
      if (dialogCode === 0) {
        this.openSystemSettings();
      }
    });

    permissionDialog.on("error", () => {});
  }

  openSystemSettings() {
    const settingsCommands = [
      ["open", ["x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"]],
      ["open", ["-b", "com.apple.systempreferences"]],
      ["open", ["/System/Library/PreferencePanes/Security.prefPane"]],
    ];

    let commandIndex = 0;
    const tryNextCommand = () => {
      if (commandIndex < settingsCommands.length) {
        const [cmd, args] = settingsCommands[commandIndex];
        const settingsProcess = spawn(cmd, args);

        settingsProcess.on("error", (error) => {
          commandIndex++;
          tryNextCommand();
        });

        settingsProcess.on("close", (settingsCode) => {
          if (settingsCode !== 0) {
            commandIndex++;
            tryNextCommand();
          }
        });
      } else {
        spawn("open", ["-a", "System Preferences"]).on("error", () => {
          spawn("open", ["-a", "System Settings"]).on("error", () => {});
        });
      }
    };

    tryNextCommand();
  }

  preWarmAccessibility() {
    if (process.platform === "linux") {
      this.resolveLinuxFastPasteBinary();
      return;
    }
    if (process.platform !== "darwin") return;
    this.checkAccessibilityPermissions(true).catch(() => {});
    this.resolveFastPasteBinary();
  }

  async readClipboard() {
    return clipboard.readText();
  }

  async writeClipboard(text, webContents = null) {
    if (process.platform === "linux" && this._isWayland()) {
      this._writeClipboardWayland(text, webContents);
    } else {
      clipboard.writeText(text);
    }
    return { success: true };
  }

  checkPasteTools() {
    const platform = process.platform;

    if (platform === "darwin") {
      const fastPaste = this.resolveFastPasteBinary();
      return {
        platform: "darwin",
        available: true,
        method: fastPaste ? "cgevent" : "applescript",
        requiresPermission: true,
        tools: [],
      };
    }

    if (platform === "win32") {
      const winFastPaste = this.resolveWindowsFastPasteBinary();
      return {
        platform: "win32",
        available: true,
        method: winFastPaste ? "sendinput" : "powershell",
        requiresPermission: false,
        terminalAware: !!winFastPaste,
        tools: [],
      };
    }

    const { isWayland, xwaylandAvailable, isGnome, isKde, isWlroots, isHyprland } =
      getLinuxSessionInfo();
    const linuxFastPaste = this.resolveLinuxFastPasteBinary();
    const hasNativeBinary = !!linuxFastPaste;
    let portalKeysymAvailable = false;
    if (linuxFastPaste && isWayland && (isGnome || isKde)) {
      // spawnSync blocks the main process, so probe the binary only once.
      if (!this.portalKeysymChecked) {
        this.portalKeysymChecked = true;
        try {
          const result = spawnSync(linuxFastPaste, ["--capabilities"], { timeout: 1000 });
          this.portalKeysymAvailable =
            result.status === 0 &&
            result.stdout.toString().split(/\s+/).includes("portal-keysym-v1");
        } catch {}
      }
      portalKeysymAvailable = this.portalKeysymAvailable;
    }

    const tools = [];
    const hasHyprlandShortcut = isWayland && isHyprland && this.commandExists("hyprctl");
    const hasWtype = isWayland && isWlroots && this.commandExists("wtype");
    const canUseYdotool = this.commandExists("ydotool") && this._isYdotoolDaemonRunning();
    const canUseXdotool = !isWayland || xwaylandAvailable;

    if (!isWayland) {
      if (canUseXdotool && this.commandExists("xdotool")) tools.push("xdotool");
      if (canUseYdotool) tools.push("ydotool");
    } else if (isWlroots) {
      if (hasWtype) tools.push("wtype");
      if (hasHyprlandShortcut) tools.push("hyprland-sendshortcut");
      if (canUseXdotool && this.commandExists("xdotool")) tools.push("xdotool");
      if (canUseYdotool) tools.push("ydotool");
    } else {
      if (portalKeysymAvailable) tools.push("portal");
      if (canUseXdotool && this.commandExists("xdotool")) tools.push("xdotool");
      if (canUseYdotool) tools.push("ydotool");
    }

    const hasUinput = this._canAccessUinput();
    const nativeBinaryUsable = hasNativeBinary && (!isWayland || hasUinput || xwaylandAvailable);
    const available = nativeBinaryUsable || tools.length > 0;
    let recommendedInstall;
    if (!nativeBinaryUsable && tools.length === 0) {
      if (!isWayland) {
        recommendedInstall = "xdotool";
      } else if (isWlroots) {
        recommendedInstall = "wtype";
      } else {
        recommendedInstall = "xdotool";
      }
    }

    let method = null;
    if (!isWayland) {
      method = nativeBinaryUsable ? "xtest" : tools[0] || null;
    } else if (hasWtype) {
      method = "wtype";
    } else if (hasHyprlandShortcut) {
      method = "hyprland-sendshortcut";
    } else if ((isGnome || isKde) && portalKeysymAvailable) {
      method = "portal";
    } else if (nativeBinaryUsable) {
      method = "uinput";
    } else {
      method = tools[0] || null;
    }

    return {
      platform: "linux",
      available,
      method,
      requiresPermission: method === "portal",
      isWayland,
      xwaylandAvailable,
      hasNativeBinary,
      hasUinput,
      hasWtype,
      isWlroots,
      tools,
      recommendedInstall,
    };
  }
}

module.exports = ClipboardManager;
