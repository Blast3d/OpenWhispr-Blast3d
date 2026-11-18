const { AgentActivity } = require("./agentActivity");

// Field numbers verified against the installed AG 1.10.0 Step/PlannerResponse/StepRenderInfo descriptors.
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
      const reply = text(fields(step.get(20), [1], [], budget).get(1));
      return reply ? { id: `step.${row.idx}`, kind: "commentary", text: reply } : null;
    }
    if (row.step_type !== 132 || !row.render_info) return null;
    const display = fields(row.render_info, [1, 2, 4, 5], [9, 10], budget);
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
      status: row.status === 3 ? "finished" : "in_progress",
    };
  } catch {
    return null;
  }
}

module.exports = { projectAntigravityStep, antigravityActivity: new AgentActivity("Antigravity") };
