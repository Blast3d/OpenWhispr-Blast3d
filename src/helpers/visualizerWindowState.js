const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const MAX_STATE_BYTES = 4096;

function isValidNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function fitBounds(saved, workAreas, defaults) {
  const fallback = {
    width: defaults?.width ?? 1100,
    height: defaults?.height ?? 820,
    maximized: false,
  };

  if (!saved || typeof saved !== "object" || Array.isArray(saved)) {
    return fallback;
  }

  const { x, y, width, height, maximized } = saved;

  if (!isValidNumber(width) || !isValidNumber(height)) {
    return fallback;
  }

  const minWidth = defaults?.minWidth ?? 0;
  const minHeight = defaults?.minHeight ?? 0;
  if (
    width <= 0 ||
    height <= 0 ||
    width < minWidth ||
    height < minHeight ||
    width > 16384 ||
    height > 16384
  ) {
    return fallback;
  }

  if ((x !== undefined && !isValidNumber(x)) || (y !== undefined && !isValidNumber(y))) {
    return fallback;
  }

  const isMaximized = Boolean(maximized);
  const sizeOnly = {
    width,
    height,
    maximized: isMaximized,
  };

  if (
    !isValidNumber(x) ||
    !isValidNumber(y) ||
    !Array.isArray(workAreas) ||
    workAreas.length === 0
  ) {
    return sizeOnly;
  }

  for (const area of workAreas) {
    if (
      !area ||
      !isValidNumber(area.x) ||
      !isValidNumber(area.y) ||
      !isValidNumber(area.width) ||
      !isValidNumber(area.height)
    ) {
      continue;
    }

    const overlapX = Math.max(0, Math.min(x + width, area.x + area.width) - Math.max(x, area.x));
    const overlapY = Math.max(0, Math.min(y + height, area.y + area.height) - Math.max(y, area.y));

    if (overlapX >= 64 && overlapY >= 64) {
      return {
        x,
        y,
        width,
        height,
        maximized: isMaximized,
      };
    }
  }

  return sizeOnly;
}

function validateBounds(bounds) {
  if (!bounds || typeof bounds !== "object" || Array.isArray(bounds)) {
    return null;
  }
  const { x, y, width, height, maximized } = bounds;

  if (!isValidNumber(width) || width <= 0 || width > 16384) {
    return null;
  }
  if (!isValidNumber(height) || height <= 0 || height > 16384) {
    return null;
  }

  const hasX = x !== undefined;
  const hasY = y !== undefined;
  if (hasX !== hasY) {
    return null;
  }
  if (hasX && (!isValidNumber(x) || !isValidNumber(y))) {
    return null;
  }

  const result = hasX
    ? { x, y, width, height, maximized: Boolean(maximized) }
    : { width, height, maximized: Boolean(maximized) };

  return result;
}

class VisualizerWindowState {
  constructor(filePath) {
    this.filePath = filePath;
  }

  load() {
    let fd;
    try {
      fd = fs.openSync(this.filePath, "r");
      const buffer = Buffer.alloc(MAX_STATE_BYTES + 1);
      let length = 0;
      while (length < buffer.length) {
        const read = fs.readSync(fd, buffer, length, buffer.length - length, length);
        if (!read) break;
        length += read;
      }
      if (length > MAX_STATE_BYTES) return null;
      const parsed = JSON.parse(buffer.toString("utf8", 0, length));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
      return parsed;
    } catch {
      return null;
    } finally {
      if (fd !== undefined) {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore
        }
      }
    }
  }

  save(bounds) {
    const valid = validateBounds(bounds);
    if (!valid) return false;

    let fd;
    const temporaryPath = `${this.filePath}.${randomUUID()}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fd = fs.openSync(temporaryPath, "wx", 0o600);
      fs.writeFileSync(fd, JSON.stringify(valid) + "\n", "utf8");
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = undefined;
      fs.renameSync(temporaryPath, this.filePath);
      return true;
    } catch {
      return false;
    } finally {
      if (fd !== undefined) {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore
        }
      }
      try {
        if (fs.existsSync(temporaryPath)) {
          fs.unlinkSync(temporaryPath);
        }
      } catch {
        // ignore
      }
    }
  }
}

module.exports = {
  fitBounds,
  VisualizerWindowState,
};
