const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const flush = () => new Promise((resolve) => setImmediate(resolve));

function createMockElement(name = "") {
  const listeners = new Map();
  const attributes = new Map();
  const children = [];
  const dataset = {};
  const style = {};

  const el = {
    id: name,
    tagName: name.toUpperCase(),
    className: "",
    dataset,
    style,
    hidden: false,
    value: "",
    scrollTop: 0,
    scrollHeight: 100,
    clientHeight: 100,
    width: 0,
    height: 0,
    parentNode: null,
    _connected: false,
    _textContent: "",
    children,

    get isConnected() {
      let curr = this;
      while (curr.parentNode) {
        curr = curr.parentNode;
      }
      return Boolean(curr._connected);
    },

    get textContent() {
      if (this.children.length > 0) {
        return this.children.map((c) => c.textContent).join("");
      }
      return this._textContent;
    },

    set textContent(val) {
      for (const child of this.children) {
        child.parentNode = null;
      }
      this.children.length = 0;
      this._textContent = String(val ?? "");
    },

    setAttribute(key, val) {
      attributes.set(key, String(val));
    },

    getAttribute(key) {
      return attributes.get(key) ?? null;
    },

    hasAttribute(key) {
      return attributes.has(key);
    },

    append(...items) {
      for (const item of items) {
        if (item == null) continue;
        if (typeof item === "string") {
          const textNode = createMockElement("#text");
          textNode.textContent = item;
          textNode.parentNode = this;
          this.children.push(textNode);
        } else {
          if (item.parentNode) {
            item.remove();
          }
          item.parentNode = this;
          this.children.push(item);
        }
      }
    },

    remove() {
      if (this.parentNode) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx !== -1) {
          this.parentNode.children.splice(idx, 1);
        }
        this.parentNode = null;
      }
    },

    replaceChildren(...items) {
      for (const child of this.children) {
        child.parentNode = null;
      }
      this.children.length = 0;
      this._textContent = "";
      this.append(...items);
    },

    addEventListener(type, cb) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(cb);
    },

    removeEventListener(type, cb) {
      const list = listeners.get(type);
      if (list) {
        const idx = list.indexOf(cb);
        if (idx !== -1) list.splice(idx, 1);
      }
    },

    querySelector(selector) {
      const match = (node) => {
        if (
          selector.startsWith(".") &&
          node.className &&
          node.className.split(/\s+/).includes(selector.slice(1))
        ) {
          return true;
        }
        return false;
      };
      const search = (node) => {
        for (const child of node.children) {
          if (match(child)) return child;
          const found = search(child);
          if (found) return found;
        }
        return null;
      };
      return search(this);
    },

    querySelectorAll(selector) {
      const results = [];
      const match = (node) => {
        if (
          selector.startsWith(".") &&
          node.className &&
          node.className.split(/\s+/).includes(selector.slice(1))
        ) {
          return true;
        }
        return false;
      };
      const search = (node) => {
        for (const child of node.children) {
          if (match(child)) results.push(child);
          search(child);
        }
      };
      search(this);
      return results;
    },

    getBoundingClientRect() {
      return {
        top: 0,
        bottom: 500,
        left: 0,
        right: 500,
        x: 0,
        y: 0,
        width: 500,
        height: 500,
      };
    },

    getContext(_type) {
      return {
        clearRect() {},
        setTransform() {},
      };
    },
  };

  return el;
}

function harness({ bridge, reduced = false, stubbedNow = 1000 } = {}) {
  const elementsMap = new Map();
  function getElement(id) {
    if (!elementsMap.has(id)) {
      const el = createMockElement(id);
      el._connected = true;
      elementsMap.set(id, el);
    }
    return elementsMap.get(id);
  }

  const elements = new Proxy(
    {},
    {
      get(_, prop) {
        if (typeof prop === "string") {
          return getElement(prop);
        }
        return undefined;
      },
    }
  );

  const windowListeners = new Map();
  const context = {
    window: {
      openWhisprVisualizer: bridge,
      addEventListener(type, cb) {
        if (!windowListeners.has(type)) windowListeners.set(type, []);
        windowListeners.get(type).push(cb);
      },
    },
    document: {
      createElement: (tag) => createMockElement(tag),
    },
    $: (id) => getElement(id),
    reduced,
    speakerVisuals: {
      syncWorkers() {},
      main: {
        uniforms: {
          uColor: {
            value: {
              getHexString: () => "ffffff",
            },
          },
        },
      },
    },
    subtitleFlight: {
      makeFlight: (char, point, start, end, speaker) => ({
        char,
        point,
        start,
        end,
        speaker,
      }),
      drawFlight: () => {},
    },
    performance: {
      now: () => stubbedNow,
    },
    addEventListener(type, cb) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(cb);
    },
    removeEventListener(type, cb) {
      const list = windowListeners.get(type);
      if (list) {
        const idx = list.indexOf(cb);
        if (idx !== -1) list.splice(idx, 1);
      }
    },
    getComputedStyle: () => ({ fontSize: "14px" }),
    innerWidth: 1024,
    innerHeight: 768,
    devicePixelRatio: 1,
    Promise,
    Date,
    Math,
    Array,
    Set,
    Map,
    String,
    Number,
    parseFloat,
    setTimeout,
    clearTimeout,
    queueMicrotask,
  };

  const modulePath = path.join(
    __dirname,
    "../../ui/readback-avatar/activity-console.js"
  );
  const code =
    fs.readFileSync(modulePath, "utf8") +
    "\nthis.panel = activityConsole;\nthis.claudePanel = claudeActivityConsole;\nthis.antigravityPanel = antigravityActivityConsole;\nthis.grokPanel = grokActivityConsole;";

  vm.runInNewContext(code, context);

  return {
    panel: context.panel,
    claudePanel: context.claudePanel,
    antigravityPanel: context.antigravityPanel,
    grokPanel: context.grokPanel,
    elements,
    getElement,
    context,
  };
}

test("hidden cards pass every worker session to the scene, independently of the pinned conversation", async () => {
  const env = harness();
  const received = [];
  env.context.speakerVisuals.syncWorkers = (...args) => received.push(args);
  const sessions = [{ id: "pinned" }, { id: "other", worker: { id: "a".repeat(32) } }];
  for (const [panel, name, provider] of [
    [env.panel, "activityPanel", "codex"],
    [env.claudePanel, "claudeActivityPanel", "claude"],
    [env.antigravityPanel, "antigravityActivityPanel", "gemini"],
    [env.grokPanel, "grokActivityPanel", "grok"],
  ]) {
    env.elements[name].hidden = true;
    const packet = { sequence: 1, selectedSessionId: "pinned", sessions, entries: [] };
    panel.receive(packet);
    panel.receive(packet);
    assert.equal(received.at(-1)[0], provider);
    assert.equal(received.at(-1)[2], sessions);
    assert.equal(received.at(-1)[3], Infinity);
    panel.receive({ ...packet, sequence: 2 });
    assert.ok(Number.isFinite(received.at(-1)[3]));
  }
  assert.equal(received.length, 8);
});

test("boot while getActivity rejects shows unavailable notice, cleared on first real snapshot", async () => {
  let onActivityCallback;
  const bridge = {
    getActivity: () => Promise.reject(new Error("bridge unavailable")),
    onActivity: (cb) => {
      onActivityCallback = cb;
      return () => {};
    },
  };

  const env = harness({ bridge });
  await flush();

  const log = env.elements.activityLog;
  assert.equal(
    log.textContent,
    "Codex activity is unavailable while OpenWhispr is not connected."
  );

  onActivityCallback({
    sequence: 1,
    selectedSessionId: "s1",
    entries: [
      {
        id: "e1",
        kind: "commentary",
        text: "System online.",
        timestamp: Date.now(),
      },
    ],
  });

  assert.doesNotMatch(log.textContent, /unavailable/);
  assert.match(log.textContent, /System online\./);
  assert.equal(log.children.length, 1);
  assert.equal(log.children[0].dataset.id, "e1");
});

for (const [prefix, provider] of [['antigravity', 'Antigravity'], ['grok', 'Grok']]) {
  test(`${provider} subscribes independently and replaces a streaming row in place`, async () => {
    let callback;
    const env=harness({bridge:{
      [`get${provider}Activity`]:async()=>({sequence:0,entries:[],selectedSessionId:null}),
      [`on${provider}Activity`]:fn=>{callback=fn;return()=>{};},
    }});
    await flush();
    const packet=(sequence,text)=>({sequence,selectedSessionId:'session-a',autoSelect:true,entries:[{id:'row-a',text,kind:'commentary',timestamp:'2026-10-28T23:00:00Z'}]});
    callback(packet(1,'Starting checks'));
    const log=env.getElement(`${prefix}ActivityLog`),row=log.querySelector('.activity-entry');
    callback(packet(2,'Checks complete'));
    assert.equal(log.querySelectorAll('.activity-entry').length,1);
    assert.equal(log.querySelector('.activity-entry'),row);
    assert.equal(row.querySelector('.activity-text').textContent,'Checks complete');
    assert.equal(env.elements.activityLog.querySelectorAll('.activity-entry').length,0);
    callback(packet(1,'Stale reply'));
    assert.equal(row.querySelector('.activity-text').textContent,'Checks complete');
  });
}

test("refresh() calls getActivity again and renders returned snapshot, resolving without throwing on rejection", async () => {
  let getActivityCalls = 0;
  let rejectNext = false;

  const bridge = {
    getActivity: () => {
      getActivityCalls++;
      if (rejectNext) {
        return Promise.reject(new Error("Bridge call failed"));
      }
      return Promise.resolve({
        sequence: getActivityCalls,
        selectedSessionId: "s1",
        entries: [
          {
            id: `entry-${getActivityCalls}`,
            kind: "tool",
            text: `Snapshot ${getActivityCalls}`,
            timestamp: Date.now(),
          },
        ],
      });
    },
    onActivity: () => () => {},
  };

  const env = harness({ bridge });
  await flush();

  const log = env.elements.activityLog;
  assert.equal(getActivityCalls, 1);
  assert.match(log.textContent, /Snapshot 1/);

  await env.panel.refresh();
  assert.equal(getActivityCalls, 2);
  assert.match(log.textContent, /Snapshot 2/);
  assert.equal(env.panel.snapshot.sequence, 2);

  rejectNext = true;
  await assert.doesNotReject(async () => {
    await env.panel.refresh();
  });
  assert.equal(getActivityCalls, 3);
});

test("live entry splits first 24 chars into animated spans (excluding whitespace) and tail span, animated on update", async () => {
  let onActivityCallback;
  const stubbedNow = 1000;
  const bridge = {
    getActivity: () => Promise.resolve({ sequence: 0, entries: [] }),
    onActivity: (cb) => {
      onActivityCallback = cb;
      return () => {};
    },
  };

  const env = harness({ bridge, reduced: false, stubbedNow });
  await flush();

  assert.equal(env.elements.activityPanel.hidden, false);

  const sampleText = "Alpha beta gamma delta epsilon extra text";
  assert.ok(sampleText.length > 24);

  onActivityCallback({
    sequence: 1,
    entries: [
      {
        id: "live-1",
        kind: "commentary",
        text: sampleText,
        timestamp: Date.now(),
      },
    ],
  });

  const row = env.elements.activityLog.children[0];
  const body = row.querySelector(".activity-text");

  assert.equal(body.children.length, 25);

  const animatedSpans = [];
  for (let i = 0; i < 24; i++) {
    const span = body.children[i];
    assert.equal(span.textContent, sampleText[i]);
    assert.equal(span.getAttribute("aria-hidden"), "true");
    if (/\s/u.test(sampleText[i])) {
      assert.notEqual(span.className, "activity-char");
    } else {
      assert.equal(span.className, "activity-char");
      assert.notEqual(span.style.visibility, "visible");
      animatedSpans.push(span);
    }
  }

  const tailSpan = body.children[24];
  assert.equal(tailSpan.textContent, sampleText.slice(24));
  assert.notEqual(tailSpan.className, "activity-char");
  assert.equal(tailSpan.getAttribute("aria-hidden"), "true");

  assert.equal(animatedSpans.length, 20);
  assert.equal(env.panel.pending, 20);

  env.panel.update(stubbedNow / 1000 + 0.45);

  for (const span of animatedSpans) {
    assert.equal(span.style.visibility, "visible");
  }
  assert.equal(env.panel.pending, 0);
});

test("entry text longer than 12,000 characters is truncated to exactly 12,000 in aria-label", async () => {
  let onActivityCallback;
  const bridge = {
    getActivity: () => Promise.resolve({ sequence: 0, entries: [] }),
    onActivity: (cb) => {
      onActivityCallback = cb;
      return () => {};
    },
  };

  const env = harness({ bridge });
  await flush();

  const longText = "Z".repeat(15000);
  onActivityCallback({
    sequence: 1,
    entries: [
      {
        id: "overflow-entry",
        kind: "tool",
        text: longText,
        timestamp: Date.now(),
      },
    ],
  });

  const row = env.elements.activityLog.children[0];
  const body = row.querySelector(".activity-text");
  const ariaLabel = body.getAttribute("aria-label");

  assert.equal(ariaLabel.length, 12000);
  assert.equal(ariaLabel, "Z".repeat(12000));
});

test("initial load via getActivity renders entry text directly as textContent with no animated spans", async () => {
  const initialText = "Initial entry loaded directly without animated spans at boot.";
  const bridge = {
    getActivity: () =>
      Promise.resolve({
        sequence: 1,
        entries: [
          {
            id: "boot-1",
            kind: "commentary",
            text: initialText,
            timestamp: Date.now(),
          },
        ],
      }),
    onActivity: () => () => {},
  };

  const env = harness({ bridge, reduced: false });
  await flush();

  const log = env.elements.activityLog;
  assert.equal(log.children.length, 1);

  const row = log.children[0];
  const body = row.querySelector(".activity-text");

  assert.equal(body.textContent, initialText);
  assert.equal(body.children.length, 0);
  assert.equal(body.querySelectorAll(".activity-char").length, 0);
  assert.equal(env.panel.pending, 0);
});

test("a boot load that fails after a live snapshot arrived leaves the rendered panel alone", async () => {
  let onActivityCallback;
  let failBoot;
  const bridge = {
    getActivity: () =>
      new Promise((_resolve, reject) => {
        failBoot = () => reject(new Error("link dropped"));
      }),
    onActivity: (cb) => {
      onActivityCallback = cb;
      return () => {};
    },
  };
  const env = harness({ bridge });
  onActivityCallback({
    sequence: 1,
    selectedSessionId: "s1",
    entries: [{ id: "e1", kind: "commentary", text: "Already here.", timestamp: Date.now() }],
  });
  failBoot();
  await flush();
  const log = env.elements.activityLog;
  assert.doesNotMatch(log.textContent, /unavailable/);
  assert.match(log.textContent, /Already here\./);
});
