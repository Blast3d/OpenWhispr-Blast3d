---
name: lean-skill-authoring
description: Create or update concise, repo-tracked agent skills for recurring OpenWhispr work. Use when turning a demonstrated workflow, failure mode, or review rule into reusable instructions without adding boilerplate or unnecessary resources.
---

# Lean Skill Authoring

Create skills under `.agents/skills/<skill-name>/SKILL.md` so they are reviewable, auto-discovered by Codex, and travel with this fork.

## Keep a skill worth loading

- Include only facts that change an agent's decisions: a real failure pattern, an important boundary, a proven verification step, or a project convention.
- Use a concise, discriminating description that says when the skill applies. Do not make a catch-all skill.
- Keep one `SKILL.md` unless a script, reference, or asset will be reused and materially avoids rediscovery or repeated error.
- Separate confirmed behavior from an open issue. For an open issue, record the observed cue and safe next diagnostic step; do not turn a theory into a rule.

## Preserve scope and safety

- A skill guides decisions; it does not authorize commits, pushes, settings changes, restarts, or external messages.
- Do not encode temporary local state, secrets, private contact IDs, or stale model recommendations.
- Prefer a narrow correction to adding universal instructions after every one-off problem.

## Finish cleanly

- Use lowercase, hyphenated names and valid YAML frontmatter with `name` and `description`.
- Read the finished skill as if encountering it cold: it should identify the workflow, the non-obvious constraints, and the right evidence to inspect.
- Validate new skills with the available skill validator when practical, then include them in the same reviewed commit as the work they document.
