import assert from "node:assert/strict";
import { test } from "node:test";

import { MAPS_ENV_KEY, mapsRoute, mapsSearch } from "../../src/assistant/providers/maps.js";

async function withReply(body: string, run: () => Promise<void>): Promise<void> {
  const realFetch = globalThis.fetch;
  process.env[MAPS_ENV_KEY] = "k";
  globalThis.fetch = (async () => new Response(body)) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = realFetch;
    delete process.env[MAPS_ENV_KEY];
  }
}

test("search keeps the summary and numbers the source links", async () => {
  const data = { summary: "Good [0]", places: [{ googleMapsLinks: { placeUrl: "https://maps/p" } }] };
  await withReply(JSON.stringify({ result: { structuredContent: data } }), async () => {
    assert.equal(await mapsSearch("kopi"), "Good [0]\n\nGoogle Maps sources:\n[0] https://maps/p");
  });
});

test("route reads an event-stream reply and a tool error throws", async () => {
  const data = { routes: [{ distanceMeters: 12340, duration: "900s" }] };
  const reply = { result: { content: [{ text: JSON.stringify(data) }] } };
  await withReply(`event: message\ndata: ${JSON.stringify(reply)}\n\n`, async () => {
    assert.match(await mapsRoute("a", "b"), /^DRIVE: 12\.3 km, about 15 min/);
  });
  await withReply(JSON.stringify({ result: { isError: true, content: [{ text: "denied" }] } }), async () => {
    await assert.rejects(mapsRoute("a", "b"), /denied/);
  });
});
