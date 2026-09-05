// No Electron dependency: tests always use explicit temporary paths. IPC chooses
// the configured path; renderers cannot request arbitrary filesystem writes.
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { normalizeContactAlias } = require("./approvedContacts");
const { isDiscordSnowflake } = require("./discordDesktop");

function readContactDocument(filePath) {
  const raw = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : null;
  const document = raw === null ? { contacts: [] } : JSON.parse(raw);
  if (!document || typeof document !== "object" || !Array.isArray(document.contacts)) {
    throw new Error("Approved contacts file must contain a contacts array.");
  }
  return {
    filePath,
    contacts: document.contacts,
    revision: raw === null ? null : createHash("sha256").update(raw).digest("hex"),
  };
}

function validateContacts(contacts) {
  if (!Array.isArray(contacts) || contacts.length > 500)
    throw new Error("Provide at most 500 contacts.");
  const aliases = new Set();
  for (const contact of contacts) {
    if (!contact || typeof contact !== "object" || typeof contact.alias !== "string")
      throw new Error("Each contact needs an alias.");
    if (
      contact.aliases !== undefined &&
      (!Array.isArray(contact.aliases) || contact.aliases.length > 30)
    )
      throw new Error("Aliases must be a list of at most 30 names.");
    for (const value of [contact.alias, ...(contact.aliases || [])]) {
      const alias = normalizeContactAlias(value);
      if (
        typeof value !== "string" ||
        value.trim().toLowerCase() !== alias ||
        !/^[a-z][a-z0-9'-]{0,31}$/.test(alias)
      )
        throw new Error(
          "Aliases must be single words (up to 32 characters), starting with a letter; only letters, numbers, apostrophes and hyphens are supported."
        );
      if (aliases.has(alias)) throw new Error(`Duplicate contact alias: ${alias}`);
      aliases.add(alias);
    }
    if (contact.readbackEnabled !== undefined && typeof contact.readbackEnabled !== "boolean")
      throw new Error("Readback preference must be on or off.");
    if (contact.discord) {
      const discord = contact.discord;
      if (
        typeof discord.userId !== "string" ||
        !isDiscordSnowflake(discord.userId) ||
        (discord.channelId &&
          (typeof discord.channelId !== "string" || !isDiscordSnowflake(discord.channelId))) ||
        !String(discord.displayName || discord.handle || "").trim()
      ) {
        throw new Error(
          `Contact ${contact.alias} needs a real Discord user ID and display name or handle; channel ID is optional.`
        );
      }
    }
  }
}

function saveContactDocument(filePath, input) {
  validateContacts(input?.contacts);
  const current = readContactDocument(filePath);
  if (current.revision !== input.revision)
    throw new Error("Contacts changed on disk. Reload before saving.");
  const raw = current.revision === null ? null : fs.readFileSync(filePath, "utf8");
  const document = raw === null ? {} : JSON.parse(raw);
  document.contacts = input.contacts;
  const temporary = `${filePath}.tmp-${randomUUID()}`;
  const backupPath = raw === null ? null : `${filePath}.bak-${Date.now()}-${randomUUID()}`;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  try {
    fs.writeFileSync(temporary, JSON.stringify(document, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    // Check again immediately before replacement; never overwrite an editor's newer version.
    if (readContactDocument(filePath).revision !== current.revision)
      throw new Error("Contacts changed on disk. Reload before saving.");
    if (backupPath) fs.writeFileSync(backupPath, raw, { flag: "wx", mode: 0o600 });
    fs.renameSync(temporary, filePath);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
  return { ...readContactDocument(filePath), backupPath };
}

module.exports = { readContactDocument, saveContactDocument, validateContacts };
