import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { prepareIos } from "../scripts/prepare-ios.mjs";

const require = createRequire(import.meta.url);
const xcode = require("xcode");
const plist = require("plist");
const workspace = fileURLToPath(new URL("..", import.meta.url));

test("native preparation registers source, bridge and permissions in a real Capacitor template, idempotently", () => {
  const tempRoot = realpathSync(tmpdir());
  const fixture = mkdtempSync(path.join(tempRoot, "openwhispr-ios-test-"));
  try {
    mkdirSync(path.join(fixture, "ios"));
    execFileSync("tar", ["-xf", path.join(workspace, "node_modules/@capacitor/cli/assets/ios-spm-template.tar.gz"), "-C", path.join(fixture, "ios")]);
    prepareIos(fixture);
    const projectPath = path.join(fixture, "ios/App/App.xcodeproj/project.pbxproj");
    const first = readFileSync(projectPath, "utf8");
    prepareIos(fixture);
    assert.equal(readFileSync(projectPath, "utf8"), first);
    const project = xcode.project(projectPath); project.parseSync();
    const sources = Object.values(project.pbxSourcesBuildPhaseObj(project.findTargetKey("App")).files).map((item) => item.comment);
    assert.equal(sources.filter((name) => name === "CompanionAudioPlugin.swift in Sources").length, 1);
    assert.equal(sources.filter((name) => name === "CompanionViewController.swift in Sources").length, 1);
    const info = plist.parse(readFileSync(path.join(fixture, "ios/App/App/Info.plist"), "utf8"));
    assert.ok(info.NSMicrophoneUsageDescription);
    assert.ok(info.NSSpeechRecognitionUsageDescription);
    assert.equal(info.UIBackgroundModes, undefined);
    assert.equal(info.NSAppTransportSecurity, undefined);
    assert.match(readFileSync(path.join(fixture, "ios/App/App/Base.lproj/Main.storyboard"), "utf8"), /customClass="CompanionViewController"/);
  } finally {
    const resolved = realpathSync(fixture);
    if (path.dirname(resolved) !== tempRoot || !path.basename(resolved).startsWith("openwhispr-ios-test-")) throw new Error("Unexpected fixture cleanup path");
    rmSync(resolved, { recursive: true, force: true });
  }
});
