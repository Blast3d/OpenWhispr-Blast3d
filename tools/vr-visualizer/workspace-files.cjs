"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { isUtf8 } = require("node:buffer");

const LIMITS = Object.freeze({ path: 2048, page: 200, directory: 10000, text: 256 * 1024 });
// Apply the same policy to requested names and canonical targets. No recursive scans occur.
// Credential files and generated/dependency/private-state directories never enter listings.
const hiddenDirectories = new Set([
  ".git", ".hg", ".svn", "node_modules", ".orchestration", "output", "dist", "build",
  ".next", ".nuxt", ".cache", ".vite", ".turbo", "coverage", ".ssh", ".aws",
  ".azure", ".gnupg", ".codex", ".openwhispr", "logs", "recordings",
]);
const hiddenFiles = new Set([
  ".npmrc", ".yarnrc", ".yarnrc.yml", ".pypirc", ".netrc", ".git-credentials",
  "credentials.json", "secrets.json", "id_rsa", "id_dsa", "id_ecdsa", "id_ed25519",
]);
const hiddenExtensions = new Set([".key", ".pem", ".p12", ".pfx", ".p8", ".jks", ".keystore", ".crt", ".cer", ".der", ".csr", ".log"]);
const languages = { ".js": "javascript", ".cjs": "javascript", ".mjs": "javascript", ".jsx": "javascript",
  ".ts": "typescript", ".tsx": "typescript", ".json": "json", ".md": "markdown", ".mdx": "markdown",
  ".py": "python", ".rs": "rust", ".c": "cpp", ".cpp": "cpp", ".h": "cpp", ".hpp": "cpp",
  ".css": "css", ".html": "html", ".yml": "yaml", ".yaml": "yaml", ".toml": "toml", ".ps1": "powershell", ".sh": "shell" };
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const fail = (code, status = 400) => Object.assign(new Error("The workspace item could not be opened."), { code, status });
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);

function deniedName(name) {
  const lower = name.toLowerCase();
  return hiddenDirectories.has(lower) || hiddenFiles.has(lower) || lower === ".env" || lower.startsWith(".env.") ||
    /\.local(?:\.|$)/u.test(lower) || hiddenExtensions.has(path.extname(lower)) || /^service[-_]account(?:[.-].*)?\.json$/u.test(lower);
}

function relativePath(value) {
  if (typeof value !== "string" || value.length > LIMITS.path || /[\u0000-\u001f\u007f\\:<>"|?*]/u.test(value) ||
      path.posix.isAbsolute(value) || path.win32.isAbsolute(value)) throw fail("workspace_invalid_path");
  if (!value) return "";
  const segments = value.split("/");
  if (segments.some(segment => !segment || segment === "." || segment === ".." || /[. ]$/u.test(segment) ||
      /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(?:\.|$)/iu.test(segment)))
    throw fail("workspace_invalid_path");
  if (segments.some(deniedName)) throw fail("workspace_denied", 403);
  return segments.join("/");
}

function createWorkspaceFiles({ root = process.cwd() } = {}) {
  let canonicalRoot;
  try { canonicalRoot = fs.realpathSync(root); if (!fs.statSync(canonicalRoot).isDirectory()) throw fail("workspace_unavailable", 503); }
  catch { throw fail("workspace_unavailable", 503); }
  function confined(candidate) {
    const relative = path.relative(canonicalRoot, candidate);
    if (path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep)) throw fail("workspace_denied", 403);
    if (relative.split(path.sep).filter(Boolean).some(deniedName)) throw fail("workspace_denied", 403);
    return candidate;
  }
  async function resolve(relative) {
    try { return confined(await fs.promises.realpath(path.join(canonicalRoot, relative))); }
    catch (error) { if (error.code?.startsWith("workspace_")) throw error; throw fail("workspace_not_found", 404); }
  }
  function argumentsFor(value, allowed) {
    if (!plain(value) || Object.keys(value).some(key => !allowed.includes(key)) || !Object.hasOwn(value, "path"))
      throw fail("invalid_call");
    return relativePath(value.path);
  }
  return {
    async list(value) {
      const relative = argumentsFor(value, ["path", "cursor"]);
      const cursor = value.cursor === undefined ? "0" : value.cursor;
      if (typeof cursor !== "string" || !/^(?:0|[1-9][0-9]{0,4})$/u.test(cursor) || Number(cursor) > LIMITS.directory)
        throw fail("workspace_invalid_cursor");
      const target = await resolve(relative), entries = [];
      let directory;
      try { directory = await fs.promises.opendir(target); }
      catch { throw fail("workspace_not_directory", 400); }
      let scanned = 0;
      for await (const item of directory) {
        if (++scanned > LIMITS.directory) throw fail("workspace_directory_too_large", 413);
        if (deniedName(item.name)) continue;
        const itemPath = relative ? relative + "/" + item.name : item.name;
        try { relativePath(itemPath); } catch { continue; }
        let type = item.isDirectory() ? "directory" : item.isFile() ? "file" : null;
        if (item.isSymbolicLink()) {
          try { const stat = await fs.promises.stat(await resolve(itemPath)); type = stat.isDirectory() ? "directory" : stat.isFile() ? "file" : null; }
          catch { continue; }
        }
        if (type) entries.push({ name: item.name, path: itemPath, type });
      }
      entries.sort((a, b) => (a.type === b.type ? 0 : a.type === "directory" ? -1 : 1) ||
        collator.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      const start = Number(cursor), end = start + LIMITS.page;
      return { path: relative, entries: entries.slice(start, end), nextCursor: end < entries.length ? String(end) : null };
    },
    async read(value) {
      const relative = argumentsFor(value, ["path"]);
      if (!relative) throw fail("workspace_not_file", 400);
      const target = await resolve(relative);
      let handle;
      try {
        handle = await fs.promises.open(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
        const stat = await handle.stat();
        if (!stat.isFile()) throw fail("workspace_not_file", 400);
        if (stat.size > LIMITS.text) throw fail("workspace_file_too_large", 413);
        if (await resolve(relative) !== target) throw fail("workspace_denied", 403);
        const buffer = Buffer.alloc(LIMITS.text + 1);
        let size = 0;
        while (size < buffer.length) {
          const { bytesRead } = await handle.read(buffer, size, buffer.length - size, size);
          if (!bytesRead) break;
          size += bytesRead;
        }
        if (size > LIMITS.text) throw fail("workspace_file_too_large", 413);
        const bytes = buffer.subarray(0, size);
        if (bytes.includes(0) || !isUtf8(bytes)) throw fail("workspace_binary_file", 415);
        return { path: relative, text: bytes.toString("utf8"), byteLength: size,
          language: languages[path.extname(relative).toLowerCase()] || "text" };
      } catch (error) {
        if (error.code?.startsWith("workspace_") || error.code === "invalid_call") throw error;
        throw fail("workspace_not_found", 404);
      } finally { await handle?.close(); }
    },
  };
}

module.exports = { createWorkspaceFiles, LIMITS };
