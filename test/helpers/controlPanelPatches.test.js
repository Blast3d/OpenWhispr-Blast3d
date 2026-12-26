"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const zlib = require("node:zlib");

const { encodeFrame } = require("../../src/helpers/controlPanelPatches");
const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const span = (a, n) => Array.from({ length: n }, (_, i) => a + i);
const clone = (r) => ({ width: r.width, height: r.height, bitmap: Buffer.from(r.bitmap) });

function makeRaster(width, height, seed = 0) {
  const bitmap = Buffer.allocUnsafe(width * height * 4);
  for (let y = 0, o = 0; y < height; y++) {
    for (let x = 0; x < width; x++, o += 4) {
      bitmap[o] = (x * 7 + seed) & 255;
      bitmap[o + 1] = (y * 5 + seed) & 255;
      bitmap[o + 2] = (x ^ y) & 255;
      bitmap[o + 3] = 255;
    }
  }
  return { width, height, bitmap };
}

// Flips B, G and R so every pixel in the area really changes.
function invert(r, x0, y0, w, h) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const o = (y * r.width + x) * 4;
      r.bitmap[o] ^= 255;
      r.bitmap[o + 1] ^= 255;
      r.bitmap[o + 2] ^= 255;
    }
  }
}

function decodePng(b64) {
  const buf = Buffer.from(b64, "base64");
  assert.equal(buf.toString("base64"), b64, "canonical base64");
  assert.ok(buf.subarray(0, 8).equals(SIG), "PNG signature");
  let off = 8,
    w = 0,
    h = 0,
    ended = false,
    channels;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("latin1", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    assert.equal(
      buf.readUInt32BE(off + 8 + len),
      zlib.crc32(buf.subarray(off + 4, off + 8 + len)),
      `${type} CRC`
    );
    if (type === "IHDR") {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      channels = data[9] === 6 ? 4 : 3;
      assert.deepEqual([...data.subarray(8)], [8, channels === 4 ? 6 : 2, 0, 0, 0]);
    } else if (type === "IDAT") idat.push(data);
    off += 12 + len;
    if (type === "IEND") {
      ended = true;
      break;
    }
  }
  assert.ok(ended && off === buf.length && w > 0 && h > 0, "complete PNG");
  const raw = zlib.inflateSync(Buffer.concat(idat));
  assert.equal(raw.length, h * (w * channels + 1));
  return { w, h, raw, channels };
}

const changed = (a, b, width, x, y) => {
  const o = (y * width + x) * 4;
  return a.compare(b, o, o + 4, o, o + 4) !== 0;
};

// Encodes, then checks immutability, PNG validity, bounds, exact reconstruction and that no rect edge is unchanged.
async function encodeAndVerify(cur, prev) {
  const curCopy = Buffer.from(cur.bitmap),
    prevCopy = prev && Buffer.from(prev.bitmap);
  const rects = await encodeFrame(cur, prev);
  assert.ok(
    cur.bitmap.equals(curCopy) && (!prev || prev.bitmap.equals(prevCopy)),
    "inputs unchanged"
  );
  const incremental =
    !!prev &&
    prev.width === cur.width &&
    prev.height === cur.height &&
    prev.bitmap.length === cur.bitmap.length;
  const frame = incremental ? Buffer.from(prev.bitmap) : Buffer.alloc(cur.bitmap.length);
  const out = [];
  for (const { x, y, data } of rects) {
    const { w, h, raw, channels } = decodePng(data);
    assert.ok(
      Number.isInteger(x) &&
        Number.isInteger(y) &&
        x >= 0 &&
        y >= 0 &&
        x + w <= cur.width &&
        y + h <= cur.height
    );
    for (let r = 0; r < h; r++) {
      const ro = r * (w * channels + 1);
      assert.equal(raw[ro], 0, "filter type 0");
      for (let c = 0; c < w; c++) {
        const s = ro + 1 + c * channels,
          d = ((y + r) * cur.width + x + c) * 4;
        if (channels === 4) {
          if (!raw[s + 3]) {
            assert.equal(raw.readUInt32LE(s), 0);
            continue;
          }
          assert.equal(raw[s + 3], 255);
        }
        frame[d] = raw[s + 2];
        frame[d + 1] = raw[s + 1];
        frame[d + 2] = raw[s];
        frame[d + 3] = 255;
      }
    }
    if (incremental) {
      const hit = (xs, ys) =>
        xs.some((xx) => ys.some((yy) => changed(cur.bitmap, prev.bitmap, cur.width, xx, yy)));
      const xs = span(x, w),
        ys = span(y, h);
      assert.ok(
        hit(xs, [y]) && hit(xs, [y + h - 1]) && hit([x], ys) && hit([x + w - 1], ys),
        "tight rect edges"
      );
    }
    out.push({ x, y, w, h });
  }
  assert.ok(frame.equals(cur.bitmap), "reconstruction matches current exactly");
  return out;
}

test("keyframe without previous, odd dimensions", async () => {
  assert.deepEqual(await encodeAndVerify(makeRaster(37, 23)), [{ x: 0, y: 0, w: 37, h: 23 }]);
});

test("keyframe when previous is incompatible", async () => {
  const cur = makeRaster(64, 48);
  assert.deepEqual(await encodeAndVerify(cur, makeRaster(65, 48)), [{ x: 0, y: 0, w: 64, h: 48 }]);
  const broken = { width: 64, height: 48, bitmap: Buffer.alloc(10) };
  assert.deepEqual(await encodeAndVerify(cur, broken), [{ x: 0, y: 0, w: 64, h: 48 }]);
});

test("unchanged raster yields an empty array", async () => {
  const prev = makeRaster(3840, 2160);
  assert.deepEqual(await encodeFrame(clone(prev), prev), []);
  assert.deepEqual(await encodeFrame(prev, prev), []);
});

test("a sparse patch masks the gradient but still paints changed black pixels", async () => {
  const prev = makeRaster(64, 48),
    cur = clone(prev);
  cur.bitmap.writeUInt32LE(0xff000000, (5 * cur.width + 8) * 4);
  invert(cur, 13, 9, 1, 1);
  assert.deepEqual(await encodeAndVerify(cur, prev), [{ x: 8, y: 5, w: 6, h: 5 }]);
  const [{ data }] = await encodeFrame(cur, prev);
  const { raw, channels, w, h } = decodePng(data);
  assert.equal(channels, 4);
  for (let row = 0; row < h; row++) {
    for (let col = 0; col < w; col++) {
      const offset = row * (w * channels + 1) + 1 + col * channels;
      const painted = (row === 0 && col === 0) || (row === h - 1 && col === w - 1);
      if (painted) assert.equal(raw[offset + 3], 255);
      else assert.equal(raw.readUInt32LE(offset), 0);
    }
  }
  const [keyframe] = await encodeFrame(cur);
  assert.equal(decodePng(keyframe.data).channels, 3);
});

test("sparse chart and distant caret give two tight rectangles", async () => {
  const prev = makeRaster(3840, 2160),
    cur = clone(prev);
  invert(cur, 200, 150, 400, 300);
  invert(cur, 3700, 2000, 2, 18);
  const rects = (await encodeAndVerify(cur, prev)).sort((a, b) => a.x - b.x);
  assert.deepEqual(rects, [
    { x: 200, y: 150, w: 400, h: 300 },
    { x: 3700, y: 2000, w: 2, h: 18 },
  ]);
});

test("corner pixels on a non-tile-aligned frame stay exact", async () => {
  const prev = makeRaster(1001, 333),
    cur = clone(prev);
  for (const [x, y] of [
    [0, 0],
    [1000, 0],
    [0, 332],
    [1000, 332],
  ])
    invert(cur, x, y, 1, 1);
  const rects = (await encodeAndVerify(cur, prev)).sort((a, b) => a.x - b.x);
  assert.deepEqual(rects, [
    { x: 0, y: 0, w: 1, h: 333 },
    { x: 1000, y: 0, w: 1, h: 333 },
  ]);
});

test("noisy changes are bounded in packet count", async () => {
  const prev = makeRaster(1920, 1080),
    cur = clone(prev);
  for (let i = 0, s = 1; i < 20000; i++) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    invert(cur, s % 1920, (s >>> 11) % 1080, 1, 1);
  }
  const rects = await encodeAndVerify(cur, prev);
  assert.ok(rects.length >= 1 && rects.length <= 8);
});

test("full 4K scroll stays exact and bounded", async () => {
  const prev = makeRaster(3840, 2160),
    cur = clone(prev);
  prev.bitmap.copy(cur.bitmap, 0, 40 * 3840 * 4); // content moves up 40 rows
  const rects = await encodeAndVerify(cur, prev);
  assert.ok(rects.length <= 8 && rects.reduce((s, r) => s + r.w * r.h, 0) <= 3840 * 2160);
});

test("rasters are read before the promise is returned", async () => {
  const prev = makeRaster(64, 64),
    cur = clone(prev);
  invert(cur, 10, 10, 5, 5);
  const expected = Buffer.from(cur.bitmap);
  const pending = encodeFrame(cur, prev);
  assert.ok(pending instanceof Promise);
  cur.bitmap.fill(0); // caller reuses its buffer
  const [{ x, y, data }] = await pending;
  const { w, raw, channels } = decodePng(data);
  const frame = Buffer.from(prev.bitmap);
  for (let r = 0; r < 5; r++)
    for (let c = 0; c < w; c++) {
      const s = r * (w * channels + 1) + 1 + c * channels,
        d = ((y + r) * 64 + x + c) * 4;
      frame[d] = raw[s + 2];
      frame[d + 1] = raw[s + 1];
      frame[d + 2] = raw[s];
    }
  assert.ok(frame.equals(expected));
});

test("invalid current rasters reject", async () => {
  await assert.rejects(encodeFrame({ width: 2.5, height: 2, bitmap: Buffer.alloc(20) }), TypeError);
  await assert.rejects(
    encodeFrame({ width: 16385, height: 1, bitmap: Buffer.alloc(16385 * 4) }),
    TypeError
  );
  await assert.rejects(encodeFrame({ width: 2, height: 2, bitmap: Buffer.alloc(15) }), TypeError);
});
