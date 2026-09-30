const test = require("node:test");
const assert = require("node:assert/strict");

const { createCloudConfigRequestHandler } = require("../../src/helpers/cloudConfigRequest");

test("optional cloud config is quietly unavailable when this build has no API URL", async (t) => {
  for (const configPath of ["stt-config", "note-recording-config"]) {
    await t.test(configPath, async () => {
      const errors = [];
      const handler = createCloudConfigRequestHandler({
        getApiUrl: () => "",
        getAuthHeader: async () => assert.fail("unconfigured builds must not resolve cloud auth"),
        proxyFetch: async () => assert.fail("unconfigured builds must not make a network request"),
        withPolicyHeaders: (headers) => headers,
        logger: { error: (...args) => errors.push(args) },
        configPath,
      });

      for (let rearm = 0; rearm < 3; rearm += 1) {
        assert.deepEqual(await handler({ sender: {} }), {
          success: false,
          error: "OpenWhispr API URL not configured",
          code: "NO_API",
        });
      }
      assert.deepEqual(errors, [], "ordinary local recording must not emit cloud error stacks");
    });
  }
});

test("configured cloud request failures still return and log the actual error", async () => {
  const errors = [];
  const failure = new Error("Connection interrupted");
  const handler = createCloudConfigRequestHandler({
    getApiUrl: () => "https://api.openwhispr.test",
    getAuthHeader: async () => ({ Authorization: "Bearer test-token" }),
    proxyFetch: async () => {
      throw failure;
    },
    withPolicyHeaders: (headers) => headers,
    logger: { error: (...args) => errors.push(args) },
    configPath: "stt-config",
  });

  assert.deepEqual(await handler({ sender: {} }), { success: false, error: failure.message });
  assert.deepEqual(errors, [["stt-config fetch error:", failure]]);
});

test("the config handler preserves policy and upgrade response metadata", async () => {
  const handler = createCloudConfigRequestHandler({
    getApiUrl: () => "https://api.openwhispr.test",
    getAuthHeader: async () => ({ Authorization: "Bearer token-a" }),
    proxyFetch: async (_url, options) => {
      assert.equal(options.headers["x-openwhispr-policy-version"], "1");
      return new Response(
        JSON.stringify({
          error: "Update required",
          code: "UPGRADE_REQUIRED",
          data: { minAppVersion: "2.0.0" },
        }),
        { status: 426 }
      );
    },
    withPolicyHeaders: (headers) => ({ ...headers, "x-openwhispr-policy-version": "1" }),
    logger: { error() {} },
    configPath: "stt-config",
  });

  assert.deepEqual(await handler({ sender: {} }), {
    success: false,
    error: "Update required",
    code: "UPGRADE_REQUIRED",
    status: 426,
    minAppVersion: "2.0.0",
    details: { minAppVersion: "2.0.0" },
  });
});

test("the config handler keeps successful and legacy auth results compatible", async () => {
  const responses = [
    new Response(JSON.stringify({ dictation: { mode: "streaming" } }), { status: 200 }),
    new Response("{}", { status: 401 }),
  ];
  const handler = createCloudConfigRequestHandler({
    getApiUrl: () => "https://api.openwhispr.test",
    getAuthHeader: async () => ({ Authorization: "Bearer token-a" }),
    proxyFetch: async () => responses.shift(),
    withPolicyHeaders: (headers) => headers,
    logger: { error() {} },
    configPath: "stt-config",
  });

  assert.deepEqual(await handler({ sender: {} }), {
    success: true,
    dictation: { mode: "streaming" },
  });
  assert.deepEqual(await handler({ sender: {} }), {
    success: false,
    error: "Session expired",
    code: "AUTH_EXPIRED",
    status: 401,
  });
});

test("the note-recording-config handler applies policy headers to its route", async () => {
  let requestedUrl = null;
  const handler = createCloudConfigRequestHandler({
    getApiUrl: () => "https://api.openwhispr.test",
    getAuthHeader: async () => ({ Authorization: "Bearer token-a" }),
    proxyFetch: async (url, options) => {
      requestedUrl = url;
      assert.equal(options.headers["x-openwhispr-policy-version"], "1");
      return new Response(JSON.stringify({ providers: [] }), { status: 200 });
    },
    withPolicyHeaders: (headers) => ({ ...headers, "x-openwhispr-policy-version": "1" }),
    logger: { error() {} },
    configPath: "note-recording-config",
  });

  assert.deepEqual(await handler({ sender: {} }), { success: true, providers: [] });
  assert.equal(requestedUrl, "https://api.openwhispr.test/api/note-recording-config");
});

test("the note-recording-config handler returns a structured policy failure instead of null", async () => {
  const handler = createCloudConfigRequestHandler({
    getApiUrl: () => "https://api.openwhispr.test",
    getAuthHeader: async () => ({ Authorization: "Bearer token-a" }),
    proxyFetch: async () =>
      new Response(
        JSON.stringify({ error: "Blocked by workspace policy", code: "POLICY_RESTRICTED" }),
        { status: 403 }
      ),
    withPolicyHeaders: (headers) => headers,
    logger: { error() {} },
    configPath: "note-recording-config",
  });

  const result = await handler({ sender: {} });
  assert.equal(result.success, false);
  assert.equal(result.code, "POLICY_RESTRICTED");
  assert.equal(result.status, 403);
  assert.equal(result.error, "Blocked by workspace policy");
});
