import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { parseFeedItems, selectHeadlines, type Headline } from "../src/cron/news.js";

const NOW = new Date("2026-10-11T00:00:00Z");
const headline = (title: string, url: string): Headline => ({
  title,
  url,
  published: new Date("2026-10-10T20:00:00Z"),
  source: "BBC",
});

test("selectHeadlines drops near-duplicate stories and lets the next headline fill the slot", () => {
  const picked = selectHeadlines(
    [
      headline("'Time for Ukraine to get new president,' says Trump after Zelensky condemns diesel deal", "https://a/1"),
      headline("Watch: 'Time for Ukraine to get a new president', says Trump", "https://a/2"),
      headline("Expedition hopes to find Amelia Earhart's plane on remote island", "https://a/3"),
      headline("Expedition hopes to find Amelia Earhart's plane on remote island", "https://a/4"),
    ],
    [],
    NOW,
  );
  assert.deepEqual(picked.map((item) => item.url), ["https://a/1", "https://a/3"]);
});

// Captured feed structure (BBC and The Register, Dec 2026) with invented headlines.
test("parseFeedItems reads RSS items (CDATA, entities, links) and Atom entries, skipping undated ones", () => {
  const rss = parseFeedItems(readFileSync(new URL("./fixtures/news_rss.xml", import.meta.url), "utf8"));
  assert.deepEqual(rss.map((item) => [item.title, item.url, item.published.toISOString()]), [
    ["Harbour reopens after storm", "https://news.example/articles/a1?at_medium=RSS&at_campaign=rss", "2026-12-20T05:48:41.000Z"],
    [`Vendor${String.fromCodePoint(8217)}s patch & a "fix"`, "https://tech.example/security/2", "2026-12-19T10:39:00.000Z"],
  ]);
  const atom = '<feed><entry><title>T</title><link rel="alternate" href="https://a.example/1"/><updated>2026-12-19T00:00:00Z</updated></entry></feed>';
  assert.deepEqual(parseFeedItems(atom).map((item) => item.url), ["https://a.example/1"]);
});
