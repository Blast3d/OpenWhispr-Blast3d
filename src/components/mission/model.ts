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
  runs: (Pick<Run, "id" | "title" | "project"> & { lead?: string })[];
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
export const views = [
  "Overview",
  "Run controls",
  "Workshop",
  "Goals",
  "Workflows",
  "Prompts",
  "Routines",
  "Briefing",
  "Memory",
  "Team",
  "Map",
] as const;
export type Section = (typeof views)[number];
export type MissionIntent = { type: string; name: string; seq: number; run: string };
export type PromptWindow = { id: string; title: string; project: string; mode: string };
export type PinAction =
  | { type: "list" }
  | { type: "bind" | "focus" | "clear"; id: string }
  | { type: "send"; id: string; text: string; pressEnterAfterTargetPaste: boolean };
export type PinReply = {
  success: boolean;
  windows?: PromptWindow[];
  pin?: PromptWindow;
  pasted?: boolean;
  submitted?: boolean;
  uncertain?: boolean;
  error?: string;
};
export type ControlSection =
  "conversation" | "review" | "workers" | "settings" | "readiness" | "team-mix" | "lead";
export const workspaceTools = {
  tasks: "Task inbox",
  brain: "Memory library",
  usage: "Provider usage",
  contributions: "Contributions",
  experiments: "Experiments",
  "system-map": "System map",
  skills: "Skill packs",
  "skills-video": "Video skills",
  "skills-modeling": "Blender and 3D skills",
  "skills-engineering": "Coding skills",
  jev: "Jev",
  "team-mix": "Team mix",
};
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
