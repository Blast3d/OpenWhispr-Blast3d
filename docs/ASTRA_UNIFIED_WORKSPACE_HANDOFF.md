# Historical proposal for one OpenWhispr workspace

> Claude (Opus 5.5), November 17, 2026, before workspace embedding.
> This survey grants no authority to delete, publish or start another run.
> See the [current handoff](../CLAUDE_HANDOFF.md) and
> [launch guide](USER_MANUAL.md#orchestrator-workspace).

## What Jacob wants

OpenWhispr should provide one window, navigation and launch path for Orchestrator
and Brain. The proposal retained Python ownership of data, rules and the CLI used
by global agent instructions.

## Architecture on November 17

### Agent Orchestrator (`C:\Users\jacob\Documents\Agent-Orchestrator`, Python)

| Surface | Implementation at survey |
|---|---|
| Viewer | `app/coordinator_viewer.py`, `coordinator_viewer_page.py`, `start_coordinator_viewer.py` via `orchestrator.py viewer`. Hosted experiments, team mix, run operations and task progress. |
| Brain | Separate `start_brain_dashboard.py` service with `X-Brain-Token`. `brain_dashboard.py` inlined long JS strings alongside graph, feature, performance and retrieval modules. Served `/skills` and `/jev`. |
| Static reports | `usage_guard.py` generated `runtime/usage-dashboard.html`, `task_inbox.py` generated `task-inbox.html`, `project_visuals.py` generated `project-map.html`. `system_map.py` wrote `runtime/system-map.html`, also on both servers. |
| Navigation | `workspace_navigation.py` used `REPORT_ROUTES`, `LIVE_ROUTES`, `/api/services` and `/api/open` across origins and `file://` pages. |
| Separate tools | `quota_tui.py`, `voice_gateway.py` HTTP service and `extensions/vscode-bots`. |

All `app/*.py` files had production references. Feature use required separate evidence.
Of 11 root and 12 nested launchers, `Open Panel Results.cmd` targeted only
`democratic-panel-20260907T233109Z-6dbc6824`.

### AI-Workspace hub (`C:\Users\jacob\Documents\AI-Workspace`)

`START HERE.html`, eight launcher shortcuts, Audit Fixes/Notifications/Reconciled
`OpenWhispr*.ps1` variants, `Memory/Open Memory Dashboard.lnk`, repo links,
`Maintenance/Manage Workspace.ps1` and manifest provided another entry point.

### OpenWhispr fork (`C:\Users\jacob\openwhispr`, Electron)

- `src/helpers/readbackVisualizer.js` loaded `src/public/readback-visualizer/index.html`.
  Dashboard cards called `workspaceDashboards.js` to launch Python and
  `shell.openExternal`.
- `team-mix-panel.js` and `teamMixBridge.js` duplicated `team_mix.py`,
  `team_mix_page.py` and `/api/team-mix` rules.
- `HandsFreeDashboard.tsx` and `OrchestratorVoiceStatus.tsx` showed voice status.
  Watchers included `orchestratorActivity*.js`, `agentActivity.js` and untracked
  Grok/Antigravity files.
- `examples/readback-avatar/` supplied `build-live.cjs` and `build-vr.cjs`.
  `liquid.html` and `preview.html` matched bytewise. Check `readback-avatar.html`
  and `build-liquid.cjs` dependencies `original/preview.html` and `liquid-rounded.html`
  before removal.

## Target outcome

1. Embed runs, conversations, workers, lead/automatic switches, Brain review and
   graph, Usage, Tasks, Contributions, Experiments, System map, Team mix and Skill
   packs. Share OpenWhispr theme/navigation and redirect visualizer cards internally.
   Compare React/API, embedded Python pages or staged migration.
2. Merge live services on `127.0.0.1` with one origin/token. Follow `openwhispr/CLAUDE.md`
   `sidecarRegistry`, `sidecarPidFile` and reaper rules. Retain static exports only where needed.
3. Validate settings in Python alone. Remove duplicate launch paths. Preserve
   `Setup.cmd`, `Check Setup.cmd`, `Orchestrator.cmd` and `Run Python.cmd` absent
   evidence against retention.
4. Move visualizer source out of examples with identical builds.

## Cleanup candidates (verify, then decide)

Check cross-origin discovery, duplicate navigation/themes and per-page
launchers, including `Open Orchestrator Viewer.cmd`, `Open Brain Dashboard.cmd`,
`Open Dashboard.cmd`, `launchers/Usage Dashboard.cmd`, `Open Task Inbox.cmd`,
`Open Project Maps.cmd` and `Open System Map.cmd`. Update hub scripts and
manifest alongside any removals.

**Jacob's approval required** for removing Experiments, billed OpenRouter/JEV,
quota TUI, VS Code bots, `six_bot_roster.py`, chat launchers, voice gateway or data.
Inventory ignored `dist/` (232 MB, ten builds), `runtime/` (355 MB including live
Brain), `.orchestration/` (172 MB), `archive/` (68 MB), `runs/` (44 MB) and
`C:\Users\jacob\AppData\Local\Temp\orchestrator-publish-sb79hb83\checkout`.
Preserve run evidence.

## Boundaries

- Protect dirty OpenWhispr `main`, scoped-worker edits on
  `fix/brain-native-access-and-recall`, `feat/team-mix-sliders` and
  `feat/working-rules` worktrees. Active runs were
  `working-rules-20261113T004850Z-64450e31` and
  `claude-usage-timeout-fix-20261107T200053Z-5f55f10b`.
  Use isolated branches/worktrees. Never commit or stash others' changes.
  Merge only with approval and idle files.
- Preserve provider/quota/dispatch/closeout/contribution rules, Brain review,
  schema, dictation, notes and meetings. Migrations require backup and approval.
  Keep CLI `start`, `closeout`, `run`, `review`, `balance`, `mix`, `tiers`, `updates`,
  `brain`, `lead`, `automatic`, `relay`, `watch` and `worktree`. Report stale global
  instructions without editing them.
- Keep token scope, loopback and context isolation. Limit IPC to necessary
  `ipcHandlers.js`/`preload.js` pairs. Translate all UI strings, use
  `src/components/icons` and run `npm install` only on Node 24.
- No billed ranking, models, pushes, release ZIPs or publishing in tests.
  The proposal specified `orchestrator.py start … --lead astra`, team mix and
  closeout, acknowledging Claude was then selected.

## What to return

Before removal or merge, document each disposition, call sites, launcher links,
last-use evidence, risk, migration order and approvals. Separate commits by
concern. Report branches, changes, removal reasons, deferrals and actual failures.

## Checks (all must pass, with output shown)

- `python -m unittest discover -s tests -p "test_*.py"` and
  `python orchestrator.py doctor`. Run OpenWhispr tests, lint and `npm run vr:build`
  using exact checkout casing (`C:\Users\jacob\openwhispr`) to avoid duplicate React.
- Show one loopback service, every view embedded, no browser launch and shutdown
  on Quit. In a test project create, approve, search, supersede and forget memories.
  Show CLI writes without reloading.
- Reject invalid shares through Python with visible errors. Search for duplicate
  5–85/100/5–25 limits and removed references across code, docs, hub and manifest.
- Record independent non-lead family review against targets and boundaries.
