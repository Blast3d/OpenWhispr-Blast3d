"use strict";

// Composites an app-owned child WebContentsView capture into its parent
// BrowserWindow capture. Pure apart from the injected `nativeImage` module.

const BYTES_PER_PIXEL = 4;
const MAX_RASTER_EDGE = 16384;
const MAX_RASTER_PIXELS = 8192 * 8192; // 256 MiB of BGRA per image
const MAX_ABS_DIP = 1e6;
const MAX_RASTER_PER_DIP = 16;

function assertFiniteInRange(value, name, min, max) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`${name} must be a finite number in [${min}, ${max}]; got ${value}`);
  }
}

function readDipSize(size) {
  if (!size || typeof size !== "object") throw new TypeError("parentDips must be {width, height}");
  assertFiniteInRange(size.width, "parentDips.width", 1, MAX_ABS_DIP);
  assertFiniteInRange(size.height, "parentDips.height", 1, MAX_ABS_DIP);
  return { width: size.width, height: size.height };
}

function readBounds(bounds) {
  if (!bounds || typeof bounds !== "object")
    throw new TypeError("childBounds must be {x, y, width, height}");
  assertFiniteInRange(bounds.x, "childBounds.x", -MAX_ABS_DIP, MAX_ABS_DIP);
  assertFiniteInRange(bounds.y, "childBounds.y", -MAX_ABS_DIP, MAX_ABS_DIP);
  assertFiniteInRange(bounds.width, "childBounds.width", 0, MAX_ABS_DIP);
  assertFiniteInRange(bounds.height, "childBounds.height", 0, MAX_ABS_DIP);
  return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
}

function assertRasterSize(width, height, label) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new RangeError(`${label} has invalid raster size ${width}x${height}`);
  }
  if (width > MAX_RASTER_EDGE || height > MAX_RASTER_EDGE || width * height > MAX_RASTER_PIXELS) {
    throw new RangeError(`${label} raster ${width}x${height} exceeds the supported limit`);
  }
}

function readRaster(image, label) {
  if (
    !image ||
    typeof image.isEmpty !== "function" ||
    typeof image.getSize !== "function" ||
    typeof image.toBitmap !== "function"
  ) {
    throw new TypeError(`${label} is not a NativeImage`);
  }
  if (image.isEmpty()) throw new Error(`${label} is empty`);
  const scaleFactor = Math.max(...image.getScaleFactors());
  const size = image.getSize(scaleFactor);
  let width = Math.round(size.width * scaleFactor);
  let height = Math.round(size.height * scaleFactor);
  assertRasterSize(Math.max(1, width), Math.max(1, height), label);
  const bitmap = image.toBitmap({ scaleFactor });
  // Electron rounds getSize to whole DIPs. Recover the exact pixel dimensions
  // from PNG's IHDR when that rounding lost a device pixel.
  if (bitmap.length !== width * height * BYTES_PER_PIXEL) {
    const png = image.toPNG({ scaleFactor });
    width = png.readUInt32BE(16);
    height = png.readUInt32BE(20);
    assertRasterSize(width, height, label);
  }
  const expectedLength = width * height * BYTES_PER_PIXEL;
  if (!Buffer.isBuffer(bitmap) || bitmap.length !== expectedLength) {
    const actual = Buffer.isBuffer(bitmap) ? `${bitmap.length} bytes` : typeof bitmap;
    throw new Error(
      `${label} bitmap is ${actual}; expected ${expectedLength} bytes for ${width}x${height}`
    );
  }
  return { width, height, bitmap };
}

// Nearest-neighbour source index for the centre of destination cell `local`.
function sourceIndex(local, sourceLength, destLength) {
  return Math.floor(((2 * local + 1) * sourceLength) / (2 * destLength));
}

function compositeChildImage(nativeImage, parentImage, childImage, parentDips, childBounds) {
  if (!nativeImage || typeof nativeImage.createFromBitmap !== "function") {
    throw new TypeError("nativeImage must provide createFromBitmap");
  }
  const dips = readDipSize(parentDips);
  const bounds = readBounds(childBounds);
  const parent = readRaster(parentImage, "parentImage");

  const scaleX = parent.width / dips.width;
  const scaleY = parent.height / dips.height;
  for (const [axis, scale] of [
    ["x", scaleX],
    ["y", scaleY],
  ]) {
    if (scale < 1 / MAX_RASTER_PER_DIP || scale > MAX_RASTER_PER_DIP) {
      throw new RangeError(
        `parent raster/DIP ratio on ${axis} is ${scale}; parentDips does not match parentImage`
      );
    }
  }

  // Edges are rounded independently so adjacent views tile without gaps.
  const destLeft = Math.round(bounds.x * scaleX);
  const destTop = Math.round(bounds.y * scaleY);
  const destWidth = Math.round((bounds.x + bounds.width) * scaleX) - destLeft;
  const destHeight = Math.round((bounds.y + bounds.height) * scaleY) - destTop;

  // NativeImage.toBitmap() already returned a writable copy of the parent raster.
  const output = parent.bitmap;

  // Clipping bounds the work by the parent raster, whatever childBounds says.
  const clipLeft = Math.max(destLeft, 0);
  const clipTop = Math.max(destTop, 0);
  const clipRight = Math.min(destLeft + destWidth, parent.width);
  const clipBottom = Math.min(destTop + destHeight, parent.height);

  if (destWidth > 0 && destHeight > 0 && clipLeft < clipRight && clipTop < clipBottom) {
    const child = readRaster(childImage, "childImage");
    const clippedWidth = clipRight - clipLeft;
    // Mapping uses the unclipped origin, so clipping never shifts the source.
    const sourceColumns = new Int32Array(clippedWidth);
    for (let i = 0; i < clippedWidth; i++) {
      sourceColumns[i] = sourceIndex(clipLeft + i - destLeft, child.width, destWidth);
    }
    const unscaledRows = destWidth === child.width;

    for (let y = clipTop; y < clipBottom; y++) {
      const sourceRow =
        sourceIndex(y - destTop, child.height, destHeight) * child.width * BYTES_PER_PIXEL;
      const destRow = y * parent.width * BYTES_PER_PIXEL;

      if (unscaledRows) {
        const start = sourceRow + sourceColumns[0] * BYTES_PER_PIXEL;
        child.bitmap.copy(
          output,
          destRow + clipLeft * BYTES_PER_PIXEL,
          start,
          start + clippedWidth * BYTES_PER_PIXEL
        );
        continue;
      }
      for (let i = 0; i < clippedWidth; i++) {
        const s = sourceRow + sourceColumns[i] * BYTES_PER_PIXEL;
        const d = destRow + (clipLeft + i) * BYTES_PER_PIXEL;
        output[d] = child.bitmap[s];
        output[d + 1] = child.bitmap[s + 1];
        output[d + 2] = child.bitmap[s + 2];
        output[d + 3] = child.bitmap[s + 3];
      }
    }
  }

  const result = nativeImage.createFromBitmap(output, {
    width: parent.width,
    height: parent.height,
    scaleFactor: 1,
  });
  if (!result || typeof result.isEmpty !== "function" || result.isEmpty()) {
    throw new Error("createFromBitmap returned an empty image for the composited bitmap");
  }
  return result;
}

module.exports = { compositeChildImage };
