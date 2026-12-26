const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

test("Vite includes only the two public URLs in the selected renderer output", async (t) => {
  const { build } = await import("vite");
  const { default: configure } = await import("../../src/vite.config.mjs");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ow-renderer-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, "index.html"), "<title>Build check</title>");
  const expected = {
    VITE_OPENWHISPR_API_URL: "https://api.example.invalid",
    VITE_AUTH_URL: "https://auth.example.invalid",
  };
  const overrides = { ...expected, VITE_UNRELATED_VALUE: "do not emit" };
  const original = { ...process.env };
  let plugin;
  try {
    Object.assign(process.env, overrides);
    plugin = configure({ mode: "production" }).plugins.find((p) => p.name === "write-runtime-env");
  } finally {
    for (const name of Object.keys(overrides)) {
      if (original[name] === undefined) delete process.env[name];
      else process.env[name] = original[name];
    }
  }
  assert.ok(plugin);
  const outDir = path.join(root, "alternate");
  const options = (write) => ({
    root,
    configFile: false,
    envFile: false,
    plugins: [{ ...plugin }],
    logLevel: "silent",
    build: { outDir, write },
  });
  const result = await build(options(false));
  const asset = result.output.find((item) => item.fileName === "runtime-env.json");
  assert.ok(asset, "Missing runtime configuration in renderer output");
  assert.deepEqual(JSON.parse(asset.source), expected);
  await assert.rejects(fs.stat(outDir), { code: "ENOENT" });
  const written = await build(options(true));
  assert.ok(written.output.some((item) => item.fileName === "runtime-env.json"));
  assert.deepEqual(
    JSON.parse(await fs.readFile(path.join(outDir, "runtime-env.json"), "utf8")),
    expected
  );
});
