---
name: lean-skill-authoring
description: "Guides creation and revision of concise, repo-tracked OpenWhispr skills in .agents/skills/ (mirrored byte-identically to .claude/skills/) for recurring workflows and failure modes, even when the subject is Control Panel, STT, or watchers. Not for: user-global portable skills (self-skill-writing), single-incident notes (project-lessons), or in-headset VR skill menus (pimax-pcvr-development)."
---

# Lean Skill Authoring

Create OpenWhispr skills canonically under `.agents/skills/<skill-name>/SKILL.md` and mirror them byte-identically to `.claude/skills/<skill-name>/SKILL.md` so every coding agent shares the same rules.

## Keep a skill worth loading
- Include only facts that change decisions: observed failure modes, real safety boundaries, proven verification commands, and repo conventions.
- Start from a demonstrated failure or recurring workflow; add the smallest instruction that changes behavior, verify its effect, and cut boilerplate.
- Use the user-global `self-skill-writing` skill for the full distillation loop, counterfactual trigger testing, and cross-root placement rules. Keep this file focused on OpenWhispr repository conventions.
- Check `docs/agent-lessons.md` and existing skills before adding a new skill. Update or link an existing explanation instead of duplicating it.
- Separate confirmed behavior from open issues; record an open issue's cue and safe diagnostic next step without turning speculation into a rule.

## Structure & boundaries
- Lowercase, hyphenated `name` matching the folder name, with valid YAML frontmatter (`name` and third-person `description` with an explicit `Not for:` boundary).
- Aim for under 75 lines per new procedural skill (keep heavy reference docs scoped and split into `references/` only when reused).
- Exclude temporary local state, secrets, private contact IDs, stale model recommendations, and Cursor-only host assumptions (Cursor config paths, Cursor Canvas components, or Origin remotes).
- A skill guides decisions; it never authorizes commits, pushes, settings changes, restarts, or external messages.

## Validate & mirror
- Mirror every `.agents/skills/<name>/` edit byte-identically into `.claude/skills/<name>/` in the same change.
- Run `node scripts/check-skills.mjs` from `C:\Users\jacob\openwhispr` and resolve every error before claiming completion.
- If a commit is requested, include skill updates in the same reviewed commit as the work they document.
