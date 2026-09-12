const { pathToFileURL } = require("node:url");

function isTrustedAppNavigation(targetUrl, { appUrl, appFilePath } = {}) {
  try {
    const expected = appUrl ? new URL(appUrl) : appFilePath ? pathToFileURL(appFilePath) : null;
    if (!expected || !["http:", "https:", "file:"].includes(expected.protocol)) return false;
    const target = new URL(targetUrl);
    // Query/hash routes share the app document. A sibling file, another dev
    // server path, or a prefix-lookalike host must never inherit its preload.
    return (
      !target.username &&
      !target.password &&
      target.protocol === expected.protocol &&
      target.host === expected.host &&
      target.pathname === expected.pathname
    );
  } catch {
    return false;
  }
}

module.exports = { isTrustedAppNavigation };
