const test = require("node:test");
const assert = require("node:assert/strict");
const { cloudProviders } = require("../../src/models/modelRegistryData.json");
const { isAstraModel } = require("../../src/helpers/astraModels.js");

test("current OpenAI choices preserve the existing default and keep readback identity exact", () => {
  const { models } = cloudProviders.find((p) => p.id === "openai");
  assert.equal(models[0].id, "gpt-6-astra");
  for (const id of ["gpt-6.3-astra", "gpt-6.2-sol"]) {
    const matches = models.filter((model) => model.id === id);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].tokenParam, "max_completion_tokens");
    assert.equal(matches[0].supportsTemperature, false);
    assert.equal(matches[0].supportsVision, true);
    assert.equal(isAstraModel(id), id === "gpt-6.3-astra");
  }
  assert.equal(isAstraModel("gpt-6.3-astra-copy"), false);
});
