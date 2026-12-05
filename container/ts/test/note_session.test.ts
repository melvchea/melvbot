import assert from "node:assert/strict";
import test from "node:test";

import { tempDbPath } from "./helpers/temp.js";

process.env.MELVBOT_ASSISTANT_CONVERSATION_DB = tempDbPath();

import { LOADED_NOTE_IDLE_MS, setLoadedNote, takeExpiredNotes, useLoadedNote } from "../src/assistant/loaded_note.js";
import { clearAllConfirmations, latestPendingConfirmationCode } from "../src/assistant/confirm.js";
import { webPrefix } from "../src/assistant/web_prefix.js";
import type { TelegramApi } from "../src/telegram/api.js";
import { bareWebPrompt, handleNoteDirective, noteFooter, rememberQuestion } from "../src/telegram/note_session.js";

test("load with a question pins the note and hands the question on; unknown slug in 'x note' form goes to Claude", async () => {
  const calls: string[] = [];
  const api = {
    sendMessage: async () => ({ message_id: 5 }),
    pinChatMessage: async (_chat: number, id: number) => void calls.push(`pin ${id}`),
  } as unknown as TelegramApi;
  const deps = { noteSlugs: () => ["bank-save"], getNote: (async () => ({ updated_at: "2026-12-05T00:00:00Z", url: "u" })) as never };
  assert.equal(await handleNoteDirective(api, 42, "load note bank-save. which card?", deps), "which card?");
  assert.deepEqual(calls, ["pin 5"]);
  assert.equal(useLoadedNote("telegram:42"), "bank-save");
  assert.equal(await handleNoteDirective(api, 42, "load the note", deps), "load the note");
});

test("an idle loaded note stops applying and is returned once for unpinning", () => {
  setLoadedNote("telegram:7", "tv-buy", 3, 1000);
  const later = 1000 + LOADED_NOTE_IDLE_MS;
  assert.equal(useLoadedNote("telegram:7", later), null);
  assert.deepEqual(takeExpiredNotes(later), [{ chatKey: "telegram:7", slug: "tv-buy", pinMessageId: 3 }]);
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

test("bare web checks the replied-to message, else the last question; other text is left alone", () => {
  assert.deepEqual(bareWebPrompt("telegram:9", "web", ""), { prompt: "" });
  rememberQuestion("telegram:9", "web: card rates");
  assert.deepEqual(bareWebPrompt("telegram:9", "Web?", ""), { prompt: "web: card rates" });
  assert.deepEqual(bareWebPrompt("telegram:9", "web", "older answer"), { prompt: "web: older answer" });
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
