"use strict";

// The page ignores any packet whose `sequence` is not greater than the last one it saw, and the app
// restarts its sequences from 0 on every launch. FeedState therefore hands the page its own
// sequence numbers, which only ever go up, even across app restarts and resets.
class FeedState {
  constructor() {
    this.counters = new Map();
    this.last = new Map();
    this.audio = null;
    this.audioGeneration = 0;
  }

  // Within one app run (instance) a snapshot that is not newer than the last one seen is not news:
  // a delayed call response must never roll the page back to older state. A new instance (app
  // restart) always counts, whatever its own sequence.
  observe(channel, snapshot, instance) {
    const previous = this.last.get(channel);
    if (
      previous &&
      previous.instance === instance &&
      !(snapshot.sequence > previous.sourceSequence)
    ) {
      return { packet: previous.packet, isNew: false };
    }
    if (channel === "playback" && (!previous || previous.instance !== instance)) {
      this.clearAudio();
      this.audioGeneration++;
    }
    const sequence = (this.counters.get(channel) || 0) + 1;
    this.counters.set(channel, sequence);
    const packet = { ...snapshot, sequence };
    this.last.set(channel, { instance, sourceSequence: snapshot.sequence, packet });
    return { packet, isNew: true };
  }

  latest(channel) {
    return this.last.get(channel)?.packet ?? null;
  }

  setAudio(playbackId, bytes, generation = this.audioGeneration) {
    const packet = this.latest("playback");
    if (
      generation !== this.audioGeneration ||
      !packet ||
      packet.state !== "playing" ||
      String(packet.id) !== String(playbackId)
    ) {
      return false;
    }
    this.audio = { id: String(playbackId), bytes };
    return true;
  }

  audioFor(playbackId) {
    return this.audio && this.audio.id === String(playbackId) ? this.audio.bytes : null;
  }

  // The bridge clears completed clips; a new app instance also clears its old audio.
  clearAudio() {
    this.audio = null;
  }

  reset() {
    this.audioGeneration++;
    this.last.clear();
    this.audio = null;
  }
}

module.exports = { FeedState };
