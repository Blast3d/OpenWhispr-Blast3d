# OpenWhispr collaboration workflow

## When to use orchestration

Routine questions, Git operations and small changes stay with the current agent
unless the user requests a run. Before substantial coding, research or team work,
check the switch from the Agent Orchestrator installation.

```powershell
python "$env:USERPROFILE\Documents\Agent-Orchestrator\orchestrator.py" automatic status
```

- **Off or unavailable** — work directly without creating a run or dispatching
  workers. A user-requested manual run uses `start` without `--automatic`.
- **On** — use the installed `multi-model-orchestrator` skill and `start --automatic`
  with the actual lead, workspace, objective, name and project `openwhispr`.
  A `disabled` response means continue directly.
- **Existing run** — the switch only affects new starts. Resume the exact run
  with its current owner, session and generation. Read the checkpoint, reviewed
  results, operating guide and scoped Brain recall. Reload startup after the
  generation changes. Follow the policy recorded for that run through closeout.

The Agent Orchestrator guide `docs/startup-and-closeout.md` covers review,
capture and delivery. New runs use a weighted team mix that includes the lead.
Each other provider family needs accepted work. The lead switch and team mix
are separate from OpenWhispr's voice target.

## Skills and worker context

Follow [project skill discovery](../AGENTS.md#project-skills) for the local
editor. For a [reviewed task plan](USER_MANUAL.md#choose-skills-for-one-task),
Agent Orchestrator reads `config/skill-packs.json` and checks the project,
catalog and selected files before delivery. A new repository skill can pass
the mirror check without appearing in that catalog.

Give each native worker `app/assets/worker-guide.md` from Agent Orchestrator,
authorized recall, its scope and checks, and any approved skill text in the
assignment. The guarded dispatcher includes the worker guide even when recall
is off. A saved plan documents selection. The actual request documents delivery.
Record usefulness after reviewing the answer.

## Protect the working checkout

Check [shared instructions](../AGENTS.md), the [current handoff](../CLAUDE_HANDOFF.md)
and relevant [lessons](agent-lessons.md). Inspect the branch and both staged
and unstaged changes. Preserve existing edits, the local contact registry,
settings and models. Keep private transcripts, logs, contacts and credentials
out of worker assignments unless specifically authorized for that provider.
Review contact targeting, IPC boundaries, microphone and readback races, and
shutdown when changing these paths. A review request alone gives no permission
to restart dictation, send a message, install system software or publish changes.

For an upstream backend/model change that overlaps custom files, use an isolated
branch/worktree trial with the user's intended scope. Do not merge upstream
wholesale or remove working local changes to get a clean test environment.

## Validation ladder

Use the project's Node version (`.nvmrc`, currently 24). On this Windows machine,
use `npm.cmd` so blocked PowerShell shims do not interfere. For focused tests,
invoke Node's test runner directly. The npm test script already includes a
glob that selects the entire suite.

```powershell
node --require ./test/helpers/harness/blockBrowserLaunch.cjs --import tsx --test test/helpers/spokenCommands.test.js test/helpers/audioProfiles.test.js
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run build:renderer
git diff --check
```

For docs-only changes, check formatting, links and source references. For a
broader code change, run `npm.cmd test` as appropriate and report failures
and skipped checks. Synthetic IPC/audio fixtures do not prove real
Discord capture, audible Piper output, startup behavior, or long-session stability.

Avoid packaging or starting the app just to validate prose. `npm.cmd run dev`,
`npm.cmd run build`, and packaging scripts may start processes, compile native
helpers, or download artifacts. Coordinate live restarts with the user because
they use OpenWhispr to communicate.

## Brain memory and optional Jev advice

Brain stores reviewed memories with their sources. Use `openwhispr` for this
fork and `agent-orchestrator` for the Python service. Jev can make billed
requests for advice when configured. It reads the configured credential from
the environment first, then from the configured dotenv file.

Open **Workspace → More → Jev** and select `openwhispr` for
evidence checks, supported-memory proposals, duplicate and relationship advice,
known fixes, handoff evidence and the other reviewed workflows. The
Agent-Orchestrator `docs/jev-workflows.md` operator guide lists the payloads,
limits, cache behavior and commands.

The following command prepares evidence for a native coding worker.

```powershell
python "$env:USERPROFILE\Documents\Agent-Orchestrator\orchestrator.py" jev packet "recording never starts recovery" --project openwhispr --profile implementation --recipient codex
```

Include approved evidence in the native assignment. An independent chat does
not read Brain just because a key is configured. Use **Recall activity** for
memory feedback. Jev cannot approve memories, send messages, start handlers or
change the lead.

## Handoff and publishing

Record the actual branch/commit, scoped changes, commands/results, unresolved
risks, and the next safe live check in [CLAUDE_HANDOFF.md](../CLAUDE_HANDOFF.md).
Keep older decisions explicitly historical when implementation supersedes them.

When commit/push is explicitly requested, review the exact diff and destination,
exclude private/generated data, and write a descriptive commit message. The
personal fork is `Blast3d/OpenWhispr-Blast3d`. Verify the current remote and branch
before pushing. Never assume the request authorizes an upstream PR or merge.

The fork's `electron-builder.json` publication destination and release workflow
`GH_REPO` both name `Blast3d/OpenWhispr-Blast3d`. The release workflow requires
that repository, and its existing `v<package-version>` tag convention remains.
The inherited WinGet/Nix update workflows are upstream-only because their
package identifiers and download sources still describe the official app.
Do not redirect upstream helper-binary downloads merely to change the fork's
release destination. Runtime upstream updating remains separately disabled.

Destination validation does not establish installer or signing readiness.
The inherited Windows Azure signing and macOS identity/notarization settings
still need an explicitly configured fork signing identity before signed
packaging. The existing unsigned Windows override inherits the fork destination.
Keep application identity and profile migration decisions separate from this
destination correction.
