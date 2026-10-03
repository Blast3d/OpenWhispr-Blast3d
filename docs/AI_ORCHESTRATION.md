# Codex and Claude Code collaboration workflow

Updated October 2, 2026. Either agent can work on this repository directly.
Standalone Hermes is an optional legacy target, not an app dependency.
For this configured workspace, substantial work uses the installed
`multi-model-orchestrator` workflow and maintained Agent-Orchestrator startup.
Small self-contained tasks can stay with the current lead.

## Orient before changing anything

Read [AGENTS.md](../AGENTS.md), the [current handoff](../CLAUDE_HANDOFF.md), and the
relevant [agent lessons](agent-lessons.md). Use the [user manual](USER_MANUAL.md)
for intended operation and [Collaborator features](../COLLABORATOR_FEATURES.md)
for fork scope. Check the current source when a document and implementation differ.

Codex discovers project skills in `.agents/skills/`; Claude Code uses matching
`.claude/skills/` entries. These are guidance, not background programs or proof
that every skill's full instructions were loaded. Read the relevant skill for the
task. Keep the canonical and mirrored copies aligned if changing them.

In the existing checkout:

```powershell
git status --short
git branch --show-current
git remote -v
```

Preserve the dirty worktree, local contact registry, private settings, model files,
and unrelated user projects. Do not infer permission to commit, push, restart the
voice app, send a real message, or install system software from a review request.

## Small implementation and review cycle

1. State the behavior being changed and what must stay the same.
2. Resolve material product choices before coding; ask one focused question at a
   time when needed. Record the answer in the relevant design/decision document.
3. Implement a bounded change with focused regression tests.
4. Review the diff for IPC trust boundaries, privacy, target/contact correctness,
   microphone/readback races, shutdown, and accidental data loss.
5. Validate in proportion to the change and report automated versus live evidence.
6. Update the manual, feature inventory, and handoff when behavior changes. Add a
   project lesson only for verified reusable knowledge not already documented.

Before substantial coding, research or multi-agent work, start a scoped run or
resume its exact owner/session/generation with `orchestrator.py start`. Read the
returned operating guide and scoped Brain recall before assigning workers; reload
startup after a checkpoint changes the generation. Give native workers that
guidance and relevant authorized recall in their actual assignments. Use bounded
non-overlapping ownership or read-only review with exact inputs and acceptance
criteria. Suitable independent workers can participate automatically within
existing content and provider authorization. Do not silently send private
transcripts, logs, contacts or credentials to another tool. Resolve disagreements
against current source; ask when a material product choice remains.

For an upstream backend/model change that overlaps custom files, use an isolated
branch/worktree trial with the user's intended scope. Do not merge upstream
wholesale or remove working local changes to get a clean test environment.

## Validation ladder

Use the project's Node version (`.nvmrc`, currently 24). On this Windows machine,
use `npm.cmd` so blocked PowerShell shims do not interfere. For focused tests,
invoke Node's test runner directly; appending a filename to the broad npm test
script is not the same as narrowing its existing glob.

```powershell
node --require ./test/helpers/harness/blockBrowserLaunch.cjs --import tsx --test test/helpers/spokenCommands.test.js test/helpers/audioProfiles.test.js
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run build:renderer
git diff --check
```

For docs-only changes, formatting, link checks, and source verification usually
suffice. For a broader code change, run `npm.cmd test` as appropriate and report
any failures/skips honestly. Synthetic IPC/audio fixtures do not prove real
Discord capture, audible Piper output, startup behavior, or long-session stability.

Avoid packaging or starting the app just to validate prose. `npm.cmd run dev`,
`npm.cmd run build`, and packaging scripts may start processes, compile native
helpers, or download artifacts. Coordinate live restarts with the user because
they use OpenWhispr to communicate.

## Shared Jev memory for OpenWhispr work

Agent-Orchestrator's Brain is configured for the `openwhispr` project as well as
`agent-orchestrator`. It reads only `OPENROUTER_API_KEY` from this app's `.env`;
the example contains the variable name, never a real key. Jev provides bounded
semantic advice while Brain retains reviewed memories and their source proofs.

Use the Memory dashboard's **Jev workflows** page and select `openwhispr` for
evidence checks, supported-memory proposals, duplicate and relationship advice,
known fixes, handoff evidence and the other reviewed workflows. The
Agent-Orchestrator `docs/jev-workflows.md` operator guide lists the payloads,
limits, cache behavior and commands.

To prepare evidence for a native coding worker:

```powershell
python "C:\path\to\Agent-Orchestrator\orchestrator.py" jev packet "recording never starts recovery" --project openwhispr --profile implementation --recipient codex
```

The lead must supply that packet and the operating guide in the actual worker
assignment. Guarded Orchestrator dispatch supplies scoped recall automatically.
An independent chat does not read Brain merely because the API key is configured.
Use the existing Recall activity feedback to record whether memory helped,
was neutral, or harmed an accepted task. Advice never approves memories, sends
messages, starts handlers, or changes the current lead.

## Handoff and publishing

Record the actual branch/commit, scoped changes, commands/results, unresolved
risks, and the next safe live check in [CLAUDE_HANDOFF.md](../CLAUDE_HANDOFF.md).
Keep older decisions explicitly historical when implementation supersedes them.
Do not turn “tested helper” into “tested end-to-end.”

When commit/push is explicitly requested, review the exact diff and destination,
exclude private/generated data, and write a descriptive commit message. The
personal fork is `Blast3d/OpenWhispr-Blast3d`; verify the current remote and branch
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
