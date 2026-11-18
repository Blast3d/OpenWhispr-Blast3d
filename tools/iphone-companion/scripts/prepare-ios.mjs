import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const workspace = fileURLToPath(new URL("..", import.meta.url));
const require = createRequire(import.meta.url);
const cliRequire = createRequire(require.resolve("@capacitor/cli/package.json"));
const xcode = cliRequire("xcode");
const plist = cliRequire("plist");

// Exported for fixture validation on Windows; normal CLI use requires a Mac.
export function prepareIos(projectRoot = workspace, nativeRoot = path.join(workspace, "native", "ios")) {
  const appRoot = path.join(projectRoot, "ios", "App", "App");
  const projectPath = path.join(projectRoot, "ios", "App", "App.xcodeproj", "project.pbxproj");
  const storyboardPath = path.join(appRoot, "Base.lproj", "Main.storyboard");
  const plistPath = path.join(appRoot, "Info.plist");
  for (const file of [projectPath, storyboardPath, plistPath]) {
    if (!existsSync(file)) throw new Error("Create the Capacitor iOS project with npm run ios:add first.");
  }
  const project = xcode.project(projectPath);
  project.parseSync();
  const target = project.findTargetKey("App");
  const group = project.findPBXGroupKey({ path: "App" });
  if (!target || !group) throw new Error("The generated Xcode project structure changed. See native/ios/README.md for manual integration.");
  const swiftFiles = ["CompanionAudioPlugin.swift", "CompanionViewController.swift"];
  for (const name of swiftFiles) {
    if (!existsSync(path.join(nativeRoot, name))) throw new Error(`Missing native source ${name}.`);
    if (!project.hasFile(name)) project.addSourceFile(name, { target }, group);
    const sources = project.pbxSourcesBuildPhaseObj(target)?.files ?? [];
    if (!sources.some((file) => file.comment === `${name} in Sources`)) {
      throw new Error(`${name} exists in the project but is not in the App target's Compile Sources. Integrate it in Xcode first.`);
    }
  }
  let storyboard = readFileSync(storyboardPath, "utf8");
  const originalClass = 'customClass="CAPBridgeViewController" customModule="Capacitor"';
  const companionClass = 'customClass="CompanionViewController" customModule="App" customModuleProvider="target"';
  if (storyboard.includes(originalClass)) storyboard = storyboard.replace(originalClass, companionClass);
  else if (!storyboard.includes('customClass="CompanionViewController"')) {
    throw new Error("Main.storyboard uses a custom controller. Integrate CompanionAudioPlugin manually before continuing.");
  }
  const info = plist.parse(readFileSync(plistPath, "utf8"));
  info.NSMicrophoneUsageDescription = "Use your microphone to make a voice draft on this iPhone.";
  info.NSSpeechRecognitionUsageDescription = "Turn your voice into a draft using supported on-device speech recognition.";
  // Do not enable background audio, network exceptions, or unrelated capabilities.
  for (const [file, content] of [[projectPath, project.writeSync()], [storyboardPath, storyboard], [plistPath, plist.build(info)]]) {
    if (readFileSync(file, "utf8") === content) continue;
    if (!existsSync(`${file}.companion-backup`)) copyFileSync(file, `${file}.companion-backup`);
    writeFileSync(file, content, "utf8");
  }
  for (const name of swiftFiles) copyFileSync(path.join(nativeRoot, name), path.join(appRoot, name));
  return { swiftFiles, target: "App", keychain: "WhenUnlockedThisDeviceOnly", backgroundAudio: false };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.platform !== "darwin") {
    console.error("Native iOS preparation requires the Mac-generated iOS project. Windows can run the fixture tests but cannot compile or sign this app.");
    process.exitCode = 1;
  } else {
    try { console.log(JSON.stringify(prepareIos(), null, 2)); }
    catch (error) { console.error(error.message); process.exitCode = 1; }
  }
}
