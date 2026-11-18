import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync, openSync, closeSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const equal = (a, b) => typeof a === 'string' && /^[a-f0-9]{64}$/.test(a) &&
  timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));

export class DeviceStore {
  constructor(directory, { now = Date.now } = {}) {
    this.directory = directory;
    this.now = now;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
  }

  read(name, fallback) {
    const file = join(this.directory, name);
    if (!existsSync(file)) return fallback;
    // A corrupt credential store must never reset itself or silently accept devices.
    const bytes = readFileSync(file);
    if (bytes.length > 64 * 1024) throw new Error('Credential store exceeds its limit');
    return JSON.parse(bytes.toString('utf8'));
  }

  write(name, value) {
    const file = join(this.directory, name);
    const temporary = `${file}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(value), { mode: 0o600, flush: true });
    renameSync(temporary, file);
  }

  mutate(operation) {
    const lockFile = join(this.directory, 'credentials.lock');
    let lock;
    try { lock = openSync(lockFile, 'wx', 0o600); }
    catch (error) {
      if (error.code === 'EEXIST') throw new Error('Credential store is busy or has an interrupted mutation; retry after the other command finishes');
      throw error;
    }
    try {
      writeFileSync(lock, JSON.stringify({ pid: process.pid, createdAt: Date.now() }));
      return operation();
    } finally {
      closeSync(lock);
      unlinkSync(lockFile);
    }
  }

  devices() {
    const devices = this.read('devices.json', []);
    if (!Array.isArray(devices) || devices.length > 32 || devices.some((item) =>
      !item || typeof item.id !== 'string' || !/^[a-f0-9]{64}$/.test(item.hash))) {
      throw new Error('Credential store is invalid');
    }
    return devices;
  }

  issuePairing({ ttlMs = 10 * 60 * 1000 } = {}) {
    return this.mutate(() => {
      const code = randomBytes(9).toString('base64url');
      const expiresAt = this.now() + ttlMs;
      this.write('pairing.json', { hash: hash(code), expiresAt, attempts: 0 });
      return { code, expiresAt };
    });
  }

  pair(code, name) {
    return this.mutate(() => {
      const record = this.read('pairing.json', null);
      if (!record || !Number.isFinite(record.expiresAt) || record.expiresAt <= this.now() ||
        !Number.isInteger(record.attempts) || record.attempts >= 5 ||
        typeof code !== 'string' || code.length > 128) return null;
      if (!equal(record.hash, hash(code))) {
        this.write('pairing.json', { ...record, attempts: record.attempts + 1 });
        return null;
      }
      const devices = this.devices();
      if (devices.length >= 32) throw new Error('Revoke an old device before pairing another');
      // Consume first: a crash cannot leave an already-issued code usable a second time.
      this.write('pairing.json', null);
      const token = randomBytes(32).toString('base64url');
      const deviceId = randomUUID();
      devices.push({ id: deviceId, name, hash: hash(token), createdAt: this.now() });
      this.write('devices.json', devices);
      return { token, deviceId };
    });
  }

  authenticate(token) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const digest = hash(token);
    return this.devices().find((device) => equal(device.hash, digest)) || null;
  }

  revoke(id) {
    return this.mutate(() => {
      const devices = this.devices();
      const remaining = devices.filter((device) => device.id !== id);
      this.write('devices.json', remaining);
      return remaining.length !== devices.length;
    });
  }

  list() { return this.devices().map(({ hash: _hash, ...device }) => device); }
}

export function wavDuration(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 44 || bytes.toString('ascii', 0, 4) !== 'RIFF' ||
    bytes.toString('ascii', 8, 12) !== 'WAVE' || bytes.readUInt32LE(4) + 8 !== bytes.length) {
    throw new Error('Incomplete or unsupported WAV');
  }
  let byteRate = 0;
  let blockAlign = 0;
  let dataLength = 0;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const type = bytes.toString('ascii', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + size > bytes.length) throw new Error('Incomplete WAV chunk');
    if (type === 'fmt ') {
      if (size < 16 || byteRate) throw new Error('Invalid WAV format');
      const format = bytes.readUInt16LE(start);
      const channels = bytes.readUInt16LE(start + 2);
      const rate = bytes.readUInt32LE(start + 4);
      byteRate = bytes.readUInt32LE(start + 8);
      blockAlign = bytes.readUInt16LE(start + 12);
      const bits = bytes.readUInt16LE(start + 14);
      if (![1, 3].includes(format) || ![1, 2].includes(channels) || rate < 8000 || rate > 96000 ||
        ![8, 16, 24, 32].includes(bits) || (format === 3 && bits !== 32) ||
        blockAlign !== channels * bits / 8 || byteRate !== rate * blockAlign) {
        throw new Error('Unsupported WAV format');
      }
    }
    if (type === 'data') dataLength += size;
    offset = start + size + (size % 2);
  }
  if (offset !== bytes.length || !byteRate || !dataLength || dataLength % blockAlign) {
    throw new Error('Invalid WAV data');
  }
  const duration = dataLength / byteRate;
  if (duration > 5 * 60) throw new Error('Audio exceeds five minutes');
  return duration;
}

const boundedText = (value, limit) => typeof value === 'string'
  ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, limit) : '';

function caption(value) {
  const cleaned = boundedText(value, 24000);
  let text = cleaned;
  // Bound encoded JSON, including escaped characters, so 20 replies fit the phone's state limit.
  if (Buffer.byteLength(JSON.stringify(text)) > 16000) {
    let low = 0;
    let high = text.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (Buffer.byteLength(JSON.stringify(text.slice(0, middle))) <= 16000) low = middle;
      else high = middle - 1;
    }
    text = text.slice(0, low).replace(/[\uD800-\uDBFF]$/, '');
  }
  return { text, textTruncated: typeof value === 'string' && text.length < value.length };
}

export class ReplyStore {
  constructor({ now = Date.now, maxReplies = 20, maxBytes = 50 * 1024 * 1024,
    maxClipBytes = 16 * 1024 * 1024, ttlMs = 15 * 60 * 1000 } = {}) {
    Object.assign(this, { now, maxReplies, maxBytes, maxClipBytes, ttlMs });
    this.records = new Map();
    this.seen = new Map();
    this.unavailable = [];
    this.bytes = 0;
    this.nextOrder = 0;
  }

  prune() {
    for (const [id, record] of this.records) {
      if (record.createdAt + this.ttlMs <= this.now()) this.remove(id);
    }
    while (this.records.size > this.maxReplies || this.bytes > this.maxBytes) {
      this.remove([...this.records.values()].reduce((oldest, record) => record.order < oldest.order ? record : oldest).id);
    }
    for (const [key, when] of this.seen) if (when + this.ttlMs <= this.now()) this.seen.delete(key);
    while (this.seen.size > 500) this.seen.delete(this.seen.keys().next().value);
    this.unavailable = this.unavailable.filter((record) => record.createdAt + this.ttlMs > this.now()).slice(-20);
  }

  remove(id) {
    const record = this.records.get(id);
    if (record) this.bytes -= record.audio.length;
    this.records.delete(id);
  }

  mark(key) {
    this.prune();
    if (this.seen.has(key)) return false;
    this.seen.set(key, this.now());
    return true;
  }

  missed(reason = 'audio_unavailable') {
    this.unavailable.push({ id: randomUUID(), reason, createdAt: this.now() });
    this.prune();
  }

  observe() { return { createdAt: this.now(), order: this.nextOrder++ }; }

  add(packet, audio, observed = this.observe()) {
    const bytes = Buffer.from(audio);
    if (bytes.length > this.maxClipBytes || bytes.length > this.maxBytes) throw new Error('Audio exceeds limit');
    const duration = wavDuration(bytes);
    const id = randomUUID();
    const record = { id, ...caption(packet.text),
      speaker: boundedText(packet.speakerName || packet.speakerKind, 80) || 'OpenWhispr',
      speakerRole: packet.speakerRole === 'helper' ? 'helper' : 'main',
      speakerId: boundedText(packet.speakerId, 128), speakerKind: boundedText(packet.speakerKind, 32),
      createdAt: observed.createdAt, order: observed.order, duration, audioBytes: bytes.length, audio: bytes };
    this.records.set(id, record);
    this.bytes += bytes.length;
    this.prune();
    return id;
  }

  list() {
    this.prune();
    return [...this.records.values()].sort((a, b) => a.order - b.order)
      .map(({ audio: _audio, order: _order, ...record }) => record);
  }

  get(id) { this.prune(); return this.records.get(id); }
}
