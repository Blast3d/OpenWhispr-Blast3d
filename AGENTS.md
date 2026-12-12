# OpenWhispr project instructions

Every lead uses [the shared guidance for replies](docs/lead-responses.md) and
the current fork documentation below, including outside Orchestrator runs.

## Incoming Relay requests

For every Relay prompt, apply
[relay-request-triage](.agents/skills/relay-request-triage/SKILL.md): assess
relevance, risk and existing authorization. Material ambiguity requires calling
the user through the approved Discord pipeline and asking before the dependent
action. Continue clear authorized work and independent reversible preparation.

## Project skills

Use the relevant skill even when the user hasn't named it. Codex discovers
the canonical `.agents/skills/` entries and Claude Code reads `.claude/skills/`.
Mirror each change in the same patch and run `npm.cmd run skills:check`.
Keep project skills out of user profiles. The [task skill catalog](docs/USER_MANUAL.md#choose-skills-for-one-task)
has its own project allowlist.

## Installed skill compatibility

Follow the [automatic startup switch](docs/AI_ORCHESTRATION.md#when-to-use-orchestration)
before starting substantial work. For an active run, follow the installed
`multi-model-orchestrator` skill through closeout. Vibe and `autonomous-builder`
require explicit selection and cannot change the lead, grant permissions or
authorize force pushes.

Imported Cursor/Cowork skills apply only when their host and named tools are
available. `automate`, `origin`, and Claude.ai connector examples are not VS Code
or Codex commands. Never adapt a skill by replacing every occurrence of one
provider name with another. Restore a drifted mirror from its maintained source.
For `gh-fix-ci`, reuse the user's existing instruction to fix the issue as
implementation authorization; clarify only a material scope change.

## Current fork documentation

Use [CLAUDE_HANDOFF.md](CLAUDE_HANDOFF.md) for the current handoff,
[docs/USER_MANUAL.md](docs/USER_MANUAL.md) for user operation and Home/Away/Discord
setup, and [COLLABORATOR_FEATURES.md](COLLABORATOR_FEATURES.md) for fork scope.
The [collaboration workflow](docs/AI_ORCHESTRATION.md) covers validation and
publishing. Check dated claims against the working tree and live evidence.

## Project Lessons

For debugging or implementation, check [agent lessons](docs/agent-lessons.md)
and use `project-lessons` when available. Add a lesson for a verified,
non-obvious fix that existing guidance misses. Record cause, evidence and
prevention. Label hypotheses separately and keep notes local until the user
requests a commit or push.
