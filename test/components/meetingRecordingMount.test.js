const test = require("node:test");
const assert = require("node:assert/strict");
const { createRendererServer, installBrowserGlobals, installHookDom } = require("../lib/rendererTestHarness");

test("meeting save failures show an actionable standard toast and only acknowledge a successful retry", async (t) => {
  installBrowserGlobals(t);
  installHookDom(t);
  const toasts = [];
  let saved = false;
  let retries = 0;
  const fixture = {
    state: {
      isRecording: false,
      isTranscribing: false,
      error: "A later connection error",
      errorNonce: 1,
      pendingTranscriptSaveCount: 1,
      transcriptRecoveryEntries: [
        {
          noteId: 1,
          draftId: "fixture",
          snapshotId: "one",
          sequence: 1,
          transcript: "fixture text",
          status: "pending",
          recovery: "memory-only",
          retryable: true,
        },
      ],
      transcriptRecoveryIssues: [],
      transcriptRecoveryWarnings: [],
      transcriptRecoveryInitialization: "ready",
    },
    toast: (item) => {
      toasts.push(item);
      return String(toasts.length);
    },
    retry: async () => {
      retries++;
      return saved;
    },
  };
  globalThis.__meetingMountFixture = fixture;
  t.after(() => {
    delete globalThis.__meetingMountFixture;
  });
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-meeting-mount-test-",
    noExternal: ["react", "react-i18next"],
    mockModules: {
      react:
        "export const useEffect = (fn) => { fn(); }; export const useRef = (value) => ({ current: value }); export const useState = (value) => [value, () => {}]; export const useCallback = (fn) => fn;",
      "react/jsx-dev-runtime": "export const jsxDEV = (type, props) => ({ type, props });",
      "react/jsx-runtime":
        "export const jsx = (type, props) => ({ type, props }); export const jsxs = jsx;",
      "react-i18next":
        "export const useTranslation = () => ({ t: (key, options) => options?.defaultValue ?? key });",
      "/ui/useToast":
        "export const useToast = () => ({ toast: globalThis.__meetingMountFixture.toast, dismiss() {} });",
      "/stores/meetingRecordingStore": `
        export const useMeetingRecordingStore = (select) => select(globalThis.__meetingMountFixture.state);
        useMeetingRecordingStore.getState = () => globalThis.__meetingMountFixture.state;
        export const retryPendingMeetingTranscriptSaves = () => globalThis.__meetingMountFixture.retry();
        export const initializeMeetingTranscriptRecovery = async () => true;
        export const primeMeetingWorklet = () => {};
        export const getActiveRecordingSessionId = () => null;
        export const getMicAnalyser = () => null;
        export const stopRecording = async () => {};
        export const saveCurrentMeetingTranscript = async () => {};
      `,
      "/utils/logger": "export default { error() {} };",
      "/ui/button": 'export const Button = "button";',
      "/ui/dialog":
        'export const Dialog = "dialog"; export const DialogContent = "section"; export const DialogDescription = "p"; export const DialogTitle = "h2";',
    },
  });
  const { default: MeetingRecordingMount } = await vite.ssrLoadModule(
    "/components/MeetingRecordingMount.tsx"
  );
  const child = MeetingRecordingMount();
  child.type(child.props);
  assert.equal(toasts.length, 2, "a later connection error must not hide the pending save action");
  const warning = toasts.find((item) => item.action);
  assert.equal(warning.presentation, "standard");
  assert.equal(
    warning.duration,
    0,
    "failed saves remain visible until retried or explicitly dismissed"
  );
  assert.match(warning.description, /Keep OpenWhispr open/);
  const retryButton = warning.action.props.children.find(
    (child) => child?.props?.children === "common.retry"
  );
  assert.equal(retryButton.type, "button", "standard toast exposes an explicit retry action");
  retryButton.props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(retries, 1);
  assert.equal(toasts.length, 2, "a failed retry must not claim success");
  saved = true;
  retryButton.props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(retries, 2);
  assert.equal(toasts.at(-1).variant, "success");
});
