import assert from "node:assert/strict";
import { test } from "node:test";

import { routedSearch, type RouterDeps } from "../../src/assistant/search_router.js";

const hit = [{ title: "k", url: "https://k.com", snippet: "k" }];

function deps(over: Partial<RouterDeps>, logs: string[] = []): RouterDeps {
  return { kagi: async () => hit, kagiAvailable: () => true, log: (line) => logs.push(line), ...over };
}

test("Kagi answers; unavailable or empty Kagi returns no hits with a logged reason; a failing request throws", async () => {
  const ok = await routedSearch("q", 8, "interactive", deps({}));
  assert.equal(ok.route, "kagi");
  assert.deepEqual(ok.hits, hit);
  const logs: string[] = [];
  let called = 0;
  const off = await routedSearch("q", 8, "interactive", deps({ kagiAvailable: () => false, kagi: async () => (called++, hit) }, logs));
  assert.deepEqual(off.hits, []);
  assert.equal(called, 0, "unavailable Kagi is not called");
  assert.match(logs.join("\n"), /web_search: kagi /);
  const empty = await routedSearch("q", 8, "interactive", deps({ kagi: async () => [] }, logs));
  assert.deepEqual(empty.hits, []);
  await assert.rejects(routedSearch("q", 8, "interactive", deps({ kagi: async () => Promise.reject(new Error("HTTP 500")) })), /web search failed: kagi HTTP 500/);
});
