const { XMLParser } = require("fast-xml-parser");

const feeds = [
  "https://blog.github.com/changelog/feed/",
  "https://devblogs.microsoft.com/commandline/feed/",
  "https://3dprintingindustry.com/feed/",
  "https://dronelife.com/feed/",
  "https://www.raspberrypi.com/news/feed/",
  "https://hackaday.com/feed/",
  "https://www.nasa.gov/feeds/iotd-feed/",
];

const maxBytes = 512 * 1024;
const maxAge = 30 * 86400000;

function plainText(value, length) {
  if (typeof value !== "string") return "";
  return value
    .slice(0, 4096)
    .replace(/<[^>]*>/g, " ")
    .replace(/&#(\d{1,6});/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, "&")
    .replace(/&\w+;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, length);
}

// The worker can select a record by number. It never supplies a URL to fetch or store.
function readFeed(xml, origin) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return [];
  const parser = new XMLParser({
    processEntities: false,
    parseTagValue: false,
    isArray: (name) => name === "item",
  });
  const items = parser.parse(xml)?.rss?.channel?.item ?? [];
  const result = [];
  for (const item of items) {
    const published = Date.parse(item.pubDate);
    const age = Date.now() - published;
    if (!(age >= 0 && age < maxAge) || !URL.canParse(item.link)) continue;
    const url = new URL(item.link);
    if (url.origin !== new URL(origin).origin || url.username || url.password) continue;
    url.hash = "";
    const title = plainText(item.title, 140);
    const summary = plainText(item.description, 240);
    if (title && summary) result.push({ url: url.href, title, summary, published });
  }
  return result;
}

async function publicSources(used, fetchFeed = fetch) {
  const groups = await Promise.allSettled(
    feeds.map(async (url) => {
      const response = await fetchFeed(url, {
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) return [];
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > maxBytes) return [];
        chunks.push(chunk);
      }
      const items = readFeed(Buffer.concat(chunks).toString("utf8"), url);
      return items.filter((item) => !used.has(item.url)).slice(0, 3);
    })
  );
  return groups.flatMap((group) => (group.status === "fulfilled" ? group.value : []));
}

module.exports = { readFeed, publicSources };
