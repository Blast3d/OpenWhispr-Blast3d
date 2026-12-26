# Selective upstream safety update ? October 2, 2026

Kept v1.10.2, voice, notifications, Relay, recovery and paste.

## Included source changes

- `a9a7baa7`/PR2413 linked Markdown images, restricted sources and guarded both
  windows. Kept own-document rules and blocked credentialed links.
- `e22cb956`/PR2300 reverted duplicated cleanup except custom prompts and genuine repeats.
- `6d488f26`/PR2426 refreshes self-hosted key per request.
- `8e9ecd97`/PR2263 preserved Gemini Live tails.
- `5e74e7c9`/PR2299 and `acc806b2`/PR2371 added lazy journaled search including
  recovered notes, saved detection preferences and idle release with
  admission tracking against stale probes.

Retained Electron 41.10.7, markdown-it 14.3.1 and Windows portable packaging.
Excluded bundled `.env`, new connectors and cloud routing changes.

## Operation and rollback

Quit first. AI-Workspace `OpenWhispr Audit Fixes.ps1` used staging and its
own build. Reconciled was fallback. Protect
`%LOCALAPPDATA%\OpenWhispr-backups\upstream-safety-20261002`.
Never overwrite live databases or newer recordings.

Evidence in `.orchestration/upstream-safety-fixes-20261003T023850Z-11b3f24c`.
Verify speech, paste and Discord live. Respect profiles/readback permissions.
