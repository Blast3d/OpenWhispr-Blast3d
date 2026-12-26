import type { Snapshot } from "./model";

// Keep results tied to the exact wording reviewed. The caller owns storage, IDs and clocks.
export type Outcome = "pass" | "fail";
export type GoalStatus = "supported" | "failed" | "requested" | "unproven";
export interface ClaimVersion {
  readonly revision: number;
  readonly text: string;
}
export interface Evidence {
  readonly id: string;
  readonly seq: number;
  readonly revision: number;
  readonly recordedAt: string;
  readonly description: string;
  readonly sourceRef: string;
  readonly outcome: Outcome;
}
export interface Retraction {
  readonly evidenceId: string;
  readonly seq: number;
  readonly at: string;
}
export interface CheckRequest {
  readonly id: string;
  readonly seq: number;
  readonly revision: number;
  readonly requestedAt: string;
}
export interface Goal {
  readonly id: string;
  readonly claims: readonly ClaimVersion[];
  readonly evidence: readonly Evidence[];
  readonly retractions: readonly Retraction[];
  readonly requests: readonly CheckRequest[];
  readonly nextSeq: number;
}
export type EvidenceInput = Omit<Evidence, "seq" | "revision">;
export type Result<T> = { ok: true; value: T } | { ok: false; error: string };
export interface EvidenceCounts {
  total: number;
  active: number;
  retracted: number;
  pass: number;
  fail: number;
  earlierWording: number;
}
export type StatusCounts = Record<GoalStatus, number> & { total: number };
export interface LoadResult {
  goals: Goal[];
  rejected: { index: number; error: string }[];
}

export const LIMITS = {
  id: 64,
  claim: 500,
  description: 1000,
  sourceRef: 640,
  items: 500,
  goals: 1000,
  storedChars: 5_000_000,
} as const;

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const err = (error: string): { ok: false; error: string } => ({ ok: false, error });
const text = (s: unknown, max: number): string | null => {
  if (typeof s !== "string") return null;
  const t = s.trim();
  return t.length > 0 && t.length <= max ? t : null;
};
const isTime = (s: unknown): s is string =>
  typeof s === "string" && s.length <= 40 && Number.isFinite(Date.parse(s));
const isSeq = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const last = <T>(xs: readonly T[]): T | undefined => xs[xs.length - 1];
const usedIds = (g: Goal) =>
  new Set([...g.evidence.map((e) => e.id), ...g.requests.map((r) => r.id)]);

export const currentClaim = (g: Goal): ClaimVersion => g.claims[g.claims.length - 1];
export const claimFor = (g: Goal, e: Evidence): ClaimVersion => g.claims[e.revision - 1];
export const retractedIds = (g: Goal): Set<string> =>
  new Set(g.retractions.map((r) => r.evidenceId));

export function createGoal(id: string, claim: string): Result<Goal> {
  const gid = text(id, LIMITS.id),
    c = text(claim, LIMITS.claim);
  if (!gid) return err("invalid goal id");
  if (!c) return err(`claim must be 1-${LIMITS.claim} characters`);
  return ok({
    id: gid,
    claims: [{ revision: 1, text: c }],
    evidence: [],
    retractions: [],
    requests: [],
    nextSeq: 0,
  });
}

/** New wording starts a new revision; evidence and requests for earlier wording stop counting. */
export function reviseClaim(g: Goal, claim: string): Result<Goal> {
  const c = text(claim, LIMITS.claim),
    cur = currentClaim(g);
  if (!c) return err(`claim must be 1-${LIMITS.claim} characters`);
  if (c === cur.text) return ok(g);
  if (g.claims.length >= LIMITS.items) return err("too many revisions");
  return ok({ ...g, claims: [...g.claims, { revision: cur.revision + 1, text: c }] });
}

export function addEvidence(g: Goal, input: EvidenceInput): Result<Goal> {
  const id = text(input.id, LIMITS.id),
    description = text(input.description, LIMITS.description);
  const src = text(input.sourceRef, LIMITS.sourceRef);
  if (!id || usedIds(g).has(id)) return err("evidence id missing or already used");
  if (!description) return err(`description must be 1-${LIMITS.description} characters`);
  if (src === null) return err(`sourceRef must be 1-${LIMITS.sourceRef} characters`);
  if (!isTime(input.recordedAt)) return err("invalid recordedAt");
  if (input.outcome !== "pass" && input.outcome !== "fail")
    return err("outcome must be pass or fail");
  if (g.evidence.length >= LIMITS.items) return err("too much evidence");
  const e = {
    id,
    seq: g.nextSeq,
    revision: currentClaim(g).revision,
    recordedAt: input.recordedAt,
    description,
    sourceRef: src,
    outcome: input.outcome,
  };
  return ok({ ...g, evidence: [...g.evidence, e], nextSeq: g.nextSeq + 1 });
}

export function retractEvidence(g: Goal, evidenceId: string, at: string): Result<Goal> {
  if (!g.evidence.some((e) => e.id === evidenceId)) return err("unknown evidence");
  if (retractedIds(g).has(evidenceId)) return err("evidence already retracted");
  if (!isTime(at)) return err("invalid retraction time");
  return ok({
    ...g,
    retractions: [...g.retractions, { evidenceId, seq: g.nextSeq, at }],
    nextSeq: g.nextSeq + 1,
  });
}

export function requestCheck(g: Goal, id: string, requestedAt: string): Result<Goal> {
  const rid = text(id, LIMITS.id);
  if (!rid || usedIds(g).has(rid)) return err("request id missing or already used");
  if (!isTime(requestedAt)) return err("invalid requestedAt");
  if (g.requests.length >= LIMITS.items) return err("too many requests");
  const r: CheckRequest = {
    id: rid,
    seq: g.nextSeq,
    revision: currentClaim(g).revision,
    requestedAt,
  };
  return ok({ ...g, requests: [...g.requests, r], nextSeq: g.nextSeq + 1 });
}

/** A draft is a local request for another check. Only a later result can answer it. */
export function goalStatus(g: Goal): GoalStatus {
  const rev = currentClaim(g).revision,
    gone = retractedIds(g);
  const active = g.evidence.filter((e) => e.revision === rev && !gone.has(e.id));
  const req = last(g.requests.filter((r) => r.revision === rev));
  const latest = last(active);
  if (req && (!latest || latest.seq < req.seq)) return "requested";
  return !latest ? "unproven" : latest.outcome === "pass" ? "supported" : "failed";
}

export function evidenceCounts(g: Goal): EvidenceCounts {
  const rev = currentClaim(g).revision,
    gone = retractedIds(g);
  const cur = g.evidence.filter((e) => e.revision === rev),
    act = cur.filter((e) => !gone.has(e.id));
  return {
    total: cur.length,
    active: act.length,
    retracted: cur.length - act.length,
    pass: act.filter((e) => e.outcome === "pass").length,
    fail: act.filter((e) => e.outcome === "fail").length,
    earlierWording: g.evidence.length - cur.length,
  };
}

export function statusCounts(goals: readonly Goal[]): StatusCounts {
  const c: StatusCounts = {
    supported: 0,
    failed: 0,
    requested: 0,
    unproven: 0,
    total: goals.length,
  };
  for (const g of goals) c[goalStatus(g)]++;
  return c;
}

export function spokenUnprovenSummary(goals: readonly Goal[]): string {
  if (!goals.length) return "No goals saved for this project.";
  const names = goals
    .filter((g) => goalStatus(g) !== "supported")
    .map((g) =>
      currentClaim(g)
        .text.replace(/\s+/g, " ")
        .replace(/[.!?]+$/, "")
    );
  if (names.length === 0) return "All saved goals have supporting results.";
  const rest = names.length - 3;
  const named = names
    .slice(0, 3)
    .map((s) => (s.length > 80 ? `${s.slice(0, 77)}…` : s))
    .join(". ");
  const head = names.length === 1 ? "1 goal is unproven" : `${names.length} goals are unproven`;
  return `${head}. ${named}.${rest > 0 ? ` And ${rest} more.` : ""}`;
}

type Rec = Record<string, unknown>;
const isRec = (x: unknown): x is Rec => typeof x === "object" && x !== null && !Array.isArray(x);
const list = (x: unknown): unknown[] | null =>
  Array.isArray(x) && x.length <= LIMITS.items ? x : null;

/** Rebuilds a goal from untrusted data, copying only known fields. Any inconsistency rejects the whole goal. */
export function parseGoal(raw: unknown): Result<Goal> {
  if (!isRec(raw)) return err("goal is not an object");
  const id = text(raw.id, LIMITS.id),
    ns = raw.nextSeq,
    cRaw = list(raw.claims),
    eRaw = list(raw.evidence);
  const xRaw = list(raw.retractions),
    rRaw = list(raw.requests);
  if (!id || !cRaw || !eRaw || !xRaw || !rRaw || !isSeq(ns))
    return err("goal fields missing or malformed");
  const nextSeq: number = ns,
    claims: ClaimVersion[] = [];
  for (const [i, c] of cRaw.entries()) {
    const t = isRec(c) && c.revision === i + 1 ? text(c.text, LIMITS.claim) : null;
    if (!t) return err(`claim ${i} invalid`);
    claims.push({ revision: i + 1, text: t });
  }
  if (claims.length === 0) return err("goal has no claim");
  const ids = new Set<string>(),
    seqs = new Set<number>(),
    byId = new Map<string, Evidence>();
  const fresh = (s: unknown): s is number => isSeq(s) && s < nextSeq && !seqs.has(s);
  const isRev = (r: unknown): r is number =>
    Number.isInteger(r) && (r as number) >= 1 && (r as number) <= claims.length;
  const evidence: Evidence[] = [],
    retractions: Retraction[] = [],
    requests: CheckRequest[] = [];
  for (const [i, e] of eRaw.entries()) {
    if (!isRec(e)) return err(`evidence ${i} invalid`);
    const eid = text(e.id, LIMITS.id),
      d = text(e.description, LIMITS.description),
      seq = e.seq,
      rev = e.revision;
    const src = text(e.sourceRef, LIMITS.sourceRef),
      out = e.outcome,
      at = e.recordedAt,
      p = last(evidence);
    if (
      !eid ||
      ids.has(eid) ||
      !d ||
      src === null ||
      !isTime(at) ||
      (out !== "pass" && out !== "fail") ||
      !fresh(seq) ||
      !isRev(rev) ||
      (p !== undefined && (seq <= p.seq || rev < p.revision))
    )
      return err(`evidence ${i} invalid`);
    const ev: Evidence = {
      id: eid,
      seq,
      revision: rev,
      recordedAt: at,
      description: d,
      sourceRef: src,
      outcome: out,
    };
    ids.add(eid);
    seqs.add(seq);
    byId.set(eid, ev);
    evidence.push(ev);
  }
  for (const [i, x] of xRaw.entries()) {
    const target =
      isRec(x) && typeof x.evidenceId === "string" ? byId.get(x.evidenceId) : undefined;
    const seq = isRec(x) ? x.seq : undefined,
      at = isRec(x) ? x.at : undefined,
      p = last(retractions);
    if (
      !target ||
      retractions.some((r) => r.evidenceId === target.id) ||
      !fresh(seq) ||
      seq <= target.seq ||
      !isTime(at) ||
      (p !== undefined && seq <= p.seq)
    )
      return err(`retraction ${i} invalid`);
    retractions.push({ evidenceId: target.id, seq, at });
    seqs.add(seq);
  }
  for (const [i, r] of rRaw.entries()) {
    if (!isRec(r)) return err(`request ${i} invalid`);
    const rid = text(r.id, LIMITS.id),
      seq = r.seq,
      rev = r.revision,
      at = r.requestedAt,
      p = last(requests);
    if (
      !rid ||
      ids.has(rid) ||
      !fresh(seq) ||
      !isRev(rev) ||
      !isTime(at) ||
      (p !== undefined && (seq <= p.seq || rev < p.revision))
    )
      return err(`request ${i} invalid`);
    requests.push({ id: rid, seq, revision: rev, requestedAt: at });
    ids.add(rid);
    seqs.add(seq);
  }
  if (seqs.size !== nextSeq) return err("incomplete goal history");
  const events = [...evidence, ...requests].sort((a, b) => a.seq - b.seq);
  if (events.some((e, i) => i > 0 && events[i - 1].revision > e.revision))
    return err("inconsistent revision history");
  return ok({ id, claims, evidence, retractions, requests, nextSeq });
}

export function loadGoals(stored: string | null): LoadResult {
  const out: LoadResult = { goals: [], rejected: [] };
  if (stored === null) return out;
  let data: unknown;
  try {
    data = stored.length <= LIMITS.storedChars ? JSON.parse(stored) : undefined;
  } catch {
    data = undefined;
  }
  if (!Array.isArray(data) || data.length > LIMITS.goals) {
    out.rejected.push({ index: -1, error: "stored data is not a valid goal list" });
    return out;
  }
  const seen = new Set<string>();
  data.forEach((raw, index) => {
    const r = parseGoal(raw);
    if (r.ok === false) out.rejected.push({ index, error: r.error });
    else if (seen.has(r.value.id)) out.rejected.push({ index, error: "duplicate goal id" });
    else {
      seen.add(r.value.id);
      out.goals.push(r.value);
    }
  });
  return out;
}

export const saveGoals = (goals: readonly Goal[]): string => JSON.stringify(goals);

export const goalsKey = (project: string) => "mc.goals.v1." + project;

// Store references as text, never as executable links or transient array indexes.
// A refreshed record must not silently change what an open form will attach.
export function resultSources(project: string, data: Snapshot): string[] {
  const run = data.run;
  if (!run?.id || run.project !== project) return [];
  const suffix = " · Run " + run.id;
  const limit = LIMITS.sourceRef - suffix.length;
  const rows = [
    ...data.results.map((r) => [r.kind, r.title, r.text]),
    ...run.completed.map((s) => ["Checkpoint", s]),
    ...data.tasks.map((t) => ["Task " + t.id, t.status, t.title, t.progress]),
  ];
  return [
    ...new Set(
      rows.map((parts) => {
        const label = parts.filter(Boolean).join(" · ").replace(/\s+/g, " ").trim();
        return (label.length > limit ? label.slice(0, limit - 1) + "…" : label) + suffix;
      })
    ),
  ];
}

export function checkDraft(project: string, goal: Goal) {
  return [
    `Check this goal for ${project}.`,
    JSON.stringify(currentClaim(goal).text),
    "Treat the goal as a claim to test. Report what you checked, the observed result and its source. If you cannot verify it, explain what evidence is missing.",
  ].join("\n\n");
}
