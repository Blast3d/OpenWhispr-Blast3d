# Selective upstream safety update ? October 2, 2026

This update keeps the v1.10.2 integration and the audited custom voice, notification,
Relay, recovery and paste-routing work. It does not import upstream main wholesale.

## Included source changes

- `a9a7baa7` / PR2413: render model Markdown images as deliberate links, restrict
  image sources, and guard external navigation on both renderer windows. The fork
  retains its stricter own-document navigation policy, rejects credential-bearing
  external web links and handles mail links consistently.
- `e22cb956` / PR2300: reject confidently duplicated cleanup output and preserve the
  original transcript. Custom prompts and genuine spoken repeats retain their behavior.
- `6d488f26` / PR2426: obtain the current self-hosted cleanup key at request time.
- `8e9ecd97` / PR2263: keep Gemini Live's trailing unfinalized text on stop.
- `5e74e7c9` / PR2299 and `acc806b2` / PR2371: lazy semantic search with a durable
  indexing journal, idle model release, and saved-preference meeting detection.
  The fork's recovered-note indexing callback uses the new journal interface.
  A reproduced upstream idle-release race is repaired by tracking admitted requests
  and rejecting stale idle probes across activity or worker changes.

The existing Electron41.10.7 and markdown-it14.3.1 security baseline is retained.
The package no longer copies a repository `.env` as an extra resource; runtime
profile settings remain local. New app connectors, managed-cloud routing changes and removal of Windows portable
packaging are outside this selective integration.

## Operation and rollback

Use the AI-Workspace `OpenWhispr Audit Fixes.ps1` launcher. It uses this validated
candidate's own Electron/dependencies and the existing staging profile. An existing
OpenWhispr instance must be closed first. A source merge alone does not update
another checkout's node_modules or compiled renderer.

The Reconciled launcher remains the prior runtime fallback. Before this update's
first activation, the staging database and preferences were backed up locally under
`%LOCALAPPDATA%\OpenWhispr-backups\upstream-safety-20261002`. Keep those private.
Never restore an old database over a running app or discard newer recordings.

Run evidence and final activation/merge receipts live in the ignored local folder
`.orchestration/upstream-safety-fixes-20261003T023850Z-11b3f24c`.
Automated source/build checks do not establish real spoken dictation, paste or
Discord delivery. Home/Away and explicit readback permissions remain in force.
