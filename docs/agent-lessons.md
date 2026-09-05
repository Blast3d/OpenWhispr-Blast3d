# OpenWhispr Agent Lessons

Use this as a small index of reusable project knowledge. Search the relevant
topic before repeating an investigation; check the linked code when behavior
may have changed.

## Maintained guidance

- [User manual](USER_MANUAL.md): operating instructions and Home/Away/Discord
  setup; use it before treating intended behavior as a new bug.
- [Current handoff](../CLAUDE_HANDOFF.md): working-tree status, validation limits,
  and safe next checks for both Codex and Claude Code.

- [Hands-free maintenance](../.agents/skills/openwhispr-hands-free-maintenance/SKILL.md):
  missed command keywords, paste versus send, readback interruption, target
  routing, and measurement of local speech timing. Its known-issue section
  distinguishes an open recognition problem from verified operating guidance.
- [Lean skill authoring](../.agents/skills/lean-skill-authoring/SKILL.md):
  capture a useful failure pattern without accumulating broad rules; keep
  Codex and Claude skill copies synchronized.

## Recording a new lesson

Add an entry only for verified knowledge not already covered by the guidance
above. Include the symptom, established cause and fix, repository-relative
evidence, date checked, and the next-time diagnostic or prevention step.
Update an existing entry when the behavior changes. Keep untested hypotheses
in a separate, clearly labeled open-issue section, outside the verified lessons.

The portable `project-lessons` skill describes this workflow for both agents.
This document and the project skill instructions remain usable without a
global skill installation.

## Verified lessons — 2026-09-04

- **Model tests must isolate the cache boundary, not only Electron home.**
  On Windows, `modelDirUtils.getCacheRoot()` honors `USERPROFILE` or an explicit
  cache override before the mocked Electron home. Model fixtures consequently
  attempted writes to real installed weights; sandbox protection blocked them.
  The Gemma drafter, local reasoning chain, and model download-status tests now
  stub `getCacheRoot` and assert the model directory before initialization.
  Evidence: all 17 tests in `test/helpers/gemmaMtpDrafter.test.js`,
  `localReasoningBridgeChain.test.js`, and `modelManagerBridgeDownloadStatus.test.js`
  pass. Next time, validate the resolved path before any fixture write/delete;
  do not bypass a model-cache permission failure by elevating the test runner.

- **Pending readback needs its own ordered, cancellable lifecycle.**
  `isRecording` includes both silent listening and real speech. Incoming replies
  must preserve an utterance, including speech detected before the auto-stop
  poll. Only proven-silent always-listening may be cancelled; streaming uses
  streaming cancellation. New replies enqueue without invalidating earlier
  ones. A Discord watcher must own its lifecycle token before its first await
  and recheck it after capture. Evidence: `test/helpers/pushedReadback.test.js`
  and `test/helpers/discordReadbackLifecycle.test.js` cover active speech,
  startup, FIFO delivery, interruption, errors, and stop/start races. Next time,
  test delayed capture and overlapping replies, not just author filtering.

- **JSONL notification does not mean a whole event was written.**
  Codex readback previously advanced past incomplete JSON and lost the reply.
  Advance the offset only through the last newline so the tail can be reread;
  keep historical first-observation baselines intact. Evidence:
  `test/helpers/codexReadbackWatcher.test.js` covers split writes, independent
  files, malformed lines, truncation, and no historical replay. Next time,
  include partial-write tests for file watchers.

- **Inbox controls cross renderer boundaries and need attempt identities.**
  The control panel and dictation renderer do not share React refs. Main owns
  session inbox state; the dictation renderer retains the microphone-aware FIFO.
  A replay has a new attempt number so completion of an earlier skipped attempt
  cannot mark the replay as read. Check the current contact again before speaking,
  not only when its message arrives. Evidence: `handsFreeSession.test.js`,
  `handsFreeIpc.test.js`, and `pushedReadback.test.js`. Next time, test selection
  changes and permission revocation while messages are waiting or playing.

These checks use synthetic audio/IPC/filesystem boundaries; they do not replace
a live microphone, Piper, and approved-contact Discord test after restart.

## Long-session safeguards — 2026-09-04

- **Cap active inbox state independently of completed history.** A 100-entry
  completed-history limit did not bound pending replies or conversation metadata.
  `handsFreeSession` now holds 500 active entries, saves overflow locally, and prunes
  unused conversation records. Durable replies are only removed when read/skipped;
  loading and renderer reload must not acknowledge or auto-speak them. Evidence:
  `handsFreeSession.test.js`, `readbackArchive.test.js`, `handsFreeIpc.test.js`.
- **Read JSONL by byte range, not whole-file string slices.** Offsets alone did not
  reduce allocations when the watcher still called `readFileSync` for the entire
  growing transcript. The shared bounded reader retains split UTF-8 bytes until
  a newline, skips historical tails, and limits per-poll work/file state. Evidence:
  `incrementalJsonlReader.test.js`, both readback watcher tests. Next time, test
  actual bytes read, not only final emitted text.
- **Auto-start must handle false/rejected starts as well as busy snapshots.**
  The re-arm callback previously awaited a start without checking its result.
  Retries now cover that boundary and use cancellation generations. Evidence:
  `alwaysListeningRestart.test.js`. The original transient device/policy condition
  on the user's startup remains unconfirmed; the missing retry is reproduced.
- **A runaway-recording guard must not use the normal stop/send path.** Background
  noise can continuously satisfy speech detection and defeat idle recycling.
  The independent duration/byte guard replaces recorder finalization, preserves
  the final audio chunk, disconnects streaming, and saves local recovery parts.
  Failed recovery remains in memory and blocks restart instead of losing audio.
  Evidence: `captureSafety.test.js`, `recordingRecovery.test.js`. Next time, assert
  no transcription/send, final-chunk retention, disk failure, and no automatic rearm.

These are application safeguards, not a diagnosis or fix for Windows blue screens.
Long-duration live recording and hardware stability remain separate checks.
