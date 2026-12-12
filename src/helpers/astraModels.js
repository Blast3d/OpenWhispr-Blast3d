// Only verified model IDs from the owning Codex turn qualify for ASTRA readback.
const models = new Set(["gpt-6-astra", "gpt-6.2-astra", "gpt-6.3-astra"]);
const isAstraModel = (model) => models.has(model);
module.exports = { isAstraModel };
