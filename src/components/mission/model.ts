export type Run = {
  id: string;
  title: string;
  project: string;
  lead: string;
  status: string;
  objective: string;
  updated: string;
  completed: string[];
  next: string[];
};
export type Task = {
  id: string;
  title: string;
  worker: string;
  model: string;
  status: string;
  updated: string;
  elapsed: number | null;
  progress: string;
  dependencies: string[];
};
export type Memory = {
  id: string;
  title: string;
  kind: string;
  project: string;
  created: string;
  updated: string;
  content: string;
  tags: string[];
  related: string[];
  source: string;
  sourceChanged: boolean | null;
  sourceReason?: string;
};
export type Report = {
  id: string;
  title: string;
  worker: string;
  model: string;
  category: string;
  status: string;
  created: string;
  elapsed: number | null;
  cost: number | null;
  recall: number | null;
  revisions?: number | null;
  corrections: number | null;
  accepted: boolean | null;
};
export interface Snapshot {
  run?: Run;
  runs: Pick<Run, "id" | "title" | "project">[];
  tasks: Task[];
  usage: { name: string; remaining: number | null; asOf: string }[];
  brain: { total: number | null; helped: number | null };
  mix: {
    targets: Record<string, number>;
    weights: Record<string, number>;
    tolerance: number;
    unverified?: number;
  };
  results: { kind: string; title: string; text: string }[];
  warnings: string[];
  memories: Memory[];
  history: Report[];
  questions?: number | null;
  patterns?: {
    topic: string;
    projects: string[];
    count: number;
    suggestion: string;
    examples: string[];
  }[];
}
export const empty: Snapshot = {
  runs: [],
  tasks: [],
  usage: [],
  brain: { total: null, helped: null },
  mix: { targets: {}, weights: {}, tolerance: 0 },
  results: [],
  warnings: [],
  history: [],
  memories: [],
};
export type Section = "Overview" | "Workshop" | "Routines" | "Briefing" | "Memory" | "Team" | "Map";
export const views: Section[] = [
  "Overview",
  "Workshop",
  "Routines",
  "Briefing",
  "Memory",
  "Team",
  "Map",
];
export type Shortcut = { name: string; steps: string[] };
export function persist(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
export function readLocal<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
}
export function date(value: string) {
  return Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : "Time unknown";
}
