"use strict";
// Lossless incremental PNG producer for opaque BGRA screen rasters. Node >= 22.2, core modules only.
const zlib = require("node:zlib");
const { promisify } = require("node:util");

if (typeof zlib.crc32 !== "function") throw new Error("node:zlib crc32 is required (Node >= 22.2)");

const deflate = promisify(zlib.deflate);
const MAX_DIM = 16384;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const IEND = pngChunk("IEND", Buffer.alloc(0));

function isRaster(r) {
  return (
    !!r &&
    Number.isInteger(r.width) &&
    Number.isInteger(r.height) &&
    r.width >= 1 &&
    r.height >= 1 &&
    r.width <= MAX_DIM &&
    r.height <= MAX_DIM &&
    r.bitmap instanceof Uint8Array &&
    r.bitmap.byteLength === r.width * r.height * 4
  );
}

const asBuffer = (b) =>
  Buffer.isBuffer(b) ? b : Buffer.from(b.buffer, b.byteOffset, b.byteLength);

function pngChunk(type, data) {
  const head = Buffer.allocUnsafe(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.allocUnsafe(4);
  crc.writeUInt32BE(zlib.crc32(data, zlib.crc32(head.subarray(4))), 0);
  return [head, data, crc];
}

// Preserve the previous canvas underneath unchanged pixels. Repeated zeroes
// compress much faster than sending the gradient behind each moving dot.
function pack(src, previous, width, x, y, w, h) {
  const raw = Buffer.allocUnsafe((w * (previous ? 4 : 3) + 1) * h);
  for (let r = 0, o = 0; r < h; r++) {
    raw[o++] = 0;
    for (let s = ((y + r) * width + x) * 4, end = s + w * 4; s < end; s += 4) {
      if (previous && src.readUInt32LE(s) === previous.readUInt32LE(s)) {
        raw.writeUInt32LE(0, o);
        o += 4;
        continue;
      }
      raw[o++] = src[s + 2];
      raw[o++] = src[s + 1];
      raw[o++] = src[s];
      if (previous) raw[o++] = 255;
    }
  }
  return raw;
}

async function encodeRect(src, width, x, y, w, h, previous) {
  const mask = w * h < 500000 ? previous : null;
  const raw = pack(src, mask, width, x, y, w, h);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = mask ? 6 : 2; // Truecolour RGBA or RGB
  const idat = await deflate(raw, { level: 1 }); // libuv threadpool, never the event loop
  const png = Buffer.concat([
    PNG_SIGNATURE,
    ...pngChunk("IHDR", ihdr),
    ...pngChunk("IDAT", idat),
    ...IEND,
  ]);
  return { x, y, width: w, height: h, data: png.toString("base64") };
}

// Exact changed-pixel bounds per tile using native memcmp; JS scans only inside changed tile
// segments. Returns horizontal runs of changed tiles as inclusive pixel boxes.
function findDirtyBoxes(cur, prev, width, height, tile) {
  const stride = width * 4,
    seg = tile * 4,
    gw = Math.ceil(width / tile),
    n = gw * Math.ceil(height / tile);
  const x0 = new Int32Array(n).fill(width),
    x1 = new Int32Array(n).fill(-1);
  const y0 = new Int32Array(n).fill(height),
    y1 = new Int32Array(n).fill(-1);
  for (let y = 0; y < height; y++) {
    const row = y * stride,
      end = row + stride;
    if (cur.compare(prev, row, end, row, end) === 0) continue;
    for (let k = ((y / tile) | 0) * gw, a = row; a < end; k++, a += seg) {
      const b = Math.min(a + seg, end);
      if (cur.compare(prev, a, b, a, b) === 0) continue;
      let i = a,
        j = b - 1;
      while (cur[i] === prev[i]) i++;
      while (cur[j] === prev[j]) j--;
      x0[k] = Math.min(x0[k], (i - row) >> 2);
      x1[k] = Math.max(x1[k], (j - row) >> 2);
      if (y0[k] > y) y0[k] = y;
      y1[k] = y;
    }
  }
  const boxes = [];
  for (let k = 0, run = null; k < n; k++) {
    if (k % gw === 0) run = null;
    if (x1[k] < 0) run = null;
    else if (run) {
      run.x1 = x1[k];
      run.y0 = Math.min(run.y0, y0[k]);
      run.y1 = Math.max(run.y1, y1[k]);
    } else boxes.push((run = { x0: x0[k], y0: y0[k], x1: x1[k], y1: y1[k] }));
  }
  return boxes;
}

const area = (b) => (b.x1 - b.x0 + 1) * (b.y1 - b.y0 + 1);
const union = (a, b) => ({
  x0: Math.min(a.x0, b.x0),
  y0: Math.min(a.y0, b.y0),
  x1: Math.max(a.x1, b.x1),
  y1: Math.max(a.y1, b.y1),
});

// Greedy merge by least added area: always down to maxRects, then further while the extra pixels
// cost less than per-PNG overhead. Noise (too many candidates) or overlap collapses to one box.
function mergeBoxes(boxes) {
  const maxRects = 8,
    maxCandidates = 48,
    mergeSlack = 4096;
  if (boxes.length > maxCandidates) return [boxes.reduce(union)];
  while (boxes.length > 1) {
    let best = Infinity,
      bi = 0,
      bj = 0;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const waste = area(union(boxes[i], boxes[j])) - area(boxes[i]) - area(boxes[j]);
        if (waste < best) {
          best = waste;
          bi = i;
          bj = j;
        }
      }
    }
    if (best > mergeSlack && boxes.length <= maxRects) break;
    boxes[bi] = union(boxes[bi], boxes[bj]);
    boxes.splice(bj, 1);
  }
  const all = boxes.reduce(union);
  return boxes.reduce((sum, b) => sum + area(b), 0) >= area(all) ? [all] : boxes;
}

async function encodeFrame(current, previous) {
  if (!isRaster(current)) throw new TypeError("Expected an exact BGRA raster");
  const { width, height } = current;
  const cur = asBuffer(current.bitmap);
  if (!isRaster(previous) || previous.width !== width || previous.height !== height) {
    return [await encodeRect(cur, width, 0, 0, width, height)];
  }
  const prev = asBuffer(previous.bitmap);
  if (cur.equals(prev)) return [];
  const boxes = mergeBoxes(findDirtyBoxes(cur, prev, width, height, 64));
  return Promise.all(
    boxes.map((b) => encodeRect(cur, width, b.x0, b.y0, b.x1 - b.x0 + 1, b.y1 - b.y0 + 1, prev))
  );
}

module.exports = { encodeFrame };
