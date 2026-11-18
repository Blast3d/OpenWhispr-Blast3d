import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { prepareIos } from "./prepare-ios.mjs";

const action = process.argv[2];
if (!["add", "sync", "open"].includes(action)) {
  console.error("Usage: node scripts/ios.mjs add|sync|open");
  process.exit(1);
}
if (process.platform !== "darwin") {
  console.error(
    "Native iOS project commands require a Mac with Xcode. On Windows use npm run dev, npm run build, or npm run doctor. See README.md for the Mac handoff."
  );
  process.exit(1);
}
const cli = fileURLToPath(new URL("../node_modules/@capacitor/cli/bin/capacitor", import.meta.url));
const result = spawnSync(process.execPath, [cli, action, "ios"], {
  stdio: "inherit",
  cwd: fileURLToPath(new URL("..", import.meta.url)),
});
if (result.error) console.error(result.error.message);
if (result.status === 0 && ["add", "sync"].includes(action)) {
  prepareIos();
}
process.exit(result.status ?? 1);
