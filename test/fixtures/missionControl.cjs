// Run from the project root with node test/fixtures/missionControl.cjs.
// This isolated, muted renderer has no live preload, account, microphone or network provider.
const path = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");

async function build() {
  const output = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "openwhispr-mission-"));
  const substitutes = {
    settingsStore: "export const getSettings=()=>({})",
    policyStore: "export const usePolicyStore={getState:()=>({})}",
    policyRules:
      "export const isAgentAllowed=()=>true; export const isLlmSelectionAllowed=()=>true",
    dictationAgentInference:
      'export const resolveChatStreamingInference=()=>({config:{mode:"openwhispr",model:"Fixture"}})',
    ReasoningService:
      'export default {async *processTextStreamingCloud(messages){ window.prompts.push(messages[0].content); yield {type:"content",text:"Quiet reminder\\nDisplay a small indicator."} }}',
  };
  await require("esbuild").build({
    entryPoints: [path.join(__dirname, "missionControl.jsx")],
    bundle: true,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    outfile: path.join(output, "ui.js"),
    plugins: [
      {
        name: "offline",
        setup(b) {
          b.onResolve({ filter: /^\.{1,2}\// }, ({ path: request }) => {
            const id = path.basename(request);
            if (Object.hasOwn(substitutes, id)) return { path: id, namespace: "fixture" };
          });
          b.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path: id }) => ({
            contents: substitutes[id],
          }));
        },
      },
    ],
  });
  fs.copyFileSync(path.resolve("src/components/controlPanel.css"), path.join(output, "panel.css"));
  fs.writeFileSync(
    path.join(output, "ui.html"),
    "<!doctype html><meta charset=utf-8><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'; connect-src 'none'; style-src 'self' 'unsafe-inline'\"><style>*{box-sizing:border-box}body{font:14px system-ui;margin:0}button,select,input,textarea{background:none;border:none;color:inherit; font:inherit}button{padding:0}svg{vertical-align:middle}html:not(.dark){--color-background:white}body{background:#edf3f6}</style><link rel=stylesheet href=panel.css><link rel=stylesheet href=ui.css><div id=root></div><script src=ui.js></script>"
  );
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  console.log("Preview folder", output);
  const child = spawnSync(require("electron"), [__filename, output], {
    env,
    windowsHide: true,
    timeout: 55000,
    stdio: "inherit",
  });
  process.exitCode = child.status ?? 1;
}

if (!process.versions.electron) {
  build().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
} else {
  const { app, BrowserWindow } = require("electron");
  const output = process.argv[2];
  app.setPath("userData", fs.mkdtempSync(path.join(output, "fixture-")));
  app.commandLine.appendSwitch("mute-audio");
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function main() {
    const w = new BrowserWindow({
      show: false,
      useContentSize: true,
      width: 1120,
      height: 980,
      webPreferences: {
        offscreen: true,
        backgroundThrottling: false,
        contextIsolation: true,
        sandbox: true,
      },
    });
    const wc = w.webContents;
    const errors = [];
    wc.on("console-message", (event) => {
      if (event.level === "error") errors.push(event.message);
    });
    const js = (code) => wc.executeJavaScript(code);
    const snap = async (name) => {
      wc.invalidate();
      await wait(300);
      fs.writeFileSync(path.join(output, name + ".png"), (await wc.capturePage()).toPNG());
    };
    const click = async (txt) => {
      await js(
        "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim().includes(" +
          JSON.stringify(txt) +
          ")).click()"
      );
      await wait(130);
    };
    const tap = async (sel) => {
      await js("document.querySelector(" + JSON.stringify(sel) + ").click()");
      await wait(90);
    };
    const fill = async (sel, val) => {
      await js(
        "(()=>{const x=document.querySelector(" +
          JSON.stringify(sel) +
          ");Object.getOwnPropertyDescriptor(Object.getPrototypeOf(x),'value').set.call(x," +
          JSON.stringify(val) +
          ");x.dispatchEvent(new Event('input',{bubbles:true}))})()"
      );
      await wait(75);
    };
    const count = (sel) => js("document.querySelectorAll(" + JSON.stringify(sel) + ").length");
    await wc.loadFile(path.join(output, "ui.html"));
    await wait(550);
    const body = () => js("document.body.innerText");
    try {
      await snap("home");
      console.log("Worker nodes", await count(".ao-sat"));
      assert.equal(await count(".ao-sat"), 4);
      await tap(".ao-sat");
      assert.match(await body(), /Reviewing test results/);
      await tap(".ao-x");
      await click("Edit layout");
      await tap('[aria-label="Hide Brain"]');
      assert.equal(await count('[data-pg-id="memory"]'), 0);
      await fill('[aria-label="Layout name"]', "Coding");
      await click("Save");
      await click("Done");
      await wait(350);
      await js("document.documentElement.classList.add('dark')");
      await snap("home-dark");
      await click("Workshop");
      await fill("form input[required]", "Quiet mode");
      await fill("form textarea", "Mute routine notifications until asked.");
      await click("Add idea");
      await click("Vote");
      await click("+ heading");
      await click("Choose as winner");
      assert.equal(
        await js(
          "Array.from(document.querySelectorAll('button')).find(x=>x.textContent==='Create task draft').disabled"
        ),
        true
      );
      await fill(".iw-wide textarea[rows='4']", "Check alerts remain silent");
      await tap('.iw-pick input[type="checkbox"]');
      await click("Create task draft");
      assert.match(await body(), /Reviewed tasks · 1/);
      assert.equal(await js("document.querySelector('.mc-project').value"), "sample");
      await js("window.prompts = []");
      await fill('.iw-field textarea[rows="2"]', "Focus time");
      await click("Review request");
      assert.equal(await js("window.prompts.length"), 0);
      await click("Cancel");
      assert.equal(await js("window.prompts.length"), 0);
      await click("Review request");
      await click("Approve and send");
      assert.equal(await js("window.prompts.length"), 1);
      assert.match(await js("window.prompts[0]"), /Focus time/);
      assert.doesNotMatch(await js("window.prompts[0]"), /Mute routine notifications/);
      await click("Add as idea");
      assert.match(await body(), /Ideas \(2\)/);
      await snap("workshop");
      await click("Routines");
      await fill('[aria-label="Routine name"]', "Coding session");
      await click("Save routine");
      await snap("routines");
      await js("window.dispatchVoice({type:'routine',id:'coding session'})");
      await wait(200);
      assert.match(await js("window.spoken"), /Saved allowance/);
      assert.equal(await count('[data-pg-id="memory"]'), 0);
      await js("window.dispatchVoice({type:'search',id:'routing'})");
      await wait(420);
      assert.equal(await count(".mcsp-hit"), 2);
      await js(
        "document.querySelector('.mcsp-q').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))"
      );
      await wait(120);
      await tap("nav button:nth-child(4)");
      await click("Read aloud");
      assert.match(await js("window.spoken"), /blocked/);
      await click("Mark caught up");
      await snap("briefing");
      await tap("nav button:nth-child(6)");
      await fill('[aria-label="Added weight Google"]', "18");
      assert.match(await body(), /25.42%/);
      await snap("team");
      await tap("nav button:nth-child(7)");
      await tap(".mcdm-node");
      assert.ok((await count(".mcdm-node")) >= 4);
      await snap("map");
      await tap("nav button:nth-child(5)");
      await click("Compare locally");
      assert.match(await body(), /Input mismatch/);
      await tap('[aria-label="Next step"]');
      assert.match(await body(), /Newer source timestamp/);
      await tap('[aria-label="Previous step"]');
      await tap('[aria-label="Start playback"]');
      await tap('[aria-label="Pause playback"]');
      await snap("memory");
      for (const width of [390, 320]) {
        w.setContentSize(width, 865);
        await wait(130);
        for (const name of [
          "Overview",
          "Workshop",
          "Routines",
          "Briefing",
          "Memory",
          "Team",
          "Map",
        ]) {
          await tap(
            "nav.mc-tabs button:nth-child(" +
              (["Overview", "Workshop", "Routines", "Briefing", "Memory", "Team", "Map"].indexOf(
                name
              ) +
                1) +
              ")"
          );
          await wait(100);
          const overflow = await js("document.documentElement.scrollWidth-window.innerWidth");
          if (overflow > 1) throw new Error(name + " overflow " + overflow + " at " + width);
          if (width === 390) await snap("narrow-" + name);
        }
      }
      assert.deepEqual(errors, []);
      console.log(
        "PASS 7 views, desktop + 390 + 320, layout, voice routine, search, AI preview, cancel, approval, vote, brief and review, cohort display, graph and forecast."
      );
    } catch (e) {
      console.log(errors, String(e), e.stack, (await body()).slice(-650));
      await snap("failure");
      throw e;
    } finally {
      w.destroy();
    }
  }
  app
    .whenReady()
    .then(main)
    .then(
      () => app.exit(0),
      (e) => {
        console.error(e);
        app.exit(1);
      }
    );
}
