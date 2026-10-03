const fs = require("fs");
const path = require("path");
const { isDiscordSnowflake } = require("./discordDesktop");

function normalizeContactAlias(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9'-]+/g, " ")
    .replace(/\s+/g, " ");
}

function isPlaceholderContactId(value) {
  return /^\s*(?:replace[_\s-]*with|todo|placeholder|example|fake|test[_\s-]*id)/i.test(
    String(value || "")
  );
}

function getContactRegistryCandidatePaths() {
  const candidates = [];
  if (process.env.OPENWHISPR_CONTACTS_PATH) {
    candidates.push(process.env.OPENWHISPR_CONTACTS_PATH);
  }
  candidates.push(path.join(process.cwd(), "contacts.local.json"));
  return [...new Set(candidates.filter(Boolean))];
}

function loadApprovedContactRegistry() {
  for (const filePath of getContactRegistryCandidatePaths()) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      const contacts = Array.isArray(parsed?.contacts) ? parsed.contacts : [];
      return { filePath, contacts };
    } catch (error) {
      return { error: error.message, contacts: [] };
    }
  }
  return { contacts: [] };
}

function parseDiscordMessageCommand(normalized) {
  const match = String(normalized || "").match(/^message ([a-z][a-z0-9'-]{0,31})(?:\s+(.+))?$/i);
  if (!match) return null;
  return {
    alias: match[1].trim(),
    body: String(match[2] || "").trim(),
  };
}

function readOptionalSnowflake(value) {
  const text = String(value || "").trim();
  if (!text || isPlaceholderContactId(text) || !isDiscordSnowflake(text)) return "";
  return text;
}

function resolveApprovedContact(alias, platform) {
  const normalizedAlias = normalizeContactAlias(alias);
  if (!normalizedAlias) return { success: false, error: "missing_contact_alias" };
  const registry = loadApprovedContactRegistry();
  if (registry.error) {
    return { success: false, error: "contact_registry_invalid", detail: registry.error };
  }
  const matches = registry.contacts.filter((contact) =>
    [contact?.alias, ...(Array.isArray(contact?.aliases) ? contact.aliases : [])].some(
      (value) => normalizeContactAlias(value) === normalizedAlias
    )
  );
  if (matches.length === 0) return { success: false, error: "contact_not_approved" };
  if (matches.length > 1) return { success: false, error: "contact_alias_ambiguous" };

  const contact = matches[0];
  const platformIdentity = contact?.[platform];
  const userId = String(platformIdentity?.userId || "").trim();
  if (!userId || isPlaceholderContactId(userId)) {
    return { success: false, error: "contact_platform_id_missing" };
  }
  if (platform === "discord" && !isDiscordSnowflake(userId)) {
    return { success: false, error: "contact_platform_id_missing" };
  }

  const displayName = String(platformIdentity.displayName || platformIdentity.handle || "").trim();
  if (!displayName) return { success: false, error: "contact_display_name_missing" };

  // Discord's accessibility tree may expose either the display name or the
  // account handle as a message author. Keep both approved forms together so
  // inbound readback can match the selected contact without guessing who the
  // local user is.
  const readbackAuthors = [displayName, String(platformIdentity.handle || "").trim()].filter(
    (value, index, values) => value && values.indexOf(value) === index
  );

  return {
    success: true,
    alias: normalizeContactAlias(contact.alias),
    readbackEnabled: contact.readbackEnabled !== false,
    displayName,
    userId,
    channelId: platform === "discord" ? readOptionalSnowflake(platformIdentity.channelId) : "",
    platform,
    readbackAuthors,
    registryPath: registry.filePath,
  };
}

function describeContactResolutionError(error, alias, platform = "discord") {
  const name = alias || "that contact";
  const platformLabel = platform === "teams" ? "Teams" : "Discord";
  switch (error) {
    case "contact_not_approved":
      return `${name} is not in your approved contacts.`;
    case "contact_alias_ambiguous":
      return `${name} matches more than one approved contact.`;
    case "contact_platform_id_missing":
      return `${name} needs a real ${platformLabel} ID in contacts.local.json.`;
    case "contact_display_name_missing":
      return `${name} has no ${platformLabel} display name to open.`;
    case "contact_registry_invalid":
      return "Your approved contacts file is invalid.";
    case "missing_contact_alias":
      return "I didn't catch a contact name.";
    default:
      return "Could not resolve that approved contact.";
  }
}

module.exports = {
  describeContactResolutionError,
  getContactRegistryCandidatePaths,
  isPlaceholderContactId,
  loadApprovedContactRegistry,
  normalizeContactAlias,
  parseDiscordMessageCommand,
  resolveApprovedContact,
};
