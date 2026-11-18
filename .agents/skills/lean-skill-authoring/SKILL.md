---
name: lean-skill-authoring
description: Create or update concise, repo-tracked agent skills for recurring OpenWhispr work. Use when turning a demonstrated workflow, failure mode, or review rule into reusable instructions without adding boilerplate or unnecessary resources.
---

# Lean Skill Authoring

Create skills under `.agents/skills/<skill-name>/SKILL.md` so they are reviewable, auto-discovered by Codex, and travel with this fork.

## Keep a skill worth loading

- Include only facts that change an agent's decisions: a real failure pattern, an important boundary, a proven verification step, or a project convention.
- Start from failures already observed in task attempts. Add the smallest instruction that addresses them, confirm the behavior changes with it, and cut what does not help.
- A skill is warranted for expertise the model lacks or a method that must be followed exactly. Do not install skill packs by default. Retire a skill when it no longer helps; every loaded skill costs context.
- Use a concise, discriminating description that says when the skill applies. Do not make a catch-all skill.
- Keep one `SKILL.md` unless a script, reference, or asset will be reused and materially avoids rediscovery or repeated error.
- Separate confirmed behavior from an open issue. For an open issue, record the observed cue and safe next diagnostic step; do not turn a theory into a rule.

## Preserve scope and safety

- A skill guides decisions; it does not authorize commits, pushes, settings changes, restarts, or external messages.
- Do not encode temporary local state, secrets, private contact IDs, or stale model recommendations.
- Prefer a narrow correction to adding universal instructions after every one-off problem.

## Reuse verified lessons

- Check `docs/agent-lessons.md` and the relevant existing skill before adding a
  new rule. Update the existing explanation or link to it instead of duplicating it.
- After a non-obvious fix, keep only the symptom, established cause, verified
  fix, evidence, and next-time check. Routine edits do not need new notes.
- Promote a repeated lesson or consequential failure mode into a skill when
  it changes future decisions. Keep generic workflow guidance in the portable
  `project-lessons` skill and OpenWhispr facts in this repository.

## Finish cleanly

- Use lowercase, hyphenated names and valid YAML frontmatter with `name` and `description`.
- Update the matching `.claude/skills/` copy with the same content whenever
  changing the canonical `.agents/skills/` entry.
- Read the finished skill as if encountering it cold: it should identify the workflow, the non-obvious constraints, and the right evidence to inspect.
- Validate new skills with the available skill validator when practical. If a
  commit is requested, include them in the same reviewed commit as the work they document.
