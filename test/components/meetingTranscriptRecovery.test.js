const test = require("node:test");
const assert = require("node:assert/strict");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");

const entry = (extra = {}) => ({
  noteId: 5,
  draftId: "draft",
  snapshotId: "snapshot",
  sequence: 1,
  transcript: '[{"text":"<script>fixture</script> final words","speakerName":"Fixture Speaker"}]',
  status: "pending",
  recovery: "durable",
  retryable: true,
  restored: true,
  ...extra,
});
function descendants(node) {
  if (node == null || typeof node === "boolean") return [];
  if (Array.isArray(node)) return node.flatMap(descendants);
  if (typeof node !== "object") return [node];
  return [node, ...descendants(node.props?.children)];
}
async function fixture(t, state = {}, retry = async () => false) {
  installBrowserGlobals(t);
  const values = [];
  const refs = [];
  const f = {
    state: {
      transcriptRecoveryEntries: [entry()],
      transcriptRecoveryIssues: [],
      transcriptRecoveryWarnings: [],
      transcriptRecoveryInitialization: "ready",
      errorNonce: 0,
      ...state,
    },
    values,
    refs,
    stateIndex: 0,
    refIndex: 0,
    toasts: [],
    initializations: [],
    retries: [],
    copies: [],
    initialize: async (refresh) => {
      f.initializations.push(refresh);
      return true;
    },
    retry: async (noteId) => {
      f.retries.push(noteId);
      return retry(noteId);
    },
    toast: (item) => {
      f.toasts.push(item);
      return String(f.toasts.length);
    },
  };
  globalThis.__meetingRecoveryFixture = f;
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      clipboard: {
        writeText: async (text) => {
          f.copies.push(text);
        },
      },
    },
  });
  t.after(() => {
    delete globalThis.__meetingRecoveryFixture;
    if (previousNavigator) Object.defineProperty(globalThis, "navigator", previousNavigator);
    else delete globalThis.navigator;
  });
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-transcript-recovery-ui-test-",
    noExternal: ["react", "react-i18next"],
    mockModules: {
      react: `
        export const useEffect = (fn) => { fn(); };
        export const useCallback = (fn) => fn;
        export const useState = (initial) => {
          const f = globalThis.__meetingRecoveryFixture; const i = f.stateIndex++;
          if (!(i in f.values)) f.values[i] = initial;
          return [f.values[i], (value) => { f.values[i] = value; }];
        };
        export const useRef = (initial) => {
          const f = globalThis.__meetingRecoveryFixture; const i = f.refIndex++;
          return f.refs[i] ?? (f.refs[i] = { current: initial });
        };
      `,
      "react/jsx-dev-runtime": "export const jsxDEV = (type, props) => ({ type, props });",
      "react/jsx-runtime":
        "export const jsx = (type, props) => ({ type, props }); export const jsxs = jsx;",
      "react-i18next":
        "export const useTranslation = () => ({ t: (key, options) => options?.defaultValue ?? key });",
      "/ui/useToast":
        "export const useToast = () => ({ toast: globalThis.__meetingRecoveryFixture.toast, dismiss() {} });",
      "/ui/button": 'export const Button = "button";',
      "/ui/dialog":
        'export const Dialog = "dialog"; export const DialogContent = "section"; export const DialogDescription = "p"; export const DialogTitle = "h2";',
      "/stores/meetingRecordingStore": `
        export const useMeetingRecordingStore = (select) => select(globalThis.__meetingRecoveryFixture.state);
        export const initializeMeetingTranscriptRecovery = (refresh) => globalThis.__meetingRecoveryFixture.initialize(refresh);
        export const retryPendingMeetingTranscriptSaves = (noteId) => globalThis.__meetingRecoveryFixture.retry(noteId);
      `,
    },
  });
  const { default: Component } = await vite.ssrLoadModule(
    "/components/MeetingTranscriptRecovery.tsx"
  );
  f.render = () => {
    f.stateIndex = 0;
    f.refIndex = 0;
    return Component();
  };
  return f;
}

test("recovered notice is silent and review/copy remains an explicit read-only action", async (t) => {
  const f = await fixture(t);
  const closed = f.render();
  assert.deepEqual(f.initializations, [undefined]);
  assert.deepEqual(f.retries, []);
  assert.deepEqual(f.copies, []);
  assert.equal(closed.props.open, false);
  assert.equal(
    descendants(closed).some((node) => node?.type === "textarea"),
    false
  );
  const notice = f.toasts[0];
  assert.equal(notice.presentation, "standard");
  assert.equal(notice.duration, 0);
  assert.match(notice.description, /recovered on this computer/);
  assert.doesNotMatch(notice.description, /only kept in this window/);
  const review = descendants(notice.action).find(
    (node) => node?.props?.children === "Review recovery"
  );
  review.props.onClick();
  const open = f.render();
  assert.equal(open.props.open, true);
  const nodes = descendants(open);
  const text = nodes.find((node) => node?.type === "textarea");
  assert.equal(text.props.readOnly, true);
  assert.equal(text.props.value, "Fixture Speaker: <script>fixture</script> final words");
  assert.equal(text.props.dangerouslySetInnerHTML, undefined);
  const copy = nodes.find((node) => node?.props?.children === "Copy transcript text");
  copy.props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(f.copies, [text.props.value]);
  assert.deepEqual(f.retries, [], "review and copy do not save, retry, or generate notes");
});

test("conflict keeps readable text and no blind retry button; storage issues remain visible", async (t) => {
  const f = await fixture(t, {
    transcriptRecoveryEntries: [entry({ status: "conflict", retryable: false })],
    transcriptRecoveryIssues: [{ code: "corrupt", message: "Another recovery copy needs review." }],
  });
  f.values[0] = true;
  const nodes = descendants(f.render());
  assert.match(f.toasts[0].description, /has not replaced the note/);
  assert.equal(
    nodes.some((node) => node?.props?.children === "common.retry"),
    false
  );
  assert.equal(
    nodes.some((node) => node?.type === "textarea"),
    true
  );
  assert.ok(nodes.includes("Another recovery copy needs review."));
  const check = nodes.find((node) => node?.props?.children === "Check storage again");
  await check.props.onClick();
  assert.deepEqual(f.initializations, [undefined, true]);
  assert.deepEqual(f.retries, []);
});

test("saved cleanup warning does not claim that the note is unsaved", async (t) => {
  const f = await fixture(t, {
    transcriptRecoveryEntries: [],
    transcriptRecoveryWarnings: [
      { code: "saved-needs-attention", noteId: 5, message: "Cleanup needs attention." },
    ],
  });
  f.values[0] = true;
  const nodes = descendants(f.render());
  assert.match(f.toasts[0].description, /transcript is saved/);
  assert.doesNotMatch(f.toasts[0].description, /unsaved|Keep OpenWhispr open/);
  assert.equal(
    nodes.some((node) => node?.type === "textarea"),
    false
  );
  assert.ok(nodes.includes("Cleanup needs attention."));
});

test("two quick Retry clicks cannot dispatch overlapping recovery writes", async (t) => {
  let complete;
  const pending = new Promise((resolve) => {
    complete = resolve;
  });
  const f = await fixture(t, {}, () => pending);
  f.render();
  const retry = descendants(f.toasts[0].action).find(
    (node) => node?.props?.children === "common.retry"
  );
  retry.props.onClick();
  retry.props.onClick();
  assert.equal(f.retries.length, 1);
  complete(true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.toasts.at(-1).variant, "success");
  assert.equal(f.toasts.at(-1).presentation, "standard");
});
