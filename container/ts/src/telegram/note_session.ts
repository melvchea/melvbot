import { createConfirmation, type PendingConfirmation } from "../assistant/confirm.js";
import { offerDismissedRecently } from "../assistant/conversation_store.js";
import { webPrefix } from "../assistant/web_prefix.js";
import { setLoadedNote, takeExpiredNotes, takeLoadedNote, type LoadedNote } from "../assistant/loaded_note.js";
import { hashOfferSavePayload } from "../assistant/tools.js";
import { PROCEDURE_NOTE_SLUGS } from "../note/note_schema.js";
import { getNote, NO_HISTORY_WRITE_SLUGS } from "../note/notes.js";
import { loadNotesToml } from "../sheet/toml.js";
import type { TelegramApi } from "./api.js";

export const UNLOAD_NOTE_DATA = "ul:";
export const CHECK_WEB_PREFIX = "cw:";
const SAVE_TEXT_MAX_CHARS = 400;
const QUOTED_MAX_CHARS = 2000;

const LOAD_RE = /^\s*load\s+(?:note\s+([a-z0-9-]+)|([a-z0-9-]+)\s+note)(?![a-z0-9-])[\s.,;:]*([\s\S]*)$/i;
const UNLOAD_RE = /^\s*unload(?:\s+note)?\s*[.!]*\s*$/i;

export type NoteSessionDeps = { noteSlugs?: () => string[]; getNote?: typeof getNote };

async function unpin(api: TelegramApi, chatId: number, note: LoadedNote): Promise<void> {
  if (note.pinMessageId !== null) {
    // Best-effort: a deleted banner or missing pin right must not block the message.
    await api.unpinChatMessage(chatId, note.pinMessageId).catch((error) => console.error("unpin failed", error));
  }
}

export async function unloadNote(api: TelegramApi, chatId: number): Promise<string> {
  const note = takeLoadedNote(`telegram:${chatId}`);
  if (!note) {
    return "No note is loaded.";
  }
  await unpin(api, chatId, note);
  return `Unloaded ${note.slug}.`;
}

export async function unpinExpiredNotes(api: TelegramApi): Promise<void> {
  for (const note of takeExpiredNotes()) {
    await unpin(api, Number(note.chatKey.replace("telegram:", "")), note);
  }
}

/**
 * Handles `load note <slug>` and `unload` without a model. Returns the text still to be processed
 * (a question after the load directive), the input itself when it is no directive, or null when done.
 */
export async function handleNoteDirective(api: TelegramApi, chatId: number, text: string, deps: NoteSessionDeps = {}): Promise<string | null> {
  if (UNLOAD_RE.test(text)) {
    await api.sendMessage(chatId, await unloadNote(api, chatId));
    return null;
  }
  const match = LOAD_RE.exec(text);
  if (!match) {
    return text;
  }
  const slug = (match[1] ?? match[2]).toLowerCase();
  const slugs = (deps.noteSlugs ?? (() => Object.keys(loadNotesToml())))();
  if (!slugs.includes(slug)) {
    if (!match[1]) {
      return text;
    }
    await api.sendMessage(chatId, `No note ${slug}. Send "list notes" to see them.`);
    return null;
  }
  let note: Awaited<ReturnType<typeof getNote>>;
  try {
    note = await (deps.getNote ?? getNote)(slug);
  } catch (error) {
    console.error("load note failed", error);
    await api.sendMessage(chatId, `Could not load ${slug}.`);
    return null;
  }
  const chatKey = `telegram:${chatId}`;
  const previous = takeLoadedNote(chatKey);
  if (previous) {
    await unpin(api, chatId, previous);
  }
  const sent = (await api.sendMessage(
    chatId,
    `📌 Loaded ${slug} (updated ${note.updated_at.slice(0, 10)}). Unload ends it; so do 30 idle minutes.\n${note.url}`,
    { reply_markup: { inline_keyboard: [[{ text: "Unload", callback_data: UNLOAD_NOTE_DATA }]] } },
  )) as { message_id?: number } | null;
  const messageId = sent?.message_id ?? null;
  setLoadedNote(chatKey, slug, messageId);
  if (messageId !== null) {
    await api.pinChatMessage(chatId, messageId).catch((error) => console.error("pin failed", error));
  }
  return match[3].trim() || null;
}

/** The History line a Save tap would write: the answer's first paragraph plus its sources line. */
export function webSaveText(answer: string, now = new Date()): string {
  const paragraphs = answer.replace(/[*_`#]/g, "").split(/\n\s*\n/).map((part) => part.replace(/\s+/g, " ").trim()).filter(Boolean);
  const first = paragraphs[0] ?? "";
  const body = first.length > SAVE_TEXT_MAX_CHARS ? `${first.slice(0, SAVE_TEXT_MAX_CHARS - 1)}…` : first;
  const sources = /sources?:[^\n]*/i.exec(answer)?.[0];
  return `${new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10)} (web): ${body}${sources && !body.includes(sources) ? ` ${sources.slice(0, 200)}` : ""}`;
}

export type FooterInput = { chatKey: string; prompt: string; answer: string; noteSlug: string | null; noteLoaded: boolean; usedWeb: boolean; wroteNote: boolean };

const BARE_WEB_RE = /^\s*(?:web|check (?:the )?web)\s*[.?!]*\s*$/i;
const lastAsked = new Map<string, string>();

export function rememberQuestion(chatKey: string, prompt: string): void {
  lastAsked.set(chatKey, webPrefix(prompt).text);
}

/**
 * A bare `web` re-asks with a search: the replied-to message when there is one, else the last question.
 * Returns null when the text is not that, and an empty prompt when there is nothing to check.
 */
export function bareWebPrompt(chatKey: string, text: string, quoted: string): { prompt: string } | null {
  if (!BARE_WEB_RE.test(text)) {
    return null;
  }
  const question = quoted.trim().slice(0, QUOTED_MAX_CHARS) || lastAsked.get(chatKey);
  return { prompt: question ? `web: ${question}` : "" };
}

const lastQuestion = new Map<string, { id: number; prompt: string }>();
let questionId = 0;

/** The prompt behind a Check web button; null when a newer one replaced it or it was used. */
export function takeCheckWebPrompt(chatKey: string, id: string): string | null {
  const entry = lastQuestion.get(chatKey);
  if (!entry || String(entry.id) !== id) {
    return null;
  }
  lastQuestion.delete(chatKey);
  return entry.prompt;
}

export type NoteFooter = { text: string; replyMarkup?: { inline_keyboard: { text: string; callback_data: string }[][] }; offer?: PendingConfirmation };

/**
 * Code-rendered line under a reply: which Note was used and whether the web was searched. After a web
 * answer it carries the exact line a Save tap would write; otherwise a Check web button.
 */
export function noteFooter(input: FooterInput): NoteFooter | null {
  const { chatKey, noteSlug, usedWeb } = input;
  // A loaded note already has its pinned banner: only the web mark and Save offer remain.
  const label = noteSlug && !input.noteLoaded ? `📎 ${noteSlug}` : "";
  const text = [label, usedWeb ? "🌐 web" : ""].filter(Boolean).join(" · ");
  if (!text) {
    return null;
  }
  if (!noteSlug) {
    return { text };
  }
  if (!usedWeb) {
    questionId += 1;
    lastQuestion.set(chatKey, { id: questionId, prompt: input.prompt });
    return { text, replyMarkup: { inline_keyboard: [[{ text: "Check web", callback_data: `${CHECK_WEB_PREFIX}${questionId}` }]] } };
  }
  const section = "## History";
  // Notes that steer behaviour never take web text from a button.
  const guarded = NO_HISTORY_WRITE_SLUGS.has(noteSlug) || (PROCEDURE_NOTE_SLUGS as readonly string[]).includes(noteSlug);
  if (guarded || input.wroteNote || offerDismissedRecently(noteSlug, section)) {
    return { text };
  }
  const saveText = webSaveText(input.answer);
  const summary = `${text}\n\nSave to ${noteSlug}?\n• ${saveText}`;
  const offer = createConfirmation(chatKey, "offer_save", { slug: noteSlug, section, text: saveText, payloadHash: hashOfferSavePayload(noteSlug, section, saveText) }, summary);
  return { text: summary, offer };
}
