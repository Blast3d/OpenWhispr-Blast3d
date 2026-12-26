export const WORKERS = ["Claude", "Codex", "Gemini", "Grok"] as const;
export const PICKS = 2;
export type WorkshopPoll = {
  workers: Partial<Record<(typeof WORKERS)[number], string[]>>;
  lead?: { name: string; ideaId: string };
};

// Store one ballot per worker, keyed by stable idea IDs. Never infer a vote
// from a proposal's author, the row order, or the personal vote toggle.
export function readPoll(value: unknown, ideas: { id: string }[]): WorkshopPoll | undefined {
  if (!value || typeof value !== "object") return;
  const { workers, lead } = value as WorkshopPoll;
  if (!workers || typeof workers !== "object" || Array.isArray(workers)) return;
  const ids = new Set(ideas.map((i) => i.id));
  const poll: WorkshopPoll = { workers: {} };
  for (const name of WORKERS) {
    const choices = workers[name];
    if (!Array.isArray(choices)) continue;
    const valid = [...new Set(choices.filter((id) => ids.has(id)))];
    if (valid.length > 0 && valid.length <= PICKS) poll.workers[name] = valid;
  }
  if (lead && typeof lead.name === "string" && lead.name.trim() && ids.has(lead.ideaId)) {
    poll.lead = { name: lead.name.trim(), ideaId: lead.ideaId };
  }
  return poll;
}

export function votersFor(poll: WorkshopPoll | undefined, id: string): string[] {
  if (!poll) return [];
  const names: string[] = WORKERS.filter((name) => poll.workers[name]?.includes(id));
  if (poll.lead?.ideaId === id) names.push(poll.lead.name + " (lead)");
  return names;
}
