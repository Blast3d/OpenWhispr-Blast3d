import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { request } from 'node:http';

export const CHANNELS = ['playback', 'activity', 'claude-activity', 'antigravity-activity', 'grok-activity'];
// /v1/changes always returns all changed channels. Each of four activity feeds may
// carry 120k long-message characters plus short-entry fallbacks and session metadata;
// JSON escaping can cost six bytes per character. This is an upstream-only limit.
export const MAX_DESKTOP_JSON_BYTES = 8 * 1024 * 1024;

export class DesktopFeed extends EventEmitter {
  constructor({ linkFile, maxAudioBytes = 16 * 1024 * 1024 }) {
    super();
    Object.assign(this, { linkFile, maxAudioBytes });
    this.state = 'disconnected';
    this.link = null;
    this.controller = null;
    this.running = null;
  }

  setState(state) {
    if (this.state !== state) { this.state = state; this.emit('state', state); }
  }

  start() {
    if (this.running) return;
    this.controller = new AbortController();
    this.running = this.loop().finally(() => { this.running = null; this.link = null; this.setState('disconnected'); });
  }

  async stop() { this.controller?.abort(); await this.running; }

  async loop() {
    while (!this.controller.signal.aborted) {
      try {
        this.setState('connecting');
        const bytes = await readFile(this.linkFile);
        if (bytes.length > 16384) throw new Error('Invalid link');
        const link = JSON.parse(bytes.toString('utf8'));
        if (!Number.isInteger(link.port) || link.port < 1 || link.port > 65535 ||
          typeof link.token !== 'string' || !link.token || link.token.length > 1024 || /[\r\n]/.test(link.token)) {
          throw new Error('Invalid link');
        }
        await this.fetch(link, '/v1/health');
        this.link = { port: link.port, token: link.token };
        this.setState('connected');
        let instance = null;
        let cursors = {};
        while (!this.controller.signal.aborted) {
          const query = new URLSearchParams({ wait: '25000' });
          if (instance) query.set('instance', instance);
          for (const channel of CHANNELS) if (cursors[channel] !== undefined) query.set(channel, String(cursors[channel]));
          const body = await this.fetch(this.link, `/v1/changes?${query}`, { timeoutMs: 35000 });
          if (typeof body?.instance !== 'string' || body.instance.length > 128) throw new Error('Invalid instance');
          if (instance !== body.instance) cursors = {};
          instance = body.instance;
          for (const channel of CHANNELS) {
            const snapshot = body.channels?.[channel];
            if (!snapshot) continue;
            if (!Number.isSafeInteger(snapshot.sequence)) throw new Error('Invalid sequence');
            cursors[channel] = snapshot.sequence;
            this.emit('snapshot', { instance, channel, snapshot });
          }
        }
      } catch {
        this.link = null;
        this.setState('disconnected');
      }
      if (!this.controller.signal.aborted) await new Promise((resolve) => {
        const done = () => { clearTimeout(timer); this.controller.signal.removeEventListener('abort', done); resolve(); };
        const timer = setTimeout(done, 2000);
        this.controller.signal.addEventListener('abort', done, { once: true });
      });
    }
  }

  async fetchAudio(id) {
    if (!this.link || typeof id !== 'string' || id.length > 256) throw new Error('Desktop unavailable');
    return this.fetch(this.link, `/v1/audio?id=${encodeURIComponent(id)}`, { binary: true });
  }

  fetch(link, path, { binary = false, timeoutMs = 10000 } = {}) {
    return new Promise((resolve, reject) => {
      const limit = binary ? this.maxAudioBytes : MAX_DESKTOP_JSON_BYTES;
      let settled = false;
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error); else resolve(value);
      };
      const req = request({ hostname: '127.0.0.1', port: link.port, path, agent: false,
        headers: { Authorization: `Bearer ${link.token}` }, signal: this.controller?.signal }, (res) => {
        if (res.statusCode !== 200 || Number(res.headers['content-length']) > limit) {
          finish(new Error('Desktop response unavailable'));
          res.destroy();
          return;
        }
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > limit) { finish(new Error('Desktop response too large')); res.destroy(); return; }
          chunks.push(chunk);
        });
        res.on('aborted', () => finish(new Error('Incomplete desktop response')));
        res.on('error', (error) => finish(error));
        res.on('end', () => {
          try { const bytes = Buffer.concat(chunks); finish(null, binary ? bytes : JSON.parse(bytes.toString('utf8'))); }
          catch (error) { finish(error); }
        });
      });
      const timer = setTimeout(() => { finish(new Error('Desktop request timed out')); req.destroy(); }, timeoutMs);
      req.on('error', (error) => finish(error));
      req.end();
    });
  }
}
