const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const SpotifySpectrum = require("../../src/helpers/spotifySpectrum");

function fixture() {
  const children = [];
  const source = new SpotifySpectrum({}, console, () => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      kill() { this.killed = true; },
    });
    children.push(child);
    return child;
  });
  return { source, children };
}

test("multiple views share the meter, coalesce split frames and ignore old child events", () => {
  const {source, children} = fixture();
  source.watch("window", true);
  source.watch("dock", true);
  assert.equal(children.length, 1);
  const child = children[0];
  child.stdout.emit("data", Buffer.alloc(8, 10));
  assert.equal(source.packet.sequence, 0);
  child.stdout.emit("data", Buffer.alloc(24, 20));
  assert.deepEqual(source.packet.bands, [...Array(8).fill(10), ...Array(24).fill(20)]);
  child.stdout.emit("data", Buffer.concat([Buffer.alloc(32, 22), Buffer.alloc(32, 99)]));
  assert.deepEqual(source.packet, {sequence:2, bands:Array(32).fill(99)});
  source.watch("window", false);
  assert.ok(!child.killed);
  source.setEnabled(false);
  assert.ok(child.killed);
  assert.equal(source.packet.bands, null);
  source.setEnabled(true);
  assert.equal(children.length, 2);
  child.stdout.emit("data", Buffer.alloc(32, 41));
  child.emit("close");
  assert.equal(source.packet.bands, null);
  assert.equal(source.child, children[1]);
  source.watch("dock",false);
  assert.ok(children[1].killed);
});

test("music control changes reach idle views and preserve a single active capture", () => {
  const {source, children} = fixture();
  const events = [];
  source.on("changed", packet => events.push(packet));
  const settings = {spotify:true, spotifyStyle:"orbit", spotifyTarget:"both"};
  source.configure({...settings, palette:"nyx"});
  assert.deepEqual(source.packet.music, settings);
  assert.equal(source.packet.bands, null);
  source.watch("window", true);
  source.watch("editor", true);
  children[0].stdout.emit("data", Buffer.alloc(32, 127));
  const before = source.packet;
  source.configure({...settings, spotifyTarget:"vscode"});
  assert.equal(source.packet.sequence, before.sequence + 1);
  assert.equal(source.packet.music.spotifyTarget, "vscode");
  assert.deepEqual(source.packet.bands, before.bands);
  assert.equal(children.length, 1);
  source.configure({...settings, spotify:false});
  assert.ok(children[0].killed);
  assert.equal(events.at(-1).music.spotify, false);
  assert.equal(events.at(-1).bands, null);
  const count = events.length;
  source.configure({...settings, spotify:false, flow:80});
  assert.equal(events.length, count);
  source.configure({...settings, spotify:false, spotifyTarget:"desktop"});
  assert.equal(events.at(-1).music.spotifyTarget, "desktop");
  assert.equal(children.length, 1);
});

test("silence or a stalled pipe expires the last active spectrum", async () => {
  const {source, children} = fixture();
  source.watch("window", true);
  const child=children[0];
  child.stdout.emit("data", Buffer.alloc(32));
  assert.equal(source.packet.sequence, 0);
  child.stdout.emit("data", Buffer.alloc(32, 127));
  child.stdout.emit("data", Buffer.alloc(32));
  assert.ok(source.packet.bands);
  await new Promise(resolve=>setTimeout(resolve,600));
  assert.deepEqual(source.packet,{sequence:2,bands:null});
  child.emit("error", new Error("helper closed"));
  assert.ok(source.retry);
  source.watch("window",false);
  assert.equal(source.retry,null);
});
