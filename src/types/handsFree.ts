export interface ReadbackItem {
  id: string;
  attempt: number;
  kind: string;
  text: string;
  sourceEventId?: string;
  responseType?: "question" | "final" | "failure";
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
  version: number;
  targetKey?: string;
  archive?: {
    pending: number;
    error: string;
    activeLimit: number;
    warning?: string;
    hasMore?: boolean;
  };
  target: { kind: string; spoken: string; mode: string; exes: string; contactAlias: string };
  pipeline: {
    stage: string;
    timings: { transcription?: number; cleanup?: number; send?: number };
    lastTimings?: { transcription?: number; cleanup?: number; send?: number };
  };
  selectedConversation: string;
  conversations: { id: string; kind: string; sessionId: string; project: string }[];
  items: ReadbackItem[];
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
  type: "select" | "skip" | "stop" | "replay" | "load-saved";
  id?: string;
}
