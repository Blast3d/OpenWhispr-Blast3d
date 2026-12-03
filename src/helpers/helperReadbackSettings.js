const { isPiperAvailable } = require("./speechFeedback");

const ENABLED_KEY = "OPENWHISPR_HELPER_READBACK_ENABLED";

function isHelperReadbackEnabled() {
  return process.env[ENABLED_KEY] === "true";
}

function getHelperReadbackSettings() {
  const available = isPiperAvailable({ speakerRole: "helper" });
  return { enabled: isHelperReadbackEnabled(), available };
}

async function setHelperReadbackEnabled(enabled, persist) {
  if (typeof enabled !== "boolean") throw new Error("Helper summaries require a boolean setting.");
  if (enabled && !getHelperReadbackSettings().available) {
    throw new Error(
      "A different Piper voice must be installed and configured for helper summaries."
    );
  }
  // Persist before changing the running state. A failed write leaves it alone.
  if (typeof persist !== "function") throw new Error("Helper summary settings could not be saved.");
  // The environment manager serializes this write with all generic saves and
  // changes the running value only after its atomic rename succeeds.
  await persist(enabled);
  return getHelperReadbackSettings();
}

module.exports = {
  ENABLED_KEY,
  isHelperReadbackEnabled,
  getHelperReadbackSettings,
  setHelperReadbackEnabled,
};
