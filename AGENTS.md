# Shared Agent Skills

This repository provides automatically discoverable project skills. Codex reads
`.agents/skills/`; Claude Code reads `.claude/skills/`. The matching skill
folders contain the same instructions, so an agent should use the relevant
skill from its native location without requiring the user to invoke it by name.

Keep `.agents/skills/` as the canonical source when changing a skill. Update
the matching `.claude/skills/` entry in the same change so both agents remain
consistent. Do not put project-specific skills in a user-level profile.
