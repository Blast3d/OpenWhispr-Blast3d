// Run from the project root with node test/fixtures/missionControl.cjs.
// This isolated, muted renderer has no live preload, account, microphone or network provider.
const path = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");

async function build() {
  const output = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "openwhispr-mission-"));
  const substitutes = {
    settingsStore: "export const getSettings=()=>({pressEnterAfterTargetPaste:window.enterEnabled})",
    policyStore: "export const usePolicyStore={getState:()=>({})}",
    policyRules:
      "export const isAgentAllowed=()=>true; export const isLlmSelectionAllowed=()=>true",
    dictationAgentInference:
      'export const resolveChatStreamingInference=()=>({config:window.chatConfig ?? {mode:"openwhispr",model:"Fixture"}})',
    ReasoningService:
      `export default {
        async *processTextStreamingCloud(messages) {
          window.prompts.push(messages[0].content);
          yield {type:"content",text:"Quiet reminder\\nDisplay a small indicator."};
        },
        async *processTextStreamingAI(messages, model, provider) {
          window.prompts.push({model,provider});
          yield {type:"content",text:"Local reminder\\nDisplay an indicator."};
        }
      }`,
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
    timeout: 75000,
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
    const section = async (name) => {
      await js(`[...document.querySelectorAll('nav.mc-tabs button')].find(b => b.textContent.trim() === ${JSON.stringify(name)}).click()`);
      await wait(140);
    };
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
      await click("Awaiting review");
      const workspace = () => js("window.workspaceRequests.at(-1)");
      const request = await workspace();
      assert.equal(request.id, "orchestrator");
      assert.equal(request.section, "review");
      assert.equal(request.run, "sample");
      assert.equal(request.mission, true);
      assert.equal(request.hidden, false);
      assert.ok(request.bounds[3] >= 210);
      assert.equal(await js("document.querySelector('.mc-project').value"), "sample");
      await js("window.latestRun='other';document.querySelector('[aria-label=\"Refresh local records\"]').click()");
      await wait(120);
      assert.equal((await workspace()).run, "sample");
      assert.equal(await js("window.workspaceRequests.includes(null)"), false);
      await js("const tool=document.querySelector('.mc-tools select');tool.value='contributions';tool.dispatchEvent(new Event('change',{bubbles:true}))");
      assert.equal(await js("window.where"), undefined);
      await tap(".mc-tools button");
      assert.equal(await js("window.where"), "contributions");
      await js("window.latestRun='sample'");
      await section("Overview");
      assert.equal(await workspace(), null);
      await click("Conversation");
      assert.equal((await workspace()).section, "conversation");
      await section("Overview");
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
      for (const [title, id] of [
        ["Video skills", "skills-video"],
        ["Blender and 3D skills", "skills-modeling"],
        ["Coding skills", "skills-engineering"],
      ]) {
        await click(title);
        assert.equal(await js("window.where"), id);
      }
      await click("Routines");
      await js(`window.chatConfig = {mode:"local",model:"",provider:""};
        window.installed = [
          {id:"small",providerId:"qwen",name:"Small",isDownloaded:true},
          {id:"large",providerId:"gemma",name:"Large",isDownloaded:true},
          {id:"missing",providerId:"qwen",name:"Missing",isDownloaded:false}
        ];
        window.electronAPI.modelGetAll = async () => window.installed; void 0;`);
      await click("Workshop");
      await fill('.iw-field textarea[rows="2"]', "Local idea");
      const picker = 'select[aria-label="Workshop model"]';
      const reviewDisabled = () =>
        js("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Review request')).disabled");
      assert.equal(await reviewDisabled(), true);
      assert.equal(await count(picker + " option"), 3);
      const choose = async (id) => {
        await js(`(() => { const s=document.querySelector('${picker}');s.value='${id}';s.dispatchEvent(new Event('change',{bubbles:true})) })()`);
        await wait(70);
      };
      await choose("large");
      await click("Review request");
      await choose("small");
      assert.equal(await count('[aria-label="Confirm AI request"]'), 0);
      await click("Review request");
      assert.match(await body(), /Recipient model:\s+Local · Small/);
      await click("Approve and send");
      assert.deepEqual(await js("window.prompts[1]"), {model:"small",provider:"qwen"});
      assert.equal(await js("window.chatConfig.model"), "");
      await click("Add as idea");
      await click("Review request");
      await js("window.installed = []");
      await click("Approve and send");
      assert.equal(await js("window.prompts.length"), 2);
      assert.match(await body(), /no local models|no longer installed/i);
      await click("Routines");
      await click("Workshop");
      assert.equal(await reviewDisabled(), true);
      assert.match(await body(), /no local models/i);
      await click("Routines");
      await js(`(() => {
        const k = Object.keys(localStorage).find(k => k.startsWith("idea-workshop:v1:"));
        const board = JSON.parse(localStorage.getItem(k));
        const [a,b,c] = board.ideas.map(i => i.id);
        board.poll = {
          workers: { Claude:[a,b], Codex:[b,c], Grok:[a,b], Gemini:[c,c,b] },
          lead: { name:"ASTRA", ideaId:b }
        };
        localStorage.setItem(k, JSON.stringify(board));
      })()`);
      await js(`window.chatConfig.model = "small";
        window.installed = [{id:"small",providerId:"qwen",name:"Small",isDownloaded:true}];`);
      await click("Workshop");
      assert.equal(await js(`document.querySelector('${picker}').value`), "small");
      assert.match(await body(), /Worker votes · 8 of 8/);
      assert.match(await body(), /3 votes · You, Claude, Grok/);
      await click("Sort by score");
      const voters = () => js("document.querySelector('.iw-item .iw-voters').textContent");
      assert.equal(await voters(), "5 votes · Claude, Codex, Gemini, Grok, ASTRA (lead)");
      await tap('.iw-item button[aria-pressed="false"]');
      assert.equal(await voters(), "6 votes · You, Claude, Codex, Gemini, Grok, ASTRA (lead)");
      await click("Routines");
      await click("Workshop");
      assert.equal(await voters(), "6 votes · You, Claude, Codex, Gemini, Grok, ASTRA (lead)");
      await tap('.iw-item button[aria-pressed="true"]');
      assert.equal(await voters(), "5 votes · Claude, Codex, Gemini, Grok, ASTRA (lead)");
      await snap("workshop-ballots");
      await click("Review request");
      await js('window.chatConfig = {mode:"openwhispr",model:"Fixture"}');
      await click("Approve and send");
      assert.equal(await js("window.prompts.length"), 2);
      assert.match(await body(), /Chat settings changed/);
      await js('window.chatConfig = {mode:"local",model:"small",provider:"qwen"}');
      const voice = async (type, id="") => {
        await js("window.dispatchVoice(" + JSON.stringify({type,id}) + ")");
        await wait(130);
      };
      const current = () => js("document.querySelector('.mc-tabs [aria-current]').textContent.trim()");
      const draft = () => js("document.querySelector('[aria-label=\"Prompt draft\"]').value");
      const sends = () => js("window.pinRequests.filter(x=>x.type==='send')");
      await click("Track as goal");
      assert.equal(await current(), "Goals");
      assert.ok(await js("document.querySelector('[aria-label=\"New goal\"]').value.length"));
      await fill('[aria-label="New goal"]', "Setup takes under five minutes");
      await click("Add goal");
      await click("Attach result");
      await fill('[aria-label="Source details"]', "Trial log");
      await fill('[aria-label="Result description"]', "3m45s on a clean profile.");
      await click("Pass");
      await click("Save result");
      assert.equal(await count('.mc-goal[data-status="supported"]'), 1);
      await fill('[aria-label="New goal"]', "People prefer this version");
      await click("Add goal");
      await snap("goals");
      await voice("goals", "unproven");
      assert.equal(await count(".mc-goal"), 1);
      assert.match(await js("window.spoken"), /People prefer/);
      await click("Request check");
      assert.match(await draft(), /People prefer/);
      assert.equal((await sends()).length, 0);
      await click("Clear draft");
      await section("Goals");
      await click("Retract");
      assert.equal(await count('.mc-goal[data-status="supported"]'), 0);
      await voice("workflow", "project delivery");
      assert.equal(await current(), "Workshop");
      await section("Workflows");
      await fill('[aria-label="Outcome note"]', "Reviewed this brief");
      await click("Done");
      await snap("workflows");
      await tap('[data-testid="workflow-action"]');
      assert.equal(await current(), "Goals");
      await section("Workflows");
      await click("Done");
      await tap('[data-testid="workflow-action"]');
      assert.match(await draft(), /Steps recorded done: 2\/4/);
      await voice("pin", "map");
      await click("Add run summary and dependencies");
      assert.match(await draft(), /depends on Verify the voice pipeline/);
      await voice("focusPin");
      assert.equal(await current(), "Map");
      assert.match(await body(), /Steps recorded done/);
      await voice("reviewPin");
      await snap("prompts");
      await voice("sendPin");
      assert.equal(await current(), "Map");
      assert.match(await body(), /Local reminder/);
      assert.equal(await js("window.prompts.length"), 3);
      await voice("sendPin");
      assert.equal(await js("window.prompts.length"), 3);
      await voice("pin", "samplerepo");
      await voice("draft", "Check XC-15.");
      await section("Briefing");
      await voice("focusPin");
      assert.equal(await count(".mc-prompts"), 1);
      assert.equal(await js("window.pinRequests.at(-1).id"), "binding");
      await voice("reviewPin");
      await voice("draft", "Keep v2.1!");
      await voice("sendPin");
      assert.equal((await sends()).length, 0);
      await voice("reviewPin");
      await js("window.changed=true");
      await voice("sendPin");
      assert.match(await body(), /Window changed/);
      assert.equal(await draft(), "Check XC-15.\n\nKeep v2.1!");
      await voice("sendPin");
      assert.equal((await sends()).length, 1);
      await js("window.changed=false");
      await click("Refresh windows");
      await click("Pin SampleRepo");
      await click("Review pinned prompt");
      await js("window.enterEnabled=false");
      await click("Send pinned prompt");
      assert.equal((await sends()).length, 1);
      await click("Review pinned prompt");
      await click("Send pinned prompt");
      assert.equal((await sends()).length, 2);
      assert.equal((await sends())[1].pressEnterAfterTargetPaste, false);
      assert.match(await body(), /Pasted. Press Enter/);
      await voice("draft", "For this run");
      await voice("reviewPin");
      const selectRun = async (id) => {
        await js("(()=>{const s=document.querySelector('.mc-project');s.value="+JSON.stringify(id)+";s.dispatchEvent(new Event('change',{bubbles:true}))})()");
        await wait(140);
      };
      await selectRun("other");
      assert.equal(await draft(), "");
      await selectRun("sample");
      assert.equal(await draft(), "For this run");
      await voice("sendPin");
      assert.equal((await sends()).length, 2);
      await click("Clear draft");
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
      await section("Briefing");
      await click("Read aloud");
      assert.match(await js("window.spoken"), /blocked/);
      await click("Mark caught up");
      await snap("briefing");
      await section("Team");
      await fill('[aria-label="Added weight Google"]', "18");
      assert.match(await body(), /25.42%/);
      await snap("team");
      await section("Map");
      await tap(".mcdm-node");
      assert.ok((await count(".mcdm-node")) >= 4);
      await snap("map");
      await section("Memory");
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
          "Run controls",
          "Workshop",
          "Goals",
          "Workflows",
          "Prompts",
          "Routines",
          "Briefing",
          "Memory",
          "Team",
          "Map",
        ]) {
          await section(name);
          await wait(100);
          if (name === "Run controls") {
            const [x, y, width, height] = (await workspace()).bounds;
            assert.ok(x >= 0 && x + width <= w.getContentSize()[0]);
            assert.ok(y > 0 && height >= 210 && y + height <= w.getContentSize()[1]);
          }
          const overflow = await js("document.documentElement.scrollWidth-window.innerWidth");
          if (overflow > 1) throw new Error(name + " overflow " + overflow + " at " + width);
          if (width === 390) await snap("narrow-" + name);
        }
      }
      assert.deepEqual(errors, []);
      console.log(
        "PASS 11 views, desktop + 390 + 320, goal evidence, workflows, prompt pinning, review, changed target, isolation, pinned controls, layout, voice routine, search, AI preview, local model selection, missing models, changed route, cancel, approval, vote, brief and review, cohort display, graph and forecast."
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
