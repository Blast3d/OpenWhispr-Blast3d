const assert = require("node:assert/strict");
const { parse } = require("espree");

// Evaluate the production callback in a synthetic harness without depending on
// indentation, dependency-array formatting, or braces inside strings/comments.
function extractFunctionSource(source, name) {
  const ast = parse(source, {
    ecmaVersion: "latest",
    sourceType: "module",
    range: true,
    ecmaFeatures: { jsx: true },
  });
  const matches = [];
  const visit = (node) => {
    if (!node || typeof node.type !== "string") return;
    let candidate;
    if (
      node.type === "VariableDeclarator" &&
      node.id.type === "Identifier" &&
      node.id.name === name
    ) {
      candidate = node.init;
      if (
        candidate?.type === "CallExpression" &&
        candidate.callee.type === "Identifier" &&
        candidate.callee.name === "useCallback"
      ) {
        candidate = candidate.arguments[0];
      }
    } else if (
      (node.type === "Property" || node.type === "MethodDefinition") &&
      !node.computed &&
      (node.key.name ?? node.key.value) === name
    ) {
      candidate = node.value;
    }
    if (candidate && ["ArrowFunctionExpression", "FunctionExpression"].includes(candidate.type)) {
      matches.push({ candidate, method: node.type === "MethodDefinition" });
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(visit);
      else if (child && typeof child === "object") visit(child);
    }
  };
  visit(ast);
  assert.equal(matches.length, 1, `Expected exactly one production function named ${name}`);
  const { candidate, method } = matches[0];
  return `${method ? "function" : ""}${source.slice(...candidate.range)}`;
}

module.exports = { extractFunctionSource };
