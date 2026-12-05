import assert from "node:assert/strict";
import test from "node:test";

import { tempDbPath } from "./helpers/temp.js";

process.env.MELVBOT_ASSISTANT_CONVERSATION_DB = tempDbPath();

import { noteTypedShortcut, shortcutTip } from "../src/telegram/shortcut_tips.js";

test("one tip a day, and none for a shortcut already typed", () => {
  const ask = { prompt: "what is the latest rate?", noteSlug: null, noteLoaded: false, usedWeb: false };
  const day = 24 * 60 * 60_000;
  assert.match(shortcutTip(ask, day * 10) ?? "", /web:/);
  assert.equal(shortcutTip(ask, day * 10 + 1000), null);
  noteTypedShortcut("web: rates");
  assert.equal(shortcutTip(ask, day * 12), null);
});
