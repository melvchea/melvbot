import assert from "node:assert/strict";
import test from "node:test";

import { tempDbPath } from "./helpers/temp.js";

process.env.MELVBOT_ASSISTANT_CONVERSATION_DB = tempDbPath();

import { LOADED_NOTE_IDLE_MS, setLoadedNote, takeLoadedNote, useLoadedNote } from "../src/assistant/loaded_note.js";
import { clearAllConfirmations, latestPendingConfirmationCode } from "../src/assistant/confirm.js";
import { webPrefix } from "../src/assistant/web_prefix.js";
import type { TelegramApi } from "../src/telegram/api.js";
import { bareWebPrompt, handleNoteDirective, NEW_NOTE_DATA, noteFooter, otherNoteSlugs, otherNoteView, rememberQuestion } from "../src/telegram/note_session.js";

test("load with a question loads the note without pinning and hands the question on; unknown slug in 'x note' form goes to Claude", async () => {
  const api = { sendMessage: async () => ({ message_id: 5 }) } as unknown as TelegramApi;
  const deps = { noteSlugs: () => ["bank-save"], getNote: (async () => ({ updated_at: "2026-12-05T00:00:00Z", url: "u" })) as never };
  assert.equal(await handleNoteDirective(api, 42, "load note bank-save. which card?", deps), "which card?");
  assert.equal(useLoadedNote("telegram:42"), "bank-save");
  assert.equal(await handleNoteDirective(api, 42, "load the note", deps), "load the note");
});

test("an idle loaded note stops applying and does not report as unloaded", () => {
  setLoadedNote("telegram:7", "tv-buy", 1000);
  const later = 1000 + LOADED_NOTE_IDLE_MS;
  assert.equal(useLoadedNote("telegram:7", later), null);
  assert.equal(takeLoadedNote("telegram:7", later), null);
});

test("web answer stages a Save offer without writing; no offer for house-rules or after a write", () => {
  clearAllConfirmations();
  const base = { chatKey: "telegram:42", prompt: "q", answer: "Use DCS.\n\nmore", noteLoaded: true, usedWeb: true, wroteNote: false };
  assert.equal(noteFooter({ ...base, noteSlug: "house-rules" })?.offer, undefined);
  assert.equal(noteFooter({ ...base, noteSlug: "bank-save", wroteNote: true })?.offer, undefined);
  assert.equal(latestPendingConfirmationCode("telegram:42"), null);
  const footer = noteFooter({ ...base, noteSlug: "bank-save" });
  assert.equal(footer?.offer?.action, "offer_save");
  assert.match(footer?.text ?? "", /\(web\): Use DCS\./);
});

test("web answer on a recall-only Note gets the label but no Save offer; a cited one does", () => {
  const base = { chatKey: "telegram:43", prompt: "q", answer: "Sand art is seasonal.", noteSlug: "jin-pin-tang-order", noteLoaded: false, usedWeb: true, wroteNote: false };
  const deps = { noteSlugs: () => ["jin-pin-tang-order"] };
  assert.deepEqual(noteFooter(base, deps), { text: "📎 jin-pin-tang-order" });
  assert.equal(noteFooter({ ...base, answer: "Seasonal. (jin-pin-tang-order Note)" }, deps)?.offer?.action, "offer_save");
});

test("the tag names the Note the answer cites, not the recalled one", () => {
  const input = { chatKey: "telegram:3", prompt: "q", answer: "No. (nagoya-dec-2026 Note, updated 10 Dec)", noteSlug: "family-eat", noteLoaded: false, usedWeb: false, wroteNote: false };
  const deps = { noteSlugs: () => ["family-eat", "nagoya-dec-2026"] };
  assert.equal(noteFooter(input, deps)?.text, "📎 nagoya-dec-2026");
  assert.equal(noteFooter({ ...input, answer: "See the Note." }, deps)?.text, "📎 family-eat");
});

test("bare web checks the replied-to message, else the last question; other text is left alone", () => {
  assert.deepEqual(bareWebPrompt("telegram:9", "web", ""), { prompt: "" });
  rememberQuestion("telegram:9", "web: card rates");
  assert.deepEqual(bareWebPrompt("telegram:9", "Web?", ""), { prompt: "web: card rates" });
  assert.deepEqual(bareWebPrompt("telegram:9", "web", "older answer"), { prompt: "web: older answer" });
  assert.deepEqual(bareWebPrompt("telegram:9", "Search web", ""), { prompt: "web: card rates" });
  assert.equal(bareWebPrompt("telegram:9", "web design tips", ""), null);
});

test("web prefix forces a search and keeps the save instruction out of the query", () => {
  assert.deepEqual(webPrefix("from latest internet, does citi cover trip.com?  update and save note bank-save"), {
    forced: true,
    text: "does citi cover trip.com?  update and save note bank-save",
    query: "does citi cover trip.com",
  });
  assert.equal(webPrefix("what did I save from latest internet").forced, false);
});

test("Other note lists up to two other Notes, never the declined or a guarded one, and each button stages its own save", () => {
  clearAllConfirmations();
  const rank = () => ["bank-save", "house-rules", "travel-cards", "nagoya-dec-2026", "family-eat"].map((slug, i) => ({ slug, score: 10 - i }));
  assert.deepEqual(otherNoteSlugs("UOB cap S$50", "bank-save", [], rank), ["travel-cards", "nagoya-dec-2026"]);
  const view = otherNoteView("telegram:44", "## History", "line", ["travel-cards"], "cfy:");
  assert.equal(view.reply_markup.inline_keyboard[0][0].text, "travel-cards");
  assert.match(view.reply_markup.inline_keyboard[0][0].callback_data, /^cfy:/);
  assert.equal(view.reply_markup.inline_keyboard[1][0].callback_data, NEW_NOTE_DATA);
  assert.notEqual(latestPendingConfirmationCode("telegram:44"), null);
  assert.match(otherNoteView("telegram:44", "## History", "line", [], "cfy:").text, /^No other note fits/);
});
