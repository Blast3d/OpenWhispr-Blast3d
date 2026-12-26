export type ReadbackVoiceProvider = "piper" | "openai";

export interface ReadbackItem {
  id: string;
  attempt: number;
  kind: string;
  text: string;
  sourceEventId?: string;
  questionPrompt?: string;
  questionCount?: number;
  responseType?: "question" | "final" | "failure" | "acknowledgment";
  recovered?: boolean;
  remoteDelivery?: boolean;
  sessionId: string;
  conversationId: string;
  speakerRole?: "helper";
  speakerName?: string;
  helperSessionId?: string;
  contactAlias?: string;
  contactUserId?: string;
  receivedAt: number;
  status: "pending" | "queued" | "reading" | "read" | "skipped" | "error" | "filtered";
}

export interface HandsFreeState {
  desktopVoice?: { enabled: boolean; message?: string; elapsedMs?: number; speechToResultMs?: number };
  version: number;
  navigation?: { id: string; attempt: number; resume: boolean };
  targetKey?: string;
  archive?: {
    pending: number;
    error: string;
    activeLimit: number;
    warning?: string;
    hasMore?: boolean;
  };
  target: {
    kind: string;
    spoken: string;
    mode: string;
    exes: string;
    contactAlias: string;
    orchestrator?: OrchestratorVoiceStatus;
  };
  pipeline: {
    stage: string;
    timings: { transcription?: number; cleanup?: number; send?: number };
    lastTimings?: { transcription?: number; cleanup?: number; send?: number };
    captureBudget?: { remainingMs: number; remainingBytes: number };
  };
  selectedConversation: string;
  conversations: { id: string; kind: string; sessionId: string; project: string }[];
  items: ReadbackItem[];
}

export interface OrchestratorVoiceStatus {
  mode: "new-request" | "answer" | "blocked";
  questionCount: number;
  question: { requestId: string; questionId: string; text: string } | null;
  admission: { requestId: string; acceptedAt: number } | null;
}

export interface ApprovedContact {
  alias: string;
  aliases?: string[];
  readbackEnabled?: boolean;
  discord?: {
    userId: string;
    displayName?: string;
    handle?: string;
    channelId?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface ContactDocument {
  filePath: string;
  revision: string | null;
  contacts: ApprovedContact[];
  backupPath?: string | null;
}

export interface HandsFreeAction {
  type: "select" | "skip" | "stop" | "replay" | "load-saved" | "navigate";
  id?: string;
  source?: { id: string; attempt: number };
}
