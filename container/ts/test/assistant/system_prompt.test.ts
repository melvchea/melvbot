import assert from "node:assert/strict";
import { test } from "node:test";

import { buildSystemPrompt, clearHouseRulesCache, invalidateNoteCachesForWrite } from "../../src/assistant/system_prompt.js";
import { fakeNotes } from "../helpers/fake_notes.js";
import { writePrompt } from "../helpers/prompts.js";
import { tempDir } from "../helpers/temp.js";

test("invalidateNoteCachesForWrite makes a house-rules write visible on the very next buildSystemPrompt call", async (t) => {
  const note = { slug: "house-rules", docId: "doc-house", title: "House rules", body: "- OLD RULE", updatedAt: "2026-09-20" };
  fakeNotes(t, [note]);
  t.after(clearHouseRulesCache);
  const prompts = tempDir("assistant-prompts-");
  writePrompt(prompts, "learn-sheets-notes", "Recall policy", true, "Always body");
  assert.match((await buildSystemPrompt(prompts)).text, /OLD RULE/);

  // The Confirmed write changes the Note, then the write path invalidates; without that the old body stays cached.
  note.body = "- NEW RULE";
  note.updatedAt = "2026-09-21";
  invalidateNoteCachesForWrite(["note", "add", "house-rules"]);
  const after = (await buildSystemPrompt(prompts)).text;
  assert.match(after, /NEW RULE/);
  assert.doesNotMatch(after, /OLD RULE/);
});
