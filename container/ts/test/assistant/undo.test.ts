import assert from "node:assert/strict";
import { test } from "node:test";

import { tempDbPath } from "../helpers/temp.js";

process.env.MELVBOT_ASSISTANT_CONVERSATION_DB = tempDbPath();

import { recordChange } from "../../src/memory/change_log.js";
import { undoLastChange } from "../../src/memory/undo.js";
import { loadNotesToml } from "../../src/sheet/toml.js";
import { fakeNotes } from "../helpers/fake_notes.js";

const note = { slug: "trip", docId: "doc-trip", title: "Trip", body: "new body", revisionId: "r2" };
const writes = (calls: { init?: RequestInit }[]) => calls.filter((call) => (call.init?.method ?? "GET") !== "GET");

test("undo refuses to overwrite a Note that changed since, or to restore over a re-created one", async (t) => {
  const { calls } = fakeNotes(t, [note]);
  assert.deepEqual(await undoLastChange("chat"), { undone: false, reason: "nothing to undo" });

  recordChange({ action: "note add", target: "trip", before: null, after: { slug: "trip", revision_id: "r1" }, chatKey: "chat" });
  const stale = await undoLastChange("chat");
  assert.match(stale.undone ? "" : stale.reason, /changed since change.*refusing to overwrite/);

  recordChange({ action: "note delete", target: "trip", before: { slug: "trip", docId: "doc-old" }, after: null, chatKey: "chat" });
  const clash = await undoLastChange("chat");
  assert.match(clash.undone ? "" : clash.reason, /exists again/);
  assert.equal(writes(calls).length, 0);
});

test("undo of a new Note trashes its Doc, unpins the slug and is not repeated", async (t) => {
  const { calls } = fakeNotes(t, [note]);
  recordChange({ action: "note add", target: "trip", before: null, after: { slug: "trip", revision_id: "r2" }, chatKey: "other" });
  assert.equal((await undoLastChange("other")).undone, true);
  assert.deepEqual(writes(calls).map((call) => call.init?.body), [JSON.stringify({ trashed: true })]);
  assert.equal(loadNotesToml().trip, undefined);
  assert.equal((await undoLastChange("other")).undone, false);
});
