const path = require("node:path");

// The compare and write share one immediate SQLite transaction. A separate
// renderer read followed by updateNote would leave a window for lost edits.
function createMeetingTranscriptCommit(database, captureBaseline) {
  return ({ noteId, baseline, transcript }) =>
    database.db
      .transaction(() => {
        const note = database.getNote(noteId);
        if (!note) return { status: "conflict", reason: "missing" };
        if (note.deleted_at) return { status: "conflict", reason: "deleted" };
        const current = captureBaseline(note);
        if (
          !baseline ||
          !current ||
          current.clientNoteId !== baseline.clientNoteId ||
          current.createdAt !== baseline.createdAt
        )
          return { status: "conflict", reason: "identity-changed" };
        if (current.revision !== baseline.revision)
          return { status: "conflict", reason: "note-changed" };
        const result = database.updateNote(noteId, { transcript });
        const saved = result?.note;
        const verified = database.getNote(noteId);
        if (
          !result?.success ||
          !saved ||
          saved.deleted_at ||
          saved.id !== noteId ||
          saved.transcript !== transcript ||
          !verified ||
          verified.deleted_at ||
          verified.transcript !== transcript ||
          verified.client_note_id !== note.client_note_id ||
          verified.created_at !== note.created_at
        )
          throw new Error("Meeting transcript write was not confirmed.");
        return { status: "saved", note: verified };
      })
      .immediate();
}

function registerMeetingTranscriptRecoveryIpc({
  ipcMain,
  windowManager,
  database,
  userDataDirectory,
  onNoteSaved,
  createService,
  createJournal,
}) {
  let service;
  // Resolve storage lazily so an unavailable recovery directory does not keep
  // unrelated app startup from succeeding. The service reports storage failures.
  const getService = () => {
    if (service) return service;
    const makeService =
      createService ||
      require("./meetingTranscriptRecoveryService").createMeetingTranscriptRecoveryService;
    const captureBaseline = (note) =>
      require("./meetingTranscriptRecoveryService").captureMeetingNoteBaseline(note);
    const directory = path.join(userDataDirectory, "meeting-transcript-recovery");
    const journal = createJournal
      ? createJournal(directory)
      : new (require("./meetingTranscriptRecoveryJournal").MeetingTranscriptRecoveryJournal)(
          directory
        );
    service = makeService({
      journal,
      readNote: (id) => database.getNote(id),
      commitIfUnchanged: createMeetingTranscriptCommit(database, captureBaseline),
      onNoteSaved,
    });
    return service;
  };
  const authorize = (event) => {
    const win = windowManager.controlPanelWindow;
    if (
      !win ||
      win.isDestroyed() ||
      event.sender !== win.webContents ||
      !event.senderFrame ||
      event.senderFrame !== win.webContents.mainFrame
    )
      throw new Error("Unauthorized meeting recovery request.");
  };
  for (const [channel, method] of [
    ["meeting-transcript-save", "save"],
    ["meeting-transcript-recovery-list", "listPending"],
    ["meeting-transcript-recovery-retry", "retry"],
  ]) {
    ipcMain.handle(channel, async (event, request) => {
      authorize(event);
      return getService()[method](request);
    });
  }
}

module.exports = { createMeetingTranscriptCommit, registerMeetingTranscriptRecoveryIpc };
