# Maintenance cleanup, October 2-3, 2026

Published main before cleanup (OpenWhispr `526f6033`, Agent-Orchestrator `7167fd2`).

## Deprecated renderer source

Removed ten files (1,004 lines) without callers. Scanned 999 tracked
non-test files via TypeScript AST including dynamic imports. Only fonts used
globs. Typecheck/build passed. Local restore manifest, backups and Git remain.

Retained Jev, migrations, Claude owner keys, build helpers and adapters.
Deferred diarization evaluator (0/0 from missing fixtures).

## Skill cleanup and compatibility

Archived byte-identical deslop, detecting-performance-regressions,
gh-address-comments, gh-fix-ci, playwright, property-based-testing,
systematic-debugging and verification-before-completion duplicates. Codex/Claude
copies stayed (365→357 declarations). Restored find-local-agent-skills,
orchestrator-takeover and project-lessons after invented paths/model.
Five project pairs and Orchestrator mirrors matched. Verified backups at
`C:\Users\jacob\.codex\skill-cleanup-backups\20261003-relay-cleanup`.

Vibe/builder and Cursor/Cowork respect host, lead and permissions.
Managed/synced sources unchanged.

## Relay and Linux repairs

Recovered questions stay unarmed. Require valid IDs and bounded nonempty text.
Invalid metadata preserves request/cursor. Five reproductions, 152/152 passed.

`344d97a0` replaced unsupported `ATSPI_STATE_PROTECTED` with password-role
checks. Unknown roles fail closed. Kept terminal/selection guards.
Linux CI build passed. Live behavior untested.

## Relay desktop source integration

Request `352098d99657` (eight-file `B1317F47`) missed initial publication.
Review caught PowerShell packaging/ASAR and obsolete mailbox prompts.
Fix requires fresh binding and retains mailbox readback. No private replay
or live binding, cloud receipt or same-name identity proof.

Four-file concurrency passed 5,416 including database, zero failed, 35 skipped,
one TODO. Authorization timing mismatch denied safely. Focused rerun, format,
typecheck and renderer build passed.

## Evidence

Ubuntu CI led to 14 passing simulated Windows/Linux Discord/Piper checks.
Production unchanged. Disabled scanning blocked CodeQL upload.

Snapshots, checks, reviews and receipts stay local in
`relay-review-main-publication-20261003T053655Z-2b8bd6f5`.
Exclude runtime, mailbox, Brain, provider state and credentials.
