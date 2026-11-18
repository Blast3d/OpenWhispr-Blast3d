export interface Reply {
  id: string;
  text: string;
  speaker: string;
  createdAt: string;
  duration?: number;
}

export interface GatewayState {
  instanceId: string;
  connection: string;
  replies: Reply[];
  unavailable?: number;
}

export interface ConnectionCredentials { endpoint: string; token: string; deviceId: string }

export function normalizeEndpoint(value: string): string {
  const url = new URL(value.trim());
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) ||
      url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error('Use an HTTPS gateway address, or http://127.0.0.1:5188 for this PC.');
  }
  return url.origin;
}

export function parseState(value: unknown): GatewayState {
  if (!value || typeof value !== 'object') throw new Error('Invalid gateway response.');
  const input = value as Record<string, unknown>;
  if (typeof input.instanceId !== 'string' || !input.instanceId || input.instanceId.length > 160 ||
      typeof input.connection !== 'string' || !Array.isArray(input.replies) || input.replies.length > 40) {
    throw new Error('This gateway returned an unsupported state.');
  }
  const ids = new Set<string>();
  const replies = input.replies.map((item: unknown): Reply => {
    if (!item || typeof item !== 'object') throw new Error('Invalid reply.');
    const reply = item as Record<string, unknown>;
    if (typeof reply.id !== 'string' || !/^[a-zA-Z0-9_-]{1,160}$/.test(reply.id) || ids.has(reply.id) ||
        typeof reply.text !== 'string' || reply.text.length > 24000 || typeof reply.speaker !== 'string' ||
        reply.speaker.length > 120 ||
        !(typeof reply.createdAt === 'string' || (typeof reply.createdAt === 'number' && Number.isFinite(reply.createdAt) && reply.createdAt >= 0 && reply.createdAt < 8640000000000000))) throw new Error('Invalid reply metadata.');
    ids.add(reply.id);
    return {id: reply.id, text: reply.text, speaker: reply.speaker,
      createdAt: typeof reply.createdAt === 'number' ? new Date(reply.createdAt).toISOString() : reply.createdAt as string,
      ...(typeof reply.duration === 'number' && Number.isFinite(reply.duration) && reply.duration > 0
        ? {duration: reply.duration} : {})};
  });
  return {instanceId: input.instanceId, connection: input.connection, replies,
    ...(Array.isArray(input.unavailable) ? {unavailable: input.unavailable.length} : {})};
}

// A new connection establishes a baseline. Reconnect never replays retained speech.
export class ReplyTracker {
  private instance = '';
  private seen = new Set<string>();
  update(state: GatewayState): Reply[] {
    if (state.instanceId !== this.instance) {
      this.instance = state.instanceId;
      this.seen = new Set(state.replies.map(reply => reply.id));
      return [];
    }
    const fresh = state.replies.filter(reply => !this.seen.has(reply.id));
    for (const reply of state.replies) this.seen.add(reply.id);
    // Replies are bounded by the server; keep only the currently retained IDs.
    this.seen = new Set(state.replies.map(reply => reply.id));
    return fresh;
  }
  reset() { this.instance = ''; this.seen.clear(); }
}

export function captionAt(text: string, currentTime: number, duration: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  // Approximate phrase progression follows actual local playhead; no word timestamps are claimed.
  const progress = duration > 0 ? Math.max(0, Math.min(0.9999, currentTime / duration)) : 0;
  const start = Math.floor(Math.floor(words.length * progress) / 12) * 12;
  return words.slice(start, start + 12).join(' ');
}
