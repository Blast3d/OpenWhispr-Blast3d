import { normalizeEndpoint, parseState } from './protocol';
import type { ConnectionCredentials, GatewayState } from './protocol';

export class GatewayError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

async function request(endpoint: string, path: string, options: RequestInit, limit = 512 * 1024): Promise<Response> {
  const timeout = AbortSignal.timeout(12000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const response = await fetch(`${normalizeEndpoint(endpoint)}${path}`, {
    ...options, signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new GatewayError(response.status === 401 ? 'Pairing expired or was revoked. Pair this phone again.' :
      response.status === 410 || response.status === 404 ? 'This reply has expired. Choose a newer reply.' :
      response.status === 429 ? 'Too many attempts. Wait before trying again.' :
      `Gateway request failed (${response.status}).`, response.status);
  }
  const declared = Number(response.headers.get('content-length'));
  if (declared > limit) { await response.body?.cancel(); throw new Error('Gateway response exceeds the size limit.'); }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Gateway returned an empty response.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) { await reader.cancel(); throw new Error('Gateway response exceeds the size limit.'); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return new Response(bytes, {headers: response.headers});
}

export async function pair(endpoint: string, code: string): Promise<ConnectionCredentials> {
  endpoint = normalizeEndpoint(endpoint);
  const response = await request(endpoint, '/pair', {method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({code: code.trim(), name: 'iPhone companion'})});
  const data = await response.json();
  if (typeof data.token !== 'string' || data.token.length < 24 || data.token.length > 512 ||
      typeof data.deviceId !== 'string' || data.deviceId.length > 160) throw new Error('Invalid pairing response.');
  return {endpoint, token: data.token, deviceId: data.deviceId};
}

export async function fetchAudio(credentials: ConnectionCredentials, id: string, signal?: AbortSignal): Promise<Blob> {
  if (!/^[a-zA-Z0-9_-]{1,160}$/.test(id)) throw new Error('Invalid reply ID.');
  const response = await request(credentials.endpoint, `/audio/${encodeURIComponent(id)}`, {
    headers: {Authorization: `Bearer ${credentials.token}`}, signal,
  }, 16 * 1024 * 1024);
  if (!response.headers.get('content-type')?.toLowerCase().startsWith('audio/wav')) throw new Error('Unsupported reply audio.');
  return response.blob();
}

export async function revoke(credentials: ConnectionCredentials): Promise<void> {
  await request(credentials.endpoint, '/disconnect', {method: 'POST', headers: {Authorization: `Bearer ${credentials.token}`}});
}

export class GatewayClient {
  private controller: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  start(credentials: ConnectionCredentials, onState: (state: GatewayState) => void,
    onConnection: (state: 'connected'|'reconnecting'|'expired', message?: string) => void) {
    this.stop();
    const controller = this.controller = new AbortController();
    let failures = 0;
    const poll = async () => {
      try {
        const response = await request(credentials.endpoint, '/state', {
          headers: {Authorization: `Bearer ${credentials.token}`}, signal: controller.signal,
        });
        const state = parseState(await response.json());
        if (controller.signal.aborted) return;
        failures = 0;
        onConnection('connected');
        onState(state);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof GatewayError && error.status === 401) {
          this.stop(); onConnection('expired', error.message); return;
        }
        failures++;
        onConnection('reconnecting', error instanceof Error ? error.message : 'Gateway unavailable.');
      }
      if (!controller.signal.aborted) this.timer = setTimeout(poll, failures ? Math.min(10000, 1000 * 2 ** Math.min(failures, 4)) : 1200);
    };
    void poll();
  }
  stop() {
    this.controller?.abort(); this.controller = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
