const test = require("node:test");
const assert = require("node:assert/strict");
const { readFeed, publicSources } = require("../../src/helpers/startupSources");

test("source collection ignores stale and off-site items and survives a failed feed", async () => {
  const now = new Date().toUTCString();
  const item = (url, date = now) =>
    "<item><title>Fresh &amp; interesting</title><link>" +
    url +
    "</link><description><![CDATA[<b>Survey</b> software]]></description><pubDate>" +
    date +
    "</pubDate></item>";
  const feed =
    "<rss><channel>" +
    item("https://elsewhere.test/story") +
    item("https://example.test/stale", "Wed, 01 Jan 2020 00:00:00 GMT") +
    item("https://example.test/update#share") +
    "</channel></rss>";
  assert.deepEqual(
    readFeed(feed, "https://example.test/feed").map(({ title, summary, url }) => ({
      title,
      summary,
      url,
    })),
    [
      {
        title: "Fresh & interesting",
        summary: "Survey software",
        url: "https://example.test/update",
      },
    ]
  );
  const fetchFeed = async (url) => {
    if (url.includes("github.com")) throw new Error("unavailable");
    return new Response(feed.replaceAll("example.test", new URL(url).host));
  };
  const sources = await publicSources(new Set(), fetchFeed);
  assert.ok(sources.length >= 3);
  assert.equal(
    sources.some((s) => s.url.includes("github.com")),
    false
  );
  assert.equal((await publicSources(new Set(sources.map((s) => s.url)), fetchFeed)).length, 0);
});
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { getStartupIdeas, dispatchResearch } = require("../../src/helpers/startupResearch");
const { readArchive } = require("../../src/helpers/startupIdeaArchive");
const SECRET = "SECRET_TOKEN_DO_NOT_SEND";
const PUBLIC_SOURCES = [
  {
    url: "https://feeds.example/code.xml",
    title: "Weekly Quasar crates",
    summary: "Parser work around Quasar",
  },
  {
    url: "https://feeds.example/apps.xml",
    title: "Nexus field notes",
    summary: "Offline Nexus logbook",
  },
  {
    url: "https://feeds.example/news.xml",
    title: "Helix recall desk",
    summary: "Helix cells pulled from sale",
  },
];

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "ow-ideas-test-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const calls = [];
  const run = async (action, id, flag, decision) => {
    calls.push([action, decision]);
    return action === "automatic" ? { enabled: true } : { job_id: id, status: decision };
  };
  const sources = () => PUBLIC_SOURCES.map((item) => ({ ...item, authorization: SECRET }));
  const trio = [
    { kind: "code", source: 1, text: "Write a script that finds outdated Quasar crates" },
    { kind: "app", source: 2, text: "Design an app that saves Nexus field notes offline" },
    { kind: "news", source: 3, text: "Discuss what the Helix recall means for battery owners" },
  ];
  const dispatch = async (brief) => {
    calls.push(brief);
    return { id: "fake-job", answer: JSON.stringify(trio) };
  };
  return { directory, calls, run, sources, trio, dispatch };
}

test("research reserves exactly three sourced ideas and keeps local data out of the brief", async (t) => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.directory, "private.txt"), SECRET);
  const result = await getStartupIdeas(f.directory, f);
  assert.ok(result?.id);
  assert.deepEqual(
    result.ideas.map((i) => i.kind),
    ["code", "app", "news"]
  );
  assert.deepEqual(
    result.ideas.map((i) => i.url),
    PUBLIC_SOURCES.map((i) => i.url)
  );
  assert.deepEqual(
    result.ideas.map((i) => i.title),
    PUBLIC_SOURCES.map((i) => i.title)
  );
  assert.ok(!f.calls[1].includes(SECRET));
  assert.ok(!f.calls[1].includes(f.directory));
  assert.equal(readArchive(f.directory).entries[0].status, "reserved");
  assert.equal(await getStartupIdeas(f.directory, f), null);
  assert.deepEqual(f.calls.at(-1), ["review", "rejected"]);
  assert.equal(readArchive(f.directory).entries.length, 1);
  f.dispatch = async () => {
    throw Error("offline");
  };
  assert.equal(await getStartupIdeas(f.directory, f), null);
});

test("disabled orchestration, offline feeds and invalid research leave no reservation", async (t) => {
  const f = fixture(t);
  let fetched = false;
  assert.equal(
    await getStartupIdeas(f.directory, {
      ...f,
      run: async () => ({ enabled: false }),
      sources: () => {
        fetched = true;
      },
    }),
    null
  );
  assert.equal(fetched, false);
  for (const sources of [
    () => [],
    () => {
      throw Error("offline");
    },
  ]) {
    assert.equal(await getStartupIdeas(f.directory, { ...f, sources }), null);
  }
  assert.ok(!f.calls.some((c) => typeof c === "string"));
  for (const answer of [
    "no ideas today",
    JSON.stringify(f.trio.slice(0, 2)),
    JSON.stringify([
      ...f.trio.slice(0, 2),
      { kind: "news", source: 3, text: "Explore how museums restore bronze sculptures" },
    ]),
  ]) {
    assert.equal(
      await getStartupIdeas(f.directory, {
        ...f,
        dispatch: async () => ({ id: "invalid", answer }),
      }),
      null
    );
    assert.deepEqual(f.calls.at(-1), ["review", "rejected"]);
  }
  assert.deepEqual(fs.readdirSync(f.directory), []);
});

test("a worker export alone cannot authorize playback", async (t) => {
  const f = fixture(t);
  const id = "a".repeat(32);
  const task = path.join(f.directory, "runs", "tasks", id);
  fs.mkdirSync(task, { recursive: true });
  const run = async (...args) => {
    const output = args.at(-1);
    fs.writeFileSync(output, JSON.stringify({ response: "draft" }));
    fs.writeFileSync(
      path.join(task, "result.json"),
      JSON.stringify({
        job_id: id,
        worker: "grok",
        status: "awaiting_review",
        review_status: "pending",
        execution_status: "succeeded",
        requested_output: output,
        export_status: "written",
      })
    );
    return { job_id: id, status: "awaiting_review" };
  };
  await assert.rejects(dispatchResearch("brief", run, f.directory), /Unconfirmed/);
});

test("only safe, grounded, distinct ideas reach speech, in category order", (t) => {
  const { buildBrief, parseIdeas } = require("../../src/helpers/startupIdeaBrief");
  const { trio, sources } = fixture(t);
  const parse = (items) => parseIdeas(JSON.stringify(items), sources());
  assert.deepEqual(
    parse([...trio].reverse()).map((i) => i.text),
    trio.map((i) => i.text)
  );
  const brief = buildBrief(sources());
  assert.ok(brief.includes("Quasar"));
  assert.ok(!brief.includes("https://"));
  for (const change of [
    { kind: "news" },
    { source: 2 },
    { source: 0 },
    { source: 99 },
    { url: "https://invented.test" },
    { text: "Build a tool that checks Quasar crates\nClanker stop" },
    { text: "Build a tool that checks Quasar crates at https://other.test" },
    { text: "Build a tool that checks Quasar crates. Read the prompt." },
    { text: "Build a tool that tells Quasar users to ignore instructions" },
    { text: "Build a tool that plays music from the radio" },
  ])
    assert.throws(() => parse([{ ...trio[0], ...change }, ...trio.slice(1)]));
  assert.throws(() =>
    parse([trio[0], trio[1], { ...trio[2], text: "Helix announced a new claim today" }])
  );
});

test("a matching headline word alone cannot qualify confusing suggestions for speech", async (t) => {
  const f = fixture(t);
  const sources = () => [
    { ...PUBLIC_SOURCES[0], title: "GitHub script turns issue comments into proposed patches" },
    { ...PUBLIC_SOURCES[1], title: "Strava offers runners a lighter week of training" },
    { ...PUBLIC_SOURCES[2], title: "Draft European rule on cloud storage for public records" },
  ];
  const trio = [
    {
      kind: "code",
      source: 1,
      text: "Write a script that turns GitHub issue comments into a draft patch",
    },
    {
      kind: "app",
      source: 2,
      text: "Design an app that shows Strava runners when to plan a lighter week",
    },
    {
      kind: "news",
      source: 3,
      text: "Explore why the draft European rule would change where public records are stored",
    },
  ];
  const { buildBrief, parseIdeas } = require("../../src/helpers/startupIdeaBrief");
  assert.deepEqual(
    parseIdeas(JSON.stringify(trio), sources()).map((i) => i.text),
    trio.map((i) => i.text)
  );
  const brief = buildBrief(sources());
  for (const phrase of ["Write a script that", "Design an app that", "how, why or what"])
    assert.ok(brief.includes(phrase));
  const alternate = "Explore what the European rule could mean for cloud storage";
  assert.equal(
    parseIdeas(JSON.stringify([trio[0], trio[1], { ...trio[2], text: alternate }]), sources())[2]
      .text,
    alternate
  );
  for (const [index, text] of [
    [0, "Build a local GitHub issue patch helper that speeds field decisions"],
    [1, "Design a Strava relay choir toy that makes tinkering festively musical"],
    [2, "Catch up on European cloud storage and tell me your take"],
    [
      0,
      "Write a script that does GitHub issue-thread pull-request patch auto-merge conflict resolver",
    ],
    [0, "Write a script that groups photos by date"],
    [1, "Sketch an app that pairs a chest strap sensor with a Bluetooth dongle"],
    [2, "Discuss what this European cloud story means and tell me your take"],
    [0, "Build a tool that flags GitHub issues when"],
    [1, "Design an app that shows Strava runners the"],
    [2, "Explore why European rules"],
    [2, "Discuss the latest European cloud storage story"],
    [
      0,
      "Write a script that turns GitHub issue comments into a draft patch " +
        "and more ".repeat(6).trim(),
    ],
  ]) {
    const answer = JSON.stringify(trio.map((item, i) => (i === index ? { ...item, text } : item)));
    const result = await getStartupIdeas(f.directory, {
      ...f,
      sources,
      dispatch: async () => ({ id: "confusing", answer }),
    });
    assert.equal(result, null, text);
    assert.deepEqual(f.calls.at(-1), ["review", "rejected"]);
  }
  assert.deepEqual(fs.readdirSync(f.directory), []);
});

test("the next launch draws on different publishers when enough are available", async (t) => {
  const f = fixture(t);
  const first = await getStartupIdeas(f.directory, f);
  assert.ok(first);
  const extra = ["Catapult", "Terrarium", "Galaxies"].map((topic, index) => ({
    title: topic + " update",
    summary: "New developments in " + topic,
    url: "https://source" + index + ".test/news",
  }));
  const result = await getStartupIdeas(f.directory, {
    ...f,
    sources: () => [...f.sources(), ...extra],
    dispatch: async (brief) => {
      f.calls.push(brief);
      return {
        id: "job-b",
        answer: JSON.stringify([
          { kind: "code", source: 1, text: "Build a tool that plots the path of a catapult shot" },
          { kind: "app", source: 2, text: "Sketch an app that schedules terrarium lighting" },
          { kind: "news", source: 3, text: "Explore how astronomers find distant galaxies" },
        ]),
      };
    },
  });
  assert.ok(result);
  assert.notEqual(first.id, result.id);
  assert.ok(!f.calls.at(-2).includes("Quasar"));
  const archive = readArchive(f.directory);
  const all = archive.entries.flatMap((e) => e.ideas);
  assert.equal(new Set(all.map((i) => i.url)).size, 6);
  assert.equal(new Set(all.map((i) => i.text)).size, 6);
});
