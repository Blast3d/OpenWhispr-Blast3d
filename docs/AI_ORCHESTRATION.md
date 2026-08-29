# Hermes, Codex, and Claude Code workflow

This is the local development workflow for OpenWhispr. Hermes is the coordinator;
Codex and Claude Code are terminal workers, not application dependencies. Nothing
here ships in the desktop app.

## One-time machine setup

1. Install Hermes for native Windows, then open a new PowerShell tab so its PATH is
   refreshed.
2. Run `hermes setup` and choose a provider. Hermes itself needs a model for planning
   and review; Codex and Claude Code keep their own login sessions.
3. Confirm all three CLIs:

   ```powershell
   hermes --version
   codex --version
   claude --version
   ```

4. From this repository, ask Hermes to run a read-only orientation:

   ```powershell
   Set-Location C:\Users\jacob\openwhispr
   hermes chat -q "Read HERMES.md, CLAUDE.md, and CLAUDE_HANDOFF.md. Inspect git status only. Summarize the safe next task; do not modify files."
   ```

Do not store provider keys or agent credentials in this repository. Hermes keeps its
own configuration under `%LOCALAPPDATA%\hermes`; Codex and Claude Code retain their
separate login credentials.

## Recommended feature cycle

```text
request -> Hermes plan -> Codex worktree implementation -> Claude review
        -> Hermes reconciliation -> human approval -> merge
```

Use this prompt for a normal feature:

```text
Work in C:\Users\jacob\openwhispr. Read HERMES.md, CLAUDE.md, and
CLAUDE_HANDOFF.md first. Inspect git status and preserve all existing changes.
Plan this request: <REQUEST>.

Delegate implementation to Codex in an isolated git worktree. Limit the task to
non-overlapping files, specify acceptance criteria and focused tests, and forbid
commits or pushes. Then have Claude Code review the resulting diff for Electron IPC
security, privacy, i18n, audio side effects, regressions, and missing tests. Return
the implementation summary, review findings, validation results, and a merge
recommendation. Do not merge anything.
```

## Routing guidance

| Task type | Default owner | Second opinion |
| --- | --- | --- |
| Focused helper, IPC, or test change | Codex | Claude Code review |
| Product flow, accessibility, privacy, or architecture decision | Claude Code analysis | Codex feasibility check |
| Multiple independent defects | Codex, one worktree each | Claude Code batch review |
| Active dirty worktree / uncertain scope | Hermes plans only | Human chooses next slice |

## Safe validation ladder

Run only what the change needs, in this order:

```powershell
npm test -- test/path/to/focused.test.js
npm run typecheck
npm run lint
npm run quality-check
```

Avoid `npm run build`, `npm run pack`, and `npm run dev` unless the task actually
requires them: OpenWhispr's scripts may compile native code and download artifacts.

## Recovery

- If one worker changes unexpected files, stop it and keep the worktree for review.
- If Codex and Claude disagree, Hermes reports both positions and does not choose a
  merge without a test or a human decision.
- If a task needs a secret, real account, production service, or a system-level
  installation, Hermes asks the human before proceeding.
