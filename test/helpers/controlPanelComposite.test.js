"use strict";

const assert = require("node:assert/strict");

function checkPixels(nativeImage) {
  const { compositeChildImage } = require("../../src/helpers/controlPanelComposite");
  const base = Buffer.from([7, 8, 9, 255]);
  function makeImage(width, height, scaleFactor, patterned = false) {
    const bytes = Buffer.alloc(width * height * 4, base);
    if (patterned) {
      for (let i = 0; i < width * height; i++) {
        bytes[i * 4] = i + 32;
      }
    }
    return nativeImage.createFromBitmap(bytes, { width, height, scaleFactor });
  }
  function checkRegion(output, width, height, expected) {
    const bytes = output.toBitmap();
    assert.equal(bytes.length, width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        assert.deepEqual(bytes.subarray(i, i + 4), expected(x, y), `pixel ${x},${y}`);
      }
    }
  }
  const parent = makeImage(16, 12, 2);
  const child = makeImage(4, 4, 2, true);
  const childPixel = (x, y) => Buffer.from([32 + y * 4 + x, 8, 9, 255]);
  const composite = (bounds) =>
    compositeChildImage(nativeImage, parent, child, { width: 8, height: 6 }, bounds);

  for (const [x, y] of [
    [3, 1],
    [-1, -1],
    [7, 5],
  ]) {
    const output = composite({ x, y, width: 2, height: 2 });
    checkRegion(output, 16, 12, (px, py) => {
      const cx = px - 2 * x,
        cy = py - 2 * y;
      return cx >= 0 && cx < 4 && cy >= 0 && cy < 4 ? childPixel(cx, cy) : base;
    });
  }
  checkRegion(parent, 16, 12, () => base);

  // An odd-sized 2x raster reports a rounded-down DIP size. The bitmap still has 9x5 pixels.
  const odd = makeImage(9, 5, 2);
  const solid = Buffer.from([190, 80, 20, 255]);
  const small = nativeImage.createFromBitmap(solid, { width: 1, height: 1 });
  const oddOutput = compositeChildImage(
    nativeImage,
    odd,
    small,
    { width: 4, height: 2 },
    { x: 2, y: 0, width: 2, height: 2 }
  );
  checkRegion(oddOutput, 9, 5, (x) => (x >= 5 ? solid : base));

  // A multiscale image must retain the detailed representation for the JPEG encoder.
  const dual = makeImage(8, 6, 1);
  dual.addRepresentation({
    scaleFactor: 2,
    width: 16,
    height: 12,
    buffer: parent.toBitmap({ scaleFactor: 2 }),
  });
  const tiny = compositeChildImage(
    nativeImage,
    dual,
    makeImage(2, 2, 2, true),
    { width: 8, height: 6 },
    { x: 1, y: 0, width: 1, height: 1 }
  );
  checkRegion(tiny, 16, 12, (x, y) =>
    x >= 2 && x < 4 && y < 2 ? Buffer.from([32 + y * 2 + x - 2, 8, 9, 255]) : base
  );

  // Hidden-window emulation shrinks the parent to fit its native compositor. The
  // child renders at full size, so the frame takes the child's resolution and
  // copies its pixels unchanged instead of dropping rows and columns.
  const shrunk = compositeChildImage(
    nativeImage,
    makeImage(12, 12, 1),
    makeImage(8, 8, 1, true),
    { width: 16, height: 16 },
    { x: 4, y: 4, width: 8, height: 8 }
  );
  const sharp = shrunk.toBitmap();
  assert.equal(sharp.length, 16 * 16 * 4, "the frame keeps the child's resolution");
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const i = (y * 16 + x) * 4;
      const actual = sharp.subarray(i, i + 4);
      if (x >= 4 && x < 12 && y >= 4 && y < 12) {
        const expected = Buffer.from([32 + (y - 4) * 8 + x - 4, 8, 9, 255]);
        assert.deepEqual(actual, expected, `child pixel ${x},${y}`);
      } else {
        for (let c = 0; c < 4; c++) {
          assert.ok(Math.abs(actual[c] - base[c]) <= 1, `parent pixel ${x},${y}: ${[...actual]}`);
        }
      }
    }
  }

  const outside = composite({ x: 10, y: 10, width: 2, height: 2 });
  checkRegion(outside, 16, 12, () => base);
  assert.throws(() => composite({ x: 0, y: 0, width: Infinity, height: 20 }));
}

if (process.type === "browser") {
  const { app, nativeImage } = require("electron");
  app.disableHardwareAcceleration();
  app
    .whenReady()
    .then(() => {
      checkPixels(nativeImage);
      require("node:fs").writeFileSync(
        require("node:path").join(app.getPath("userData"), "pixels-verified"),
        "ok"
      );
      app.quit();
    })
    .catch((error) => {
      console.error(error);
      app.exit(1);
    });
} else {
  const test = require("node:test");
  const { execFile } = require("node:child_process");
  const fs = require("node:fs/promises");
  const os = require("node:os");
  const path = require("node:path");
  const { promisify } = require("node:util");
  const noDisplay =
    process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
  test(
    "workspace pixels map, clip and resize inside genuine Electron captures",
    {
      skip: noDisplay && "Electron needs a display server",
    },
    async () => {
      const directory = await fs.mkdtemp(path.join(os.tmpdir(), "openwhispr-workspace-pixels-"));
      try {
        const env = { ...process.env };
        delete env.ELECTRON_RUN_AS_NODE;
        await promisify(execFile)(
          require("electron"),
          [__filename, "--user-data-dir=" + directory],
          {
            env,
            windowsHide: true,
            timeout: 15000,
          }
        );
        assert.equal(await fs.readFile(path.join(directory, "pixels-verified"), "utf8"), "ok");
      } finally {
        await fs.rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
      }
    }
  );
}
