const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const attachSpotifyDucking = require("../../src/helpers/spotifyDucking");

function fixture() {
  const app = new EventEmitter();
  const helpers = [];
  const subscribe = (listener) => {
    app.on("speech", listener);
    return () => app.off("speech", listener);
  };
  attachSpotifyDucking(app, subscribe, console, () => {
    const child = new EventEmitter();
    child.stdin = Object.assign(new EventEmitter(), {
      commands: [],
      write(command) { this.commands.push(command); },
      end() { this.ended = true; },
      destroy() { this.destroyed = true; },
    });
    helpers.push(child);
    return child;
  });
  return { app, helpers, send: (type, id) => app.emit("speech", { type, id }) };
}

test("Spotify follows actual playback, keeping the volume down across overlapping speakers", () => {
  const { helpers, send } = fixture();
  send("ready", 1);
  send("ended", 1);
  assert.equal(helpers.length, 0);
  send("playing", 2);
  send("playing", 2);
  send("playing", 3);
  send("ended", 2);
  send("ended", 2);
  assert.deepEqual(helpers[0].stdin.commands, ["1"]);
  send("ended", 3);
  assert.deepEqual(helpers[0].stdin.commands, ["1", "0"]);
  assert.equal(helpers.length, 1);
});

test("interrupts release Spotify, stale closes cannot release a new readback, quit closes the pipe", () => {
  const { app, helpers, send } = fixture();
  send("playing", 1);
  send("reset");
  send("playing", 2);
  send("ended", 1);
  assert.deepEqual(helpers[0].stdin.commands, ["1", "0", "1"]);
  app.emit("before-quit");
  assert.equal(helpers[0].stdin.ended, true);
  assert.equal(app.listenerCount("speech"), 0);
});

test("a broken audio helper never interrupts speech and a later clip can reconnect", () => {
  const { helpers, send } = fixture();
  send("playing", 1);
  helpers[0].stdin.emit("error", new Error("EPIPE"));
  assert.equal(helpers[0].stdin.destroyed, true);
  send("ended", 1);
  send("playing", 2);
  helpers[0].emit("close");
  send("ended", 2);
  assert.equal(helpers.length, 2);
  assert.deepEqual(helpers[1].stdin.commands, ["1", "0"]);
});
