# OpenWhispr collaboration workflow

## When to use orchestration

Keep small tasks, Git and questions direct unless asked. Check the switch before substantial coding, research or teamwork.

```powershell
python "$env:USERPROFILE\Documents\Agent-Orchestrator\orchestrator.py" automatic status
```

- Off/unavailable/`disabled` means direct work, no runs or dispatch. Explicit
  manual starts omit `--automatic`.
- On requires `multi-model-orchestrator` and `start --automatic` with actual
  lead, workspace, name, objective and project `openwhispr`.
- Existing policy persists. Resume exact run, owner, session and generation.
  Read checkpoint, reviews, guide and scoped Brain recall. Reload startup
  after generation changes.

Follow Orchestrator `docs/startup-and-closeout.md`. New mixes include the
lead and require accepted work from every other family. Voice target is separate.

## Skills and worker context

[Discovery](../AGENTS.md#project-skills) and mirrors don't grant [task eligibility](USER_MANUAL.md#choose-skills-for-one-task).
Check `config/skill-packs.json`, project and files.

Give native workers `app/assets/worker-guide.md`, authorized recall, skills,
scope and checks. Dispatch includes the guide even without recall.
Distinguish selection, delivery and usefulness.

## Protect the working checkout

Read [rules](../AGENTS.md), [handoff](../CLAUDE_HANDOFF.md) and [lessons](agent-lessons.md).
Inspect branch and both diffs. Preserve edits, contacts, settings and models.
Private data needs per-provider approval. Review targeting, IPC, audio races
and shutdown. Reviews authorize no restart, messages, installs or publication.
Test upstream selectively in isolation.

## Validation ladder

Use `.nvmrc` (Node 24), Windows `npm.cmd`. Target tests directly.

```powershell
node --require ./test/helpers/harness/blockBrowserLaunch.cjs --import tsx --test test/helpers/spokenCommands.test.js test/helpers/audioProfiles.test.js
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run build:renderer
git diff --check
```

`npm.cmd test` runs all. Report skips/failures separately from live checks.
For docs check format, links and sources. Avoid packaging, `npm.cmd run dev`
and `npm.cmd run build`. Coordinate restarts with the user.

## Brain memory and optional Jev advice

Scope Brain to `openwhispr` or `agent-orchestrator`. **Workspace > More > Jev**
offers billed advice (environment key before dotenv). See `docs/jev-workflows.md`.

```powershell
python "$env:USERPROFILE\Documents\Agent-Orchestrator\orchestrator.py" jev packet "recording never starts recovery" --project openwhispr --profile implementation --recipient codex
```

Send approved evidence explicitly. Use **Recall activity** for feedback.
Jev cannot approve memory, dispatch, message or switch leads.

## Handoff and publishing

[Log](../CLAUDE_HANDOFF.md) branch/commit, changes, results, history, risks
and next live check. Require explicit commit/push approval. Verify diff, branch
and remote. Exclude private/generated data. Upstream PRs/merges need separate approval.

`electron-builder.json` and `GH_REPO` use `Blast3d/OpenWhispr-Blast3d`
(`v<package-version>`). Keep WinGet/Nix upstream-only, helper downloads intact
and runtime updates off. Configure fork Azure/macOS signing and notarization
separately. Unsigned Windows inherits destination. Decide identity/profile changes separately.
