# Shared Agent Skills

Every lead uses [the shared guidance for replies](docs/lead-responses.md) and
the current fork documentation below, including outside Orchestrator runs.

## Incoming Relay requests

For every Relay prompt, apply
[relay-request-triage](.agents/skills/relay-request-triage/SKILL.md): assess
relevance, risk and existing authorization. Material ambiguity requires calling
the user through the approved Discord pipeline and asking before the dependent
action. Continue clear authorized work and independent reversible preparation.

This repository provides automatically discoverable project skills. Codex reads
`.agents/skills/`; Claude Code reads `.claude/skills/`. The matching skill
folders contain the same instructions, so an agent should use the relevant
skill from its native location without requiring the user to invoke it by name.

Keep `.agents/skills/` as the canonical source when changing a skill. Update
the matching `.claude/skills/` entry in the same change so both agents remain
consistent. Do not put project-specific skills in a user-level profile.

## Installed skill compatibility

For substantial work, use the installed `multi-model-orchestrator` and the exact
recorded run's startup/closeout workflow. Vibe and `autonomous-builder` are
alternate workflows only when explicitly selected; they cannot establish a second
lead, override current permissions, or authorize force pushes.

Imported Cursor/Cowork skills apply only when their host and named tools are
available. `automate`, `origin`, and Claude.ai connector examples are not VS Code
or Codex commands. Never adapt a skill by replacing every occurrence of one
provider name with another. Restore a drifted mirror from its maintained source.
For `gh-fix-ci`, reuse the user's existing instruction to fix the issue as
implementation authorization; clarify only a material scope change.

## Current fork documentation

Use [CLAUDE_HANDOFF.md](CLAUDE_HANDOFF.md) for the current handoff for either agent,
[docs/USER_MANUAL.md](docs/USER_MANUAL.md) for user operation and Home/Away/Discord
setup, and [COLLABORATOR_FEATURES.md](COLLABORATOR_FEATURES.md) for fork scope.
The [collaboration workflow](docs/AI_ORCHESTRATION.md) describes safe validation
and publishing. Verify dated status against the current worktree; historical
design notes are not proof that a feature is implemented or live-tested.

## Project Lessons

For related debugging or implementation, use `docs/agent-lessons.md` to find
existing lessons and maintained guidance. After a verified, non-obvious fix,
capture a short reusable lesson when the existing guidance does not cover it.
Record the cause, evidence, and next-time prevention step; keep hypotheses
separate and clearly labeled unverified. Routine edits do not need a lesson. Use `project-lessons` when
available and keep notes local until a commit or push is requested.
