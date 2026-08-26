const test = require("node:test");
const assert = require("node:assert/strict");

const { buildDiscordOpenUrl, isDiscordSnowflake } = require("../../src/helpers/discordDesktop");

test("accepts Discord snowflake IDs and rejects placeholders", () => {
  assert.equal(isDiscordSnowflake("123456789012345678"), true);
  assert.equal(isDiscordSnowflake("12345678901234567890"), true);
  assert.equal(isDiscordSnowflake("REPLACE_WITH_MANNY_DISCORD_USER_ID"), false);
  assert.equal(isDiscordSnowflake("Manny"), false);
  assert.equal(isDiscordSnowflake(""), false);
});

test("prefers a DM channel URL when a channel ID is present", () => {
  const result = buildDiscordOpenUrl({
    channelId: "234567890123456789",
    userId: "123456789012345678",
  });
  assert.deepEqual(result, {
    url: "discord://-/channels/@me/234567890123456789",
    method: "dm-channel",
  });
});

test("falls back to the user profile URL", () => {
  const result = buildDiscordOpenUrl({ userId: "123456789012345678" });
  assert.deepEqual(result, {
    url: "discord://-/users/123456789012345678",
    method: "user-profile",
  });
});

test("returns no URL when IDs are missing or invalid", () => {
  assert.deepEqual(buildDiscordOpenUrl({}), { url: null, method: null });
  assert.deepEqual(buildDiscordOpenUrl({ userId: "Manny" }), { url: null, method: null });
});
