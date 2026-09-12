const test = require("node:test");
const assert = require("node:assert/strict");

test("editor attribute merging cannot inherit attributes from a JSON prototype key", async () => {
  const { mergeAttributes } = await import("@tiptap/core");
  const attributes = mergeAttributes(
    { class: "note-mention" },
    JSON.parse('{"__proto__":{"data-injected":"unexpected","onerror":"unexpected"}}')
  );
  assert.equal(Object.getPrototypeOf(attributes), Object.prototype);
  assert.equal(attributes.class, "note-mention");
  assert.equal(attributes.onerror, undefined);
  assert.equal(attributes["data-injected"], undefined);
});

test("XML dependency rejects injected entity names and preserves valid references", () => {
  const { DOMImplementation, XMLSerializer } = require("@xmldom/xmldom");
  const document = new DOMImplementation().createDocument(null, "root", null);
  const serializer = new XMLSerializer();
  assert.throws(() => document.createEntityReference("safe; <injected/> &x"));
  assert.equal(
    serializer.serializeToString(document.createEntityReference("safe"), {
      requireWellFormed: true,
    }),
    "&safe;"
  );
});
