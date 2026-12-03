const { AgentActivity } = require("./agentActivity");

// Field numbers from Antigravity's Step, PlannerResponse and StepRenderInfo descriptors.
// Decode only explicitly public fields; never recursively search arbitrary binary strings.
function fields(bytes, selected, repeated = [], budget = { count: 0 }) {
  if (!Buffer.isBuffer(bytes) || bytes.length > 256 * 1024) throw new Error("Invalid record");
  let offset = 0;
  const result = new Map();
  function integer() {
    let value = 0,
      multiplier = 1;
    for (let index = 0; index < 10 && offset < bytes.length; index++) {
      const byte = bytes[offset++];
      value += (byte & 127) * multiplier;
      if (!Number.isSafeInteger(value)) throw new Error("Integer overflow");
      if (!(byte & 128)) return value;
      multiplier *= 128;
    }
    throw new Error("Invalid integer");
  }
  while (offset < bytes.length) {
    if (++budget.count > 1024) throw new Error("Too many fields");
    const tag = integer(),
      number = Math.floor(tag / 8),
      wire = tag % 8;
    if (!number || number > 536870911) throw new Error("Invalid tag");
    let value;
    if (wire === 0) value = integer();
    else if (wire === 2) {
      const length = integer();
      if (length > bytes.length - offset) throw new Error("Truncated field");
      value = bytes.subarray(offset, offset + length);
      offset += length;
    } else if (wire === 1 || wire === 5) {
      if (selected.includes(number) || repeated.includes(number))
        throw new Error("Unexpected field type");
      const length = wire === 1 ? 8 : 4;
      if (length > bytes.length - offset) throw new Error("Truncated field");
      offset += length;
      continue;
    } else throw new Error("Unsupported wire type");
    if (repeated.includes(number)) {
      if (!result.has(number)) result.set(number, []);
      result.get(number).push(value);
    } else if (selected.includes(number)) {
      if (result.has(number)) throw new Error("Ambiguous repeated field");
      result.set(number, value);
    }
  }
  return result;
}

function text(value) {
  if (value === undefined) return "";
  if (!Buffer.isBuffer(value)) throw new Error("Unexpected text type");
  return new TextDecoder("utf-8", { fatal: true }).decode(value);
}

function projectAntigravityStep(row) {
  try {
    if (!row || !Number.isSafeInteger(row.idx) || row.idx < 0) return null;
    const budget = { count: 0 };
    if (row.step_type === 15) {
      const step = fields(row.step_payload, [1, 20], [], budget);
      if (step.get(1) !== 15) return null;
      const planner = fields(step.get(20), [1], [7], budget);
      const reply = text(planner.get(1));
      if (!reply) return null;
      return {
        id: `step.${row.idx}`,
        kind: row.status === 3 && !planner.has(7) ? "final" : "commentary",
        text: reply,
      };
    }
    if (row.step_type !== 132 || [4, 5].includes(row.status)) return null;
    let renderInfo = row.render_info;
    if (renderInfo == null && row.render_info_missing) {
      // VS Code 1.13 embeds the public rendering in Step.generic.result.step_render_info.
      // Only a SQL NULL may use this route. A withheld or malformed display stays withheld.
      const step = fields(row.step_payload, [1, 140], [], budget);
      if (step.get(1) !== 132) return null;
      const generic = fields(step.get(140), [2], [], budget);
      renderInfo = fields(generic.get(2), [3], [], budget).get(3);
    }
    if (!renderInfo || renderInfo.length > 65536) return null;
    const display = fields(renderInfo, [1, 2, 4, 5], [9, 10], budget);
    if (display.get(4)) return null;
    const parts = (display.get(9) || []).map((part) => text(fields(part, [1], [], budget).get(1)));
    const title = [text(display.get(5)), text(display.get(1)) || parts.join(" ")]
      .filter(Boolean)
      .join(" · ");
    if (!title) return null;
    const blocks = (display.get(10) || []).map((block) => {
      const value = fields(block, [1, 3], [], budget);
      if (value.has(3)) {
        const terminal = fields(value.get(3), [1, 4], [], budget);
        return [text(terminal.get(1)), text(terminal.get(4))].filter(Boolean).join("\n");
      }
      return text(value.get(1));
    });
    return {
      id: `step.${row.idx}`,
      kind: "tool",
      toolName: title,
      text: [text(display.get(2)), ...blocks].filter(Boolean).join("\n") || title,
      status: toolStatus(row.status),
    };
  } catch {
    return null;
  }
}

function toolStatus(status) {
  if (status === 3) return "finished";
  if ([6, 7, 12].includes(status)) return "failed";
  if ([1, 9, 11].includes(status)) return "pending";
  return "in_progress";
}

// Use the producer's timestamp when restoring tool activity after an OpenWhispr restart.
function toolTimestamp(row) {
  try {
    const budget = { count: 0 };
    const step = fields(row.step_payload, [5], [], budget);
    const meta = fields(step.get(5), [1, 8, 32], [], budget);
    const time = fields(meta.get(8) || meta.get(32) || meta.get(1), [1, 2], [], budget);
    const ms = time.get(1) * 1000 + Math.floor((time.get(2) || 0) / 1000000);
    return Number.isSafeInteger(ms) ? ms : 0;
  } catch {
    return 0;
  }
}

module.exports = {
  projectAntigravityStep,
  toolTimestamp,
  antigravityActivity: new AgentActivity("Antigravity"),
};
