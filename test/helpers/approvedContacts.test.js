const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  describeContactResolutionError,
  isPlaceholderContactId,
  parseDiscordMessageCommand,
  resolveApprovedContact,
} = require("../../src/helpers/approvedContacts");

const REAL_USER_ID = "123456789012345678";
const REAL_CHANNEL_ID = "234567890123456789";

function withContactsFile(contacts, fn) {
  return async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-contacts-"));
    const filePath = path.join(dir, "contacts.local.json");
    fs.writeFileSync(filePath, JSON.stringify({ contacts }));
    const previous = process.env.OPENWHISPR_CONTACTS_PATH;
    process.env.OPENWHISPR_CONTACTS_PATH = filePath;
    try {
      await fn(filePath);
    } finally {
      if (previous === undefined) delete process.env.OPENWHISPR_CONTACTS_PATH;
      else process.env.OPENWHISPR_CONTACTS_PATH = previous;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

test("parseDiscordMessageCommand keeps a single-word alias and optional body", () => {
  assert.deepEqual(parseDiscordMessageCommand("message manny"), {
    alias: "manny",
    body: "",
  });
  assert.deepEqual(parseDiscordMessageCommand("message manny hey are you free"), {
    alias: "manny",
    body: "hey are you free",
  });
  assert.equal(parseDiscordMessageCommand("switch to manny"), null);
});

test("placeholder and example IDs are rejected", () => {
  assert.equal(isPlaceholderContactId("REPLACE_WITH_MANNY_DISCORD_USER_ID"), true);
  assert.equal(isPlaceholderContactId("todo"), true);
  assert.equal(isPlaceholderContactId(REAL_USER_ID), false);
});

test(
  "resolveApprovedContact refuses placeholder Discord IDs",
  withContactsFile(
    [
      {
        alias: "manny",
        discord: {
          userId: "REPLACE_WITH_MANNY_DISCORD_USER_ID",
          displayName: "Manny",
        },
      },
    ],
    () => {
      const result = resolveApprovedContact("manny", "discord");
      assert.equal(result.success, false);
      assert.equal(result.error, "contact_platform_id_missing");
      assert.match(
        describeContactResolutionError(result.error, "manny"),
        /contacts\.local\.json/i
      );
    }
  )
);

test(
  "resolveApprovedContact refuses unknown aliases",
  withContactsFile([], () => {
    const result = resolveApprovedContact("stranger", "discord");
    assert.equal(result.success, false);
    assert.equal(result.error, "contact_not_approved");
  })
);

test(
  "resolveApprovedContact returns snowflake user and optional channel IDs",
  withContactsFile(
    [
      {
        alias: "manny",
        discord: {
          userId: REAL_USER_ID,
          channelId: REAL_CHANNEL_ID,
          displayName: "Manny",
        },
      },
    ],
    () => {
      const result = resolveApprovedContact("Manny", "discord");
      assert.equal(result.success, true);
      assert.equal(result.alias, "manny");
      assert.equal(result.userId, REAL_USER_ID);
      assert.equal(result.channelId, REAL_CHANNEL_ID);
      assert.equal(result.displayName, "Manny");
    }
  )
);

test(
  "resolveApprovedContact drops a non-snowflake channel ID but keeps a valid user ID",
  withContactsFile(
    [
      {
        alias: "havoc",
        discord: {
          userId: REAL_USER_ID,
          channelId: "not-an-id",
          displayName: "Havoc",
        },
      },
    ],
    () => {
      const result = resolveApprovedContact("havoc", "discord");
      assert.equal(result.success, true);
      assert.equal(result.channelId, "");
      assert.equal(result.userId, REAL_USER_ID);
    }
  )
);
