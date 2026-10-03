# Maintenance cleanup, October 2-3, 2026

Both existing main branches were published after Relay integration review:
OpenWhispr `526f6033` and Agent-Orchestrator `7167fd2`. Subsequent cleanup is
incremental and keeps working voice, provider, memory and migration adapters.

## Deprecated renderer source

Removed ten unreachable components/hooks/store files, totaling 1,004 lines.
A TypeScript AST scan of 999 tracked non-test code files found no import,
re-export, require or dynamic-import callers. The renderer has no component
discovery glob; its sole module glob loads font assets. Tests, scripts and
tracked documentation have no external name references. Current typecheck and
renderer build pass after removal. The exact originals and restore manifest
are backed up locally; Git history also retains them.

The active Jev catalogue modules, model/settings migrations, historical Claude
owner keys, cross-platform build helpers and provider adapters remain in use.
An orphan diarization evaluator still needs a separate decision: its fixtures
are absent and its current zero-fixture invocation reports a misleading 0/0
success. It is recorded in the local audit rather than treated as validation.

## Skill cleanup and compatibility

Eight complete-folder duplicates were archived from the shared global skills
root: deslop, detecting-performance-regressions, gh-address-comments, gh-fix-ci,
playwright, property-based-testing, systematic-debugging and
verification-before-completion. Each retained Codex and Claude consumer still
matches the archived copy. Three corrupted mirrors were restored from maintained
source: find-local-agent-skills, orchestrator-takeover and project-lessons.
Their former provider-name substitutions invented incorrect paths and a
nonexistent Codex Opus model. Scoped declarations fell from 365 to 357; the
conversation's cached skill list refreshes in a later session.

Backups and byte-verified restore mappings are at
`C:\Users\jacob\.codex\skill-cleanup-backups\20261003-relay-cleanup`.
All five project provider pairs and the maintained orchestration mirrors agree.
The repository instructions now fit optional Vibe/builder and Cursor/Cowork
imports to the actual host, recorded lead and existing user authorization.
Managed bundles and imported synced packages keep their upstream source.
The local audit records remaining host-adaptation conflicts for bounded follow-up.

## Relay and Linux repairs

Restored Relay questions now require a valid message ID and nonempty bounded
string text. Invalid question metadata leaves the durable request and cursor
intact and cannot arm an answer. Valid recovered questions still start unarmed.
Five malformed-state cases reproduce the prior defect; the affected composed
suite passes 152 tests with no failures or skips.

GitHub's Linux helper compile identified an unsupported `ATSPI_STATE_PROTECTED`
constant. Commit `344d97a0` checks the password role instead, rejects failed or
unknown role lookup, and retains the terminal and selection guards. The actual
Linux workflow compiles, links and verifies the corrected helper successfully.
This is build/source proof; live Linux editable-field behavior is a separate gate.

## Relay desktop source integration

Relay request `352098d99657` names immutable patch `B1317F47` for an eight-file
desktop route. It was absent from the first publication. Independent review
reproduced two integration defects: the PowerShell helper was omitted from the
package and resolved inside ASAR, and retained mailbox questions advertised an
answer command that the desktop route no longer performed. The corrected source
is integrated and passes final validation. New Relay dictation
requires a fresh explicit desktop binding; retained mailbox replies keep their
durable readback handling. The
synthetic UI tests do not establish real composer binding, cloud
receipt or same-name conversation identity. No real message or private transcript
was replayed during this maintenance work.

Final fresh validation passes 5,416 tests with zero failures, 35 skipped and one
todo, including required database tests. Formatting, typecheck and renderer build
also pass. A prior unconstrained parallel run had one timing-sensitive Windows
authorization reason mismatch; the whole focused authorization file and the final
full suite with four concurrent test files pass. The denial itself remained safe.

## Evidence

A subsequent Ubuntu CI run exposed two Windows-only test expectations in Discord
contact selection and Piper failure handling. Explicit platform fixtures retain
the Windows assertions and add strict unsupported-platform/no-effect checks.
All fourteen affected tests pass under Windows and Linux simulation; production
code is unchanged by this follow-up. GitHub reports code scanning disabled for
this repository, so the CodeQL upload remains a separate configuration limit.

The exact source snapshots, baseline failures, fresh checks, backup manifests,
provider reviews and publication receipts are local in the Orchestrator run
`relay-review-main-publication-20261003T053655Z-2b8bd6f5`. Private runtime, mailbox,
Brain, provider state and credentials are excluded from repository publication.
