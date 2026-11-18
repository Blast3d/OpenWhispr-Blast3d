const test = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

test(
  "discord-notification-refresh: production Refresh and ApprovedComposer fixture verification",
  { skip: process.platform !== "win32" },
  async (t) => {
    const fixturePath = path.resolve(__dirname, "../fixtures/discord-notification-refresh.ps1");
    const defaultHelperPath = path.resolve(
      __dirname,
      "../../src/helpers/windows-discord-notification.ps1"
    );
    const helperPath = process.env.NOTIFICATION_HELPER_TEST || defaultHelperPath;

    const CHANNEL_ID = "234567890123456789";
    const FOREIGN_CHANNEL_ID = "876543210987654321";
    const MSG_ID_1 = `chat-messages-${CHANNEL_ID}-345678901234567890`;
    const MSG_ID_2 = `chat-messages-${CHANNEL_ID}-345678901234567891`;
    const FOREIGN_MSG_ID = `chat-messages-${FOREIGN_CHANNEL_ID}-456789012345678901`;
    const SENDER_NAME = "SyntheticSender";
    const COMPOSER_NAME = "Message @SyntheticRecipient";

    const cases = [
      {
        name: "no-sender-all-ids-match",
        channelId: CHANNEL_ID,
        senderDisplayName: "",
        tree: {
          type: "Pane",
          children: [
            { type: "ListItem", automationId: MSG_ID_1 },
            { type: "ListItem", automationId: MSG_ID_2 },
          ],
        },
      },
      {
        name: "sender-present-once",
        channelId: CHANNEL_ID,
        senderDisplayName: SENDER_NAME,
        tree: {
          type: "Pane",
          children: [
            {
              type: "Group",
              name: "User status and settings",
              children: [{ type: "Text", name: SENDER_NAME }],
            },
            { type: "ListItem", automationId: MSG_ID_1 },
          ],
        },
      },
      {
        name: "sender-case-differs",
        channelId: CHANNEL_ID,
        senderDisplayName: SENDER_NAME,
        tree: {
          type: "Pane",
          children: [
            {
              type: "Group",
              name: "User status and settings",
              children: [{ type: "Text", name: SENDER_NAME.toLowerCase() }],
            },
            { type: "ListItem", automationId: MSG_ID_1 },
          ],
        },
      },
      {
        name: "sender-offscreen",
        channelId: CHANNEL_ID,
        senderDisplayName: SENDER_NAME,
        tree: {
          type: "Pane",
          children: [
            {
              type: "Group",
              name: "User status and settings",
              children: [{ type: "Text", name: SENDER_NAME, hidden: true }],
            },
            { type: "ListItem", automationId: MSG_ID_1 },
          ],
        },
      },
      {
        name: "sender-twice",
        channelId: CHANNEL_ID,
        senderDisplayName: SENDER_NAME,
        tree: {
          type: "Pane",
          children: [
            {
              type: "Group",
              name: "User status and settings",
              children: [
                { type: "Text", name: SENDER_NAME },
                { type: "Text", name: SENDER_NAME },
              ],
            },
            { type: "ListItem", automationId: MSG_ID_1 },
          ],
        },
      },
      {
        name: "zero-account-areas",
        channelId: CHANNEL_ID,
        senderDisplayName: SENDER_NAME,
        tree: {
          type: "Pane",
          children: [{ type: "ListItem", automationId: MSG_ID_1 }],
        },
      },
      {
        name: "two-account-areas",
        channelId: CHANNEL_ID,
        senderDisplayName: SENDER_NAME,
        tree: {
          type: "Pane",
          children: [
            {
              type: "Group",
              name: "User status and settings",
              children: [{ type: "Text", name: SENDER_NAME }],
            },
            {
              type: "Group",
              name: "User status and settings",
              children: [{ type: "Text", name: SENDER_NAME }],
            },
            { type: "ListItem", automationId: MSG_ID_1 },
          ],
        },
      },
      {
        name: "zero-message-ids",
        channelId: CHANNEL_ID,
        senderDisplayName: "",
        tree: {
          type: "Pane",
          children: [],
        },
      },
      {
        name: "one-foreign-visible-id",
        channelId: CHANNEL_ID,
        senderDisplayName: "",
        tree: {
          type: "Pane",
          children: [{ type: "ListItem", automationId: FOREIGN_MSG_ID }],
        },
      },
      {
        name: "foreign-offscreen-id-ignored",
        channelId: CHANNEL_ID,
        senderDisplayName: "",
        tree: {
          type: "Pane",
          children: [
            { type: "ListItem", automationId: MSG_ID_1 },
            { type: "ListItem", automationId: FOREIGN_MSG_ID, hidden: true },
          ],
        },
      },
      {
        name: "stale-leak-preceding-valid-case",
        channelId: CHANNEL_ID,
        senderDisplayName: SENDER_NAME,
        tree: {
          type: "Pane",
          children: [
            {
              type: "Group",
              name: "User status and settings",
              children: [{ type: "Text", name: SENDER_NAME }],
            },
            { type: "ListItem", automationId: MSG_ID_1 },
          ],
        },
      },
      {
        name: "stale-leak-next-case-zero-ids-fails",
        channelId: CHANNEL_ID,
        senderDisplayName: "",
        tree: {
          type: "Pane",
          children: [],
        },
      },
      {
        name: "stale-leak-preceding-valid-case-2",
        channelId: CHANNEL_ID,
        senderDisplayName: SENDER_NAME,
        tree: {
          type: "Pane",
          children: [
            {
              type: "Group",
              name: "User status and settings",
              children: [{ type: "Text", name: SENDER_NAME }],
            },
            { type: "ListItem", automationId: MSG_ID_1 },
          ],
        },
      },
      {
        name: "stale-leak-next-case-failing-sender-empty-ids",
        channelId: CHANNEL_ID,
        senderDisplayName: SENDER_NAME,
        tree: {
          type: "Pane",
          children: [],
        },
      },
      {
        name: "stale-leak-explicit-injection-cleared",
        channelId: CHANNEL_ID,
        senderDisplayName: "",
        injectStale: true,
        tree: {
          type: "Pane",
          children: [],
        },
      },
      {
        name: "composer-one-visible-edit",
        action: "ApprovedComposer",
        channelId: CHANNEL_ID,
        senderDisplayName: "",
        tree: {
          type: "Pane",
          children: [
            { type: "ListItem", automationId: MSG_ID_1 },
            { type: "Edit", name: COMPOSER_NAME, automationId: "composer-1" },
          ],
        },
      },
      {
        name: "composer-two-edits-throw",
        action: "ApprovedComposer",
        channelId: CHANNEL_ID,
        senderDisplayName: "",
        tree: {
          type: "Pane",
          children: [
            { type: "ListItem", automationId: MSG_ID_1 },
            { type: "Edit", name: COMPOSER_NAME, automationId: "composer-1" },
            { type: "Edit", name: `${COMPOSER_NAME} 2`, automationId: "composer-2" },
          ],
        },
      },
      {
        name: "composer-hidden-edit-throws",
        action: "ApprovedComposer",
        channelId: CHANNEL_ID,
        senderDisplayName: "",
        tree: {
          type: "Pane",
          children: [
            { type: "ListItem", automationId: MSG_ID_1 },
            { type: "Edit", name: COMPOSER_NAME, automationId: "composer-1", hidden: true },
          ],
        },
      },
    ];

    const child = spawnSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-File", fixturePath],
      {
        input: JSON.stringify(cases),
        encoding: "utf8",
        env: {
          ...process.env,
          NOTIFICATION_HELPER_TEST: helperPath,
        },
      }
    );

    if (child.error) {
      throw child.error;
    }
    assert.strictEqual(
      child.status,
      0,
      `PowerShell fixture exited with code ${child.status}:\n${child.stderr || child.stdout}`
    );

    const cleanStdout = child.stdout.trim().replace(/^\uFEFF/, "");
    let rawResults;
    try {
      rawResults = JSON.parse(cleanStdout);
    } catch (err) {
      throw new Error(
        `Failed to parse fixture output as JSON:\n${cleanStdout}\nError: ${err.message}`
      );
    }

    const resultsList = Array.isArray(rawResults) ? rawResults : [rawResults];
    const results = resultsList.map((r) => ({
      ...r,
      messageIds: Array.isArray(r.messageIds) ? r.messageIds : r.messageIds ? [r.messageIds] : [],
    }));

    const byName = new Map(results.map((r) => [r.name, r]));

    await t.test("no sender and all IDs match (ok)", () => {
      const res = byName.get("no-sender-all-ids-match");
      assert.ok(res, "Case result must exist");
      assert.strictEqual(res.ok, true);
      assert.strictEqual(res.stage, "verify_channel");
      assert.deepStrictEqual(res.messageIds, [MSG_ID_1, MSG_ID_2]);
      assert.strictEqual(res.composer, null);
    });

    await t.test("sender present once (ok)", () => {
      const res = byName.get("sender-present-once");
      assert.ok(res, "Case result must exist");
      assert.strictEqual(res.ok, true);
      assert.strictEqual(res.stage, "verify_channel");
      assert.deepStrictEqual(res.messageIds, [MSG_ID_1]);
      assert.strictEqual(res.composer, null);
    });

    await t.test("sender case differs (fails at verify_sender)", () => {
      const res = byName.get("sender-case-differs");
      assert.ok(res, "Case result must exist");
      assert.strictEqual(res.ok, false);
      assert.strictEqual(res.stage, "verify_sender");
    });

    await t.test("sender offscreen (fails at verify_sender)", () => {
      const res = byName.get("sender-offscreen");
      assert.ok(res, "Case result must exist");
      assert.strictEqual(res.ok, false);
      assert.strictEqual(res.stage, "verify_sender");
    });

    await t.test("sender twice (fails at verify_sender)", () => {
      const res = byName.get("sender-twice");
      assert.ok(res, "Case result must exist");
      assert.strictEqual(res.ok, false);
      assert.strictEqual(res.stage, "verify_sender");
    });

    await t.test("zero account areas (fails at verify_sender)", () => {
      const res = byName.get("zero-account-areas");
      assert.ok(res, "Case result must exist");
      assert.strictEqual(res.ok, false);
      assert.strictEqual(res.stage, "verify_sender");
    });

    await t.test("two account areas (fails at verify_sender)", () => {
      const res = byName.get("two-account-areas");
      assert.ok(res, "Case result must exist");
      assert.strictEqual(res.ok, false);
      assert.strictEqual(res.stage, "verify_sender");
    });

    await t.test("zero IDs (fail at verify_channel)", () => {
      const res = byName.get("zero-message-ids");
      assert.ok(res, "Case result must exist");
      assert.strictEqual(res.ok, false);
      assert.strictEqual(res.stage, "verify_channel");
    });

    await t.test("one foreign visible ID (fail at verify_channel)", () => {
      const res = byName.get("one-foreign-visible-id");
      assert.ok(res, "Case result must exist");
      assert.strictEqual(res.ok, false);
      assert.strictEqual(res.stage, "verify_channel");
    });

    await t.test("a foreign but offscreen ID is ignored (ok)", () => {
      const res = byName.get("foreign-offscreen-id-ignored");
      assert.ok(res, "Case result must exist");
      assert.strictEqual(res.ok, true);
      assert.strictEqual(res.stage, "verify_channel");
      assert.deepStrictEqual(res.messageIds, [MSG_ID_1]);
    });

    await t.test("stale $script:callIndex and $script:messageIds never leak into next case", () => {
      const preceding1 = byName.get("stale-leak-preceding-valid-case");
      assert.ok(preceding1);
      assert.strictEqual(preceding1.ok, true);
      assert.deepStrictEqual(preceding1.messageIds, [MSG_ID_1]);

      const nextZero = byName.get("stale-leak-next-case-zero-ids-fails");
      assert.ok(nextZero);
      assert.strictEqual(nextZero.ok, false);
      assert.strictEqual(nextZero.stage, "verify_channel");
      assert.deepStrictEqual(nextZero.messageIds, []);

      const preceding2 = byName.get("stale-leak-preceding-valid-case-2");
      assert.ok(preceding2);
      assert.strictEqual(preceding2.ok, true);
      assert.deepStrictEqual(preceding2.messageIds, [MSG_ID_1]);

      const nextSenderFail = byName.get("stale-leak-next-case-failing-sender-empty-ids");
      assert.ok(nextSenderFail);
      assert.strictEqual(nextSenderFail.ok, false);
      assert.strictEqual(nextSenderFail.stage, "verify_sender");
      assert.deepStrictEqual(nextSenderFail.messageIds, []);

      const injected = byName.get("stale-leak-explicit-injection-cleared");
      assert.ok(injected);
      assert.strictEqual(injected.ok, false);
      assert.strictEqual(injected.stage, "verify_channel");
      assert.deepStrictEqual(injected.messageIds, []);
    });

    await t.test("composer: one visible edit returned", () => {
      const res = byName.get("composer-one-visible-edit");
      assert.ok(res);
      assert.strictEqual(res.ok, true);
      assert.strictEqual(res.stage, "verify_composer");
      assert.ok(res.composer);
      assert.strictEqual(res.composer.name, COMPOSER_NAME);
      assert.strictEqual(res.composer.automationId, "composer-1");
    });

    await t.test("composer: two edits throw at verify_composer", () => {
      const res = byName.get("composer-two-edits-throw");
      assert.ok(res);
      assert.strictEqual(res.ok, false);
      assert.strictEqual(res.stage, "verify_composer");
      assert.strictEqual(res.composer, null);
    });

    await t.test("composer: a hidden edit throws at verify_composer", () => {
      const res = byName.get("composer-hidden-edit-throws");
      assert.ok(res);
      assert.strictEqual(res.ok, false);
      assert.strictEqual(res.stage, "verify_composer");
      assert.strictEqual(res.composer, null);
    });
  }
);
