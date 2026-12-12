# Historical proposal for one OpenWhispr workspace

> **Archived survey, November 17, 2026.** Claude (Opus 5.5) wrote this before
> OpenWhispr embedded the workspace. The two-server design, browser launchers,
> branches and proposed work below describe that snapshot. Use the
> [current handoff](../CLAUDE_HANDOFF.md) for implementation status and the
> [user manual](USER_MANUAL.md#orchestrator-workspace) for launch instructions.
> The proposals below confer no current authority to remove data, publish
> changes or start another run.

## What Jacob wants

Today the Orchestrator, the Brain (memory) dashboard and the OpenWhispr fork feel
like separate apps stitched together with launchers, browser tabs and duplicated
code. Jacob wants **one application**: OpenWhispr is the front door, and the
Orchestrator and Brain screens are part of it, with one navigation, one look and
one way to start it. Parts that don't really contribute should be removed.

My reading of "one application", for you to confirm or correct in your plan:

- Jacob opens OpenWhispr and reaches every Orchestrator and Brain screen **inside
  OpenWhispr's own window**. No external browser tab, no separate `.cmd` per page.
- **One local orchestrator web service**, not two servers plus static HTML copies
  plus code that discovers sibling services. OpenWhispr starts and stops it.
- The Python Orchestrator stays the owner of data and rules. Its CLI keeps working,
  because agents call it from the global `CLAUDE.md` / `AGENTS.md` instructions.

## Architecture on November 17

### Agent Orchestrator (`C:\Users\jacob\Documents\Agent-Orchestrator`, Python)

| Surface | Code | How it is opened |
|---|---|---|
| Orchestrator viewer (live server) | `app/coordinator_viewer.py`, `app/coordinator_viewer_page.py`, `app/start_coordinator_viewer.py` | `orchestrator.py viewer`, `Open Orchestrator Viewer.cmd` |
| Brain / Memory dashboard (a **second** live server, own `X-Brain-Token`) | `app/brain_dashboard.py` plus `brain_graph_ui.py`, `brain_graph_panel.py`, `brain_feature_ui.py`, `brain_performance_ui.py`, `brain_retrieval_ui.py`; also serves `/skills` (`skill_pack_page.py`) and `/jev` (`jev_workflow_page.py`) | `start_brain_dashboard.py`, `Open Brain Dashboard.cmd` |
| Usage | `usage_guard.py` writes `runtime/usage-dashboard.html` | `orchestrator.py dashboard`, `Open Dashboard.cmd`, and again `launchers/Usage Dashboard.cmd` |
| Task inbox | `task_inbox.py` writes `task-inbox.html` | `Open Task Inbox.cmd` |
| Contributions / project maps | `project_visuals.py` writes `project-map.html` | `Open Project Maps.cmd` |
| System map | `system_map.py` writes `runtime/system-map.html` | `Open System Map.cmd`, plus a route on both servers |
| Experiments, team mix, run operations | `experiment_page.py`, `experiment_view.py`, `team_mix_page.py`, `run_operations_page.py`, `task_panel.py`, `task_progress_view.py` | Routes on the viewer server |
| Shared navigation | `workspace_navigation.py`: `REPORT_ROUTES`, `LIVE_ROUTES`, `/api/services` and `/api/open` discovery so the nav works across two origins and `file://` copies | Injected into every page |
| Other UIs | `quota_tui.py` (terminal), `voice_gateway.py` (its own HTTP server), `extensions/vscode-bots` | Separate commands |

The page JavaScript for the Brain dashboard is inlined as very long single-line
strings inside Python (for example `brain_dashboard.py` around lines 628–708).

Launchers: 11 `.cmd` files in the root and 12 in `launchers/`. `Open Panel
Results.cmd` is hard-coded to one run from 2026-09-07
(`.orchestration/democratic-panel-20260907T233109Z-6dbc6824/panel-results.html`).

Ignored bulk (not tracked by git): `dist/` 232 MB (10 release or smoke copies,
each holding a full copy of the app), `runtime/` 355 MB, `.orchestration/`
172 MB, `archive/` 68 MB, `runs/` 44 MB. `runtime/brain` holds the live Brain
data, and `runs/` and `.orchestration/` hold run evidence. None of it is disposable
by default.

I found no orphan modules: every `app/*.py` is referenced from production code.
"Unused" therefore has to be judged by whether a **feature** is used, not by the
import graph.

### AI-Workspace hub (`C:\Users\jacob\Documents\AI-Workspace`)

This is a third front door: `START HERE.html`, `Launchers/` (8 `.lnk` shortcuts
to the pages above plus `OpenWhispr*.ps1` variants named Audit Fixes,
Notifications and Reconciled), `Memory/Open Memory Dashboard.lnk`, directory links
to both repositories, and `Maintenance/Manage Workspace.ps1` with a link manifest.
The Orchestrator README tells users to start dashboards "from AI-Workspace" when a
link fails.

### OpenWhispr fork (`C:\Users\jacob\openwhispr`, Electron)

- The readback visualizer window (`src/helpers/readbackVisualizer.js`, loading
  `src/public/readback-visualizer/index.html`, plus a VR variant) has a
  **Dashboards** tab (`examples/readback-avatar/dashboard-tabs.js`). Its cards
  (orchestrator, brain, usage, tasks, contributions, experiments, system-map) call
  `src/helpers/workspaceDashboards.js`. That helper runs the Python start scripts
  and opens the result in the **external browser** (`shell.openExternal`).
- Team mix exists twice. `examples/readback-avatar/team-mix-panel.js` and
  `src/helpers/teamMixBridge.js` are an in-window panel, and the bridge
  **re-implements the Python rules in JavaScript** (shares 5–85 summing to 100,
  tolerance 5–25, presets, tiers). The Python side has `team_mix.py`,
  `team_mix_page.py` and the viewer's `/api/team-mix`.
- The Control Panel's `hands-free` view (`src/components/HandsFreeDashboard.tsx`,
  `OrchestratorVoiceStatus.tsx`) shows orchestrator voice status. Activity
  watchers: `orchestratorActivity*.js`, `agentActivity.js`, plus the Grok and
  Antigravity watchers, which are untracked.
- The shipped visualizer's source lives under `examples/readback-avatar/` and is
  built into `src/public` by `build-live.cjs` and `build-vr.cjs`
  (`npm run vr:build`). The same folder holds generated duplicates: `liquid.html`
  and `preview.html` are byte-identical, and there is also `readback-avatar.html`.
  `build-liquid.cjs` still reads `original/preview.html` and `liquid-rounded.html`,
  so check the build before you remove anything.

## Target outcome

1. **One front door.** Opening OpenWhispr gives access to Orchestrator (runs,
   conversation, worker activity, lead switch, automatic switch), Memory (Brain
   search, review, approve, supersede, forget, graph), Usage, Tasks,
   Contributions, Experiments, System map, Team mix and Skill packs, all inside
   OpenWhispr. One navigation, OpenWhispr's design tokens, and light/dark that
   follows OpenWhispr. The visualizer's Dashboards tab, if it stays, opens these
   in-app views instead of the browser.
2. **One service.** The viewer and Brain servers merge into one loopback
   (`127.0.0.1`) service with one origin, one token and one lifecycle. OpenWhispr
   manages it as a sidecar under the "New Sidecar Binary" rules in
   `openwhispr/CLAUDE.md` (`sidecarRegistry`, `sidecarPidFile`, reaper fragment).
   Live data replaces the static HTML copies as the primary UI. Static export can
   remain only if something still needs it.
3. **One implementation of each rule.** Team mix, lead and automatic settings are
   validated in Python only, and OpenWhispr calls that API. Delete
   `teamMixBridge.js`'s duplicated constants or derive them from Python.
4. **Fewer entry points.** Remove launchers, shortcuts and hub pages made redundant
   by 1–2, and leave one clear way in. Keep `Setup.cmd`, `Check Setup.cmd`,
   `Orchestrator.cmd` and `Run Python.cmd` unless you show they are unneeded.
5. **The visualizer source moves out of `examples/`** to a product path, with the
   generated duplicates removed and the build still producing identical output.

The rendering approach is your call: React views in OpenWhispr over a JSON API,
the Python pages embedded in an in-app view, or a staged mix. State the trade-off
in your plan. Moving the large inlined Brain JavaScript into real files is in
scope if it helps.

## Cleanup candidates (verify, then decide)

Each needs evidence of use or non-use before removal. "Feature" items need Jacob's
yes, because they are product choices, not dead code:

- Code made unnecessary by a single origin: cross-server discovery and `file://`
  sibling links in `workspace_navigation.py`, the `/api/services` and `/api/open`
  sibling launching, and duplicated nav and theme code in each page generator.
- Per-page launchers: `Open Brain Dashboard.cmd`, `Open Dashboard.cmd` (duplicated
  by `launchers/Usage Dashboard.cmd`), `Open Orchestrator Viewer.cmd`, `Open
  Project Maps.cmd`, `Open System Map.cmd`, `Open Task Inbox.cmd` and `Open Panel
  Results.cmd`.
- The AI-Workspace hub pages and shortcuts that point at those pages. Update its
  manifest and `Manage Workspace.ps1`, don't just delete files. Check whether the
  three `OpenWhispr*.ps1` variant launchers are still used.
- **Features, ask first:** Experiments pages, the JEV workflow page (advisory and
  billed through OpenRouter), `quota_tui.py`, `extensions/vscode-bots`,
  `six_bot_roster.py`, the Grok/Gemini/Local chat launchers, and
  `voice_gateway.py`, which may overlap OpenWhispr hands-free and Relay.
- **Data, ask first, never delete silently:** `dist/` smoke copies, the stale
  detached worktree at
  `C:\Users\jacob\AppData\Local\Temp\orchestrator-publish-sb79hb83\checkout`,
  and anything in `runtime/`, `runs/`, `.orchestration/` or `archive/`. Give
  Jacob a list with sizes and what each holds, and wait for his yes.

## Boundaries

- **Live work in progress, don't clobber it.** The main Orchestrator checkout is
  on `fix/brain-native-access-and-recall` with uncommitted scoped-worker-tools
  files (its run is marked completed but is not committed). Two runs are
  `in_progress`: `working-rules-20261113T004850Z-64450e31` and
  `claude-usage-timeout-fix-20261107T200053Z-5f55f10b`. Worktrees
  `Agent-Orchestrator-team-mix` (`feat/team-mix-sliders`, clean) and
  `Agent-Orchestrator-working-rules` (`feat/working-rules`, 6 uncommitted) also
  exist. OpenWhispr `main` has a large uncommitted change set, including the
  untracked team-mix panel and activity watchers. Work in your own worktrees and
  branches. Commit or stash nothing that isn't yours. Merge only with Jacob's
  go-ahead, and only when no run is active on those files.
- **Keep behaviour you aren't asked to change:** provider policy, quota admission,
  dispatch, closeout and contribution rules, Brain review and approval semantics,
  and the Brain storage schema. A data migration needs a backup and Jacob's yes.
  Leave unrelated upstream OpenWhispr features alone (dictation, meetings, notes).
- **Keep the CLI** that agents call: `start`, `closeout`, `run`, `review`,
  `balance`, `mix`, `tiers`, `updates`, `brain`, `lead`, `automatic`, `relay`,
  `watch` and `worktree`. Don't edit `C:\Users\jacob\.claude\CLAUDE.md` or the
  global Codex `AGENTS.md`. If an instruction there goes stale, tell Jacob.
- **Security:** loopback only, token auth kept, Electron context isolation kept,
  no new IPC beyond what the views need (add each channel to `ipcHandlers.js` and
  `preload.js`), and the Brain token is not exposed more widely than today.
- **OpenWhispr rules:** every new UI string goes through i18n in all locale files.
  Icons come from `src/components/icons`. Run `npm install` only on Node 24. Run
  tests from exactly `C:\Users\jacob\openwhispr`, because a lowercase path variant
  duplicates React and hangs the suite.
- **No billed or outward actions in tests:** no JEV/OpenRouter ranking, no model
  calls, no push, no release ZIP and no publishing without asking.
- **Orchestration:** this is substantial work, so run it as an orchestration run
  under the standard workflow (`orchestrator.py start … --lead astra`, team mix,
  `closeout`). On 2026-11-17 the lead switch named **Claude**, not ASTRA. Say so
  once and continue, unless Jacob has switched it.

## What to return

1. **First, before deleting or merging anything:** an inventory table with columns
   surface or file, keep / merge / move / remove, evidence (call sites, launcher
   references, last-use signal) and risk. Add the proposed architecture (service
   shape, how OpenWhispr hosts the views, migration order) and the list of
   feature and data removals that need Jacob's yes. Wait for his answer on those.
2. **Then implement in reviewable commits** on your branches, one concern per
   commit (service merge, in-app hosting, team-mix dedupe, launcher and hub
   cleanup, visualizer move).
3. **Final report:** what changed, what was removed and why, what was deferred,
   branch names, and the check results below with their real output. Report any
   failure as a failure.

## Checks (all must pass, with output shown)

- Orchestrator: `python -m unittest discover -s tests -p "test_*.py"` passes in
  your worktree, and `python orchestrator.py doctor` reports ok.
- OpenWhispr: the existing test suite and lint pass, run from
  `C:\Users\jacob\openwhispr` (or your worktree with the same casing), and
  `npm run vr:build` still builds.
- **One process, one origin.** With OpenWhispr running, every screen listed in
  Target outcome 1 opens inside OpenWhispr. Confirm, and show in a screenshot or
  log, that exactly one orchestrator service process is listening on 127.0.0.1
  and no external browser was opened. Quitting OpenWhispr stops that service.
- **Brain round trip in the unified UI against a test project, not real
  memories:** create, approve, search, supersede and forget each work, and a
  memory written from the CLI appears without reload.
- **Team mix:** an invalid share sum is rejected by Python and the error is shown
  in OpenWhispr, and no copy of the 5–85, 100 or 5–25 limits remains in
  OpenWhispr JavaScript (grep output).
- **Cleanup:** `git grep` shows no remaining references to removed launchers,
  routes or files, including README, docs, AI-Workspace `START HERE.html` and its
  manifest.
- An independent review by a non-lead family against this brief's Target outcome
  and Boundaries, recorded in the run.
