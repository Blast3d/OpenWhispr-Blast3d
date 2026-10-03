const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  createDiscordNotificationTransport,
  runDesktop,
  desktopHelperPath,
} = require("../../src/helpers/discordNotificationTransport");
const contact = {
  userId: "123456789012345678",
  channelId: "234567890123456789",
  displayName: "Self",
};
function fixture(states, options = {}) {
  let time = 0;
  let locked = false;
  let queue = Promise.resolve();
  const actions = [];
  const urls = [];
  const transport = createDiscordNotificationTransport({
    openExternal: async (url) => {
      assert.equal(locked, true);
      urls.push(url);
    },
    serialize: (fn) => {
      const result = queue.then(async () => {
        locked = true;
        try {
          return await fn();
        } finally {
          locked = false;
        }
      });
      queue = result.catch(() => {});
      return result;
    },
    desktop: async (payload) => {
      assert.equal(locked, true);
      actions.push(payload.action);
      return payload.action === "send"
        ? { success: true }
        : states.shift() || { status: "ringing", token: "a" };
    },
    wait: async (ms) => {
      time += ms;
      options.onWait?.();
    },
    now: () => time,
    ringTimeoutMs: 1200,
  });
  return { transport, actions, urls };
}

test("answered peer returns without any disconnect action", async () => {
  const f = fixture([
    { status: "ringing", started: true, token: "a" },
    { status: "answered", token: "a" },
  ]);
  assert.equal(
    (
      await f.transport.call(contact, {
        signal: new AbortController().signal,
        authorize: () => true,
      })
    ).status,
    "answered"
  );
  assert.deepEqual(f.actions, ["call", "status"]);
  assert.match(f.urls[0], /^discord:\/\/-\/channels\/@me\/234567890123456789$/);
});

test("unanswered call expires without invoking Disconnect", async () => {
  const f = fixture([{ status: "ringing", started: true, token: "a" }]);
  assert.equal(
    (
      await f.transport.call(contact, {
        signal: new AbortController().signal,
        authorize: () => true,
      })
    ).status,
    "unanswered"
  );
  assert.ok(f.actions.every((action) => ["call", "status"].includes(action)));
});

test("answer on final status poll wins over deadline", async () => {
  const f = fixture([
    { status: "ringing", started: true, token: "a" },
    { status: "ringing", token: "a" },
    { status: "answered", token: "a" },
  ]);
  assert.equal(
    (
      await f.transport.call(contact, {
        signal: new AbortController().signal,
        authorize: () => true,
      })
    ).status,
    "answered"
  );
});

test("desktop effects hold the shared operation lock while ringing yields to a queued send", async () => {
  const f = fixture([
    { status: "ringing", started: true, token: "a" },
    { status: "answered", token: "a" },
  ]);
  await Promise.all([
    f.transport.call(contact, { signal: new AbortController().signal, authorize: () => true }),
    f.transport.send(contact, "Done", { authorize: () => true }),
  ]);
  assert.deepEqual(f.actions, ["call", "send", "status"]);
});

test("abort before start has no desktop effect, and missing DM ID is refused", async () => {
  const f = fixture([]);
  const controller = new AbortController();
  controller.abort();
  await f.transport.call(contact, { signal: controller.signal, authorize: () => true });
  assert.equal(f.actions.length + f.urls.length, 0);
  assert.deepEqual(
    await f.transport.send({ ...contact, channelId: "" }, "Done", { authorize: () => true }),
    { success: false, uncertain: false, status: "unavailable", reason: "navigation_failed" }
  );
});

test("packaged desktop helper resolves only the exact app ASAR directory to an unpacked absolute file", () => {
  const resourcesPath = path.resolve("candidate", "resources");
  const helperDirectory = path.join(resourcesPath, "app.asar", "src", "helpers");
  assert.equal(
    desktopHelperPath({ resourcesPath, helperDirectory }),
    path.join(
      resourcesPath,
      "app.asar.unpacked",
      "src",
      "helpers",
      "windows-discord-notification.ps1"
    )
  );
  for (const other of [
    path.resolve("other", "app.asar", "src", "helpers"),
    path.join(resourcesPath, "app.asar.backup", "src", "helpers"),
  ]) {
    assert.equal(
      desktopHelperPath({ resourcesPath, helperDirectory: other }),
      path.join(other, "windows-discord-notification.ps1")
    );
  }
});

test("call token replacement is not treated as an answered owned call", async () => {
  const f = fixture([
    { status: "ringing", started: true, token: "a" },
    { status: "answered", token: "b" },
  ]);
  assert.equal(
    (
      await f.transport.call(contact, {
        signal: new AbortController().signal,
        authorize: () => true,
      })
    ).status,
    "unavailable"
  );
});

test("starting a call allows the desktop to leave its initial idle frame", async () => {
  const f = fixture([
    { status: "idle", started: true },
    { status: "ringing", token: "connection" },
    { status: "answered", token: "connection" },
  ]);
  assert.equal(
    (
      await f.transport.call(contact, {
        signal: new AbortController().signal,
        authorize: () => true,
      })
    ).status,
    "answered"
  );
  assert.deepEqual(f.actions, ["call", "status", "status"]);
});

test("idle after observing the active call stops polling without redialing", async () => {
  const f = fixture([
    { status: "unknown", started: true, token: "connection" },
    { status: "idle", reason: "no_local_call" },
  ]);
  const result = await f.transport.call(contact, {
    signal: new AbortController().signal,
    authorize: () => true,
  });
  assert.equal(result.status, "unavailable");
  assert.equal(result.reason, "no_local_call");
  assert.deepEqual(f.actions, ["call", "status"]);
});

test("an already answered approved call is reused without polling or dialing", async () => {
  const f = fixture([{ status: "answered", token: "connection" }]);
  assert.equal(
    (
      await f.transport.call(contact, {
        signal: new AbortController().signal,
        authorize: () => true,
      })
    ).status,
    "answered"
  );
  assert.deepEqual(f.actions, ["call"]);
});

test(
  "actual PowerShell detector uses voice participants and approved handles, not presence badges",
  { skip: process.platform !== "win32" },
  () => {
    const { spawnSync } = require("node:child_process");
    const n = (type, name = "", children = [], extra = {}) => ({ type, name, children, ...extra });
    const participant = (name, extra = {}) =>
      n(
        "ListItem",
        "",
        [
          n("Group", "", [
            n("Button", name, [], { class: "focusTarget_fixture", hidden: extra.hidden }),
            ...(extra.avatar ? [n("Image", "", [], { class: "voiceAvatar_fixture" })] : []),
          ]),
        ],
        { class: "transition_fixture participant_fixture", hidden: extra.hiddenRow }
      );
    const snapshot = (options = {}) =>
      n("Pane", "Approved DM", [
        n("Group", "User status and settings", [
          ...(options.disconnected
            ? []
            : [
                n("Button", "Voice Details Voice Connected", [], { runtimeId: [42, 7] }),
                n("Hyperlink", options.otherCall ? "Other" : "Self"),
                n("Button", "Disconnect"),
              ]),
        ]),
        ...(options.disconnected || options.otherCall ? [n("Button", "Start Voice Call")] : []),
        n("Group", "In a call (Self)", [], { runtimeId: options.badgeId || [42, 999] }),
        n("Button", "Self"), // DM header is never remote-answer proof.
        ...(!options.noRegion && !options.disconnected
          ? [
              n(
                "List",
                "",
                [
                  participant("sender_handle"),
                  ...(options.localOnly
                    ? []
                    : [
                        participant(
                          options.wrongPeer
                            ? "someone_else"
                            : options.muted
                              ? "self_handle, Muted"
                              : options.unknownSuffix
                                ? "self_handle, Unrecognized"
                                : "self_handle",
                          {
                            hidden: options.hiddenPeer,
                            avatar: options.avatar,
                            hiddenRow: options.hiddenRow,
                          }
                        ),
                      ]),
                  ...(options.thirdPeer ? [participant("another_person")] : []),
                  ...(options.ringing ? [n("Text", "Ringing")] : []),
                ],
                { class: "root_fixture voiceCallWrapper_fixture" }
              ),
            ]
          : []),
      ]);
    const definitions = [
      ["answered handle", {}, "answered"],
      ["changed presence badge", { badgeId: [42, 1000] }, "answered"],
      ["local Voice Connected alone", { localOnly: true }, "unknown"],
      ["presence and DM header only", { noRegion: true }, "unknown"],
      ["wrong active voice target", { otherCall: true }, "unknown"],
      ["wrong participant", { wrongPeer: true }, "unknown"],
      ["offscreen participant", { hiddenPeer: true }, "unknown"],
      [
        "visible muted avatar with offscreen focus label",
        { muted: true, hiddenPeer: true, avatar: true },
        "answered",
      ],
      [
        "hidden participant row remains rejected",
        { muted: true, hiddenPeer: true, avatar: true, hiddenRow: true },
        "unknown",
      ],
      [
        "unrecognized participant suffix remains rejected",
        { unknownSuffix: true, avatar: true },
        "unknown",
      ],
      ["unexpected third participant", { thirdPeer: true }, "unknown"],
      ["ringing recipient tile", { ringing: true }, "ringing"],
      ["disconnected", { disconnected: true }, "idle"],
    ];
    const cases = definitions.map(([name, options]) => ({
      name,
      tree: snapshot(options),
      contact: { displayName: "Self", readbackAuthors: ["Self", "self_handle"] },
    }));
    const result = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-File",
        path.join(__dirname, "../fixtures/discord-notification-call-state.ps1"),
      ],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: 10000,
        input: JSON.stringify(cases),
        env: {
          ...process.env,
          NOTIFICATION_HELPER_TEST: path.join(
            __dirname,
            "../../src/helpers/windows-discord-notification.ps1"
          ),
        },
      }
    );
    assert.equal(result.status, 0, result.stderr);
    const actual = JSON.parse(result.stdout);
    definitions.forEach(([name, , expected], i) =>
      assert.equal(actual[i].result.status, expected, name)
    );
    assert.equal(
      actual[0].result.token,
      actual[1].result.token,
      "presence changes must not replace the connection token"
    );
  }
);

test("unsupported platforms fail without starting a helper", async () => {
  const result = await runDesktop(
    { action: "send" },
    {
      platform: "linux",
      spawnImpl: () => {
        throw new Error("must not run");
      },
    }
  );
  assert.equal(result.success, false);
});

test("configured sender is checked on call, status and message operations", async () => {
  const payloads = [];
  const transport = createDiscordNotificationTransport({
    senderDisplayName: "ExampleRouter",
    openExternal: async () => {},
    serialize: (fn) => fn(),
    wait: async () => {},
    desktop: async (payload) => {
      payloads.push(payload);
      if (payload.action === "call") return { status: "ringing", started: true };
      if (payload.action === "status") return { status: "answered" };
      return { success: true };
    },
  });
  await transport.call(contact, { signal: new AbortController().signal, authorize: () => true });
  await transport.send(contact, "Done", { authorize: () => true });
  assert.deepEqual(
    payloads.map((p) => p.action),
    ["call", "status", "send"]
  );
  assert.ok(payloads.every((p) => p.senderDisplayName === "ExampleRouter"));
});

test(
  "Discord empty-composer sentinel is accepted without ignoring real drafts",
  { skip: process.platform !== "win32" },
  () => {
    const { spawnSync } = require("node:child_process");
    const helper = path.join(__dirname, "../../src/helpers/windows-discord-notification.ps1");
    const script = `$tokens=$null; $errors=$null; $ast=[System.Management.Automation.Language.Parser]::ParseFile($env:NOTIFICATION_HELPER_TEST,[ref]$tokens,[ref]$errors); if($errors.Count){throw 'parse failed'}; $fn=$ast.Find({param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'EmptyComposer'},$true); . ([scriptblock]::Create($fn.Extent.Text)); if(-not (EmptyComposer ([char]0xFEFF + "\n"))){throw 'empty sentinel rejected'}; if(EmptyComposer ([char]0xFEFF + 'real draft')){throw 'draft ignored'}; if(EmptyComposer ([string][char]0x200B)){throw 'unobserved hidden text ignored'}; 'passed'`;
    const result = spawnSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: 10000,
        env: { ...process.env, NOTIFICATION_HELPER_TEST: helper },
      }
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /passed/);
  }
);

test("desktop helper contains no automatic disconnect or token-based Discord API", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../../src/helpers/windows-discord-notification.ps1"),
    "utf8"
  );
  assert.equal(source.includes("cancel-ringing"), false);
  assert.equal(source.includes("discord.com/api"), false);
  assert.equal(source.includes("SendWait('{ENTER}')"), true);
  assert.match(source, /draft preserved unsent/);
});
