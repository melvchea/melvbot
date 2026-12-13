import { createConfirmation, type PendingConfirmation } from "../assistant/confirm.js";
import { offerDismissedRecently } from "../assistant/conversation_store.js";
import { webPrefix } from "../assistant/web_prefix.js";
import { setLoadedNote, takeLoadedNote } from "../assistant/loaded_note.js";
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

export function unloadNote(chatKey: string): string {
  const slug = takeLoadedNote(chatKey);
  return slug ? `Unloaded ${slug}.` : "No note is loaded.";
}

/**
 * Handles `load note <slug>` and `unload` without a model. Returns the text still to be processed
 * (a question after the load directive), the input itself when it is no directive, or null when done.
 */
export async function handleNoteDirective(api: TelegramApi, chatId: number, text: string, deps: NoteSessionDeps = {}): Promise<string | null> {
  if (UNLOAD_RE.test(text)) {
    await api.sendMessage(chatId, unloadNote(`telegram:${chatId}`));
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
  await api.sendMessage(
    chatId,
    `📌 Loaded ${slug} (updated ${note.updated_at.slice(0, 10)}). Unload ends it; so do 15 idle minutes.\n${note.url}`,
    { reply_markup: { inline_keyboard: [[{ text: "Unload", callback_data: UNLOAD_NOTE_DATA }]] } },
  );
  setLoadedNote(`telegram:${chatId}`, slug);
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

/** The Note the answer itself cites ("<slug> Note"), which beats the auto-recalled pick; the pick wins when it is among them. */
function citedSlug(answer: string, picked: string | null, noteSlugs: () => string[]): string | null {
  const mentions = [...answer.matchAll(/([a-z0-9-]+) Note\b/g)].map((match) => match[1]);
  if (mentions.length === 0 || (picked !== null && mentions.includes(picked))) {
    return picked;
  }
  const known = noteSlugs();
  return mentions.find((slug) => known.includes(slug)) ?? picked;
}

const BARE_WEB_RE = /^\s*(?:web|(?:check|search) (?:the )?web)\s*[.?!]*\s*$/i;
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

/** The prompt behind a Search web button; null when a newer one replaced it or it was used. */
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
 * Code-rendered message under a reply that used a Note. After a web answer it carries the exact line a
 * Save tap would write; for a self-recalled Note it names it, with a Search web button.
 */
export function noteFooter(input: FooterInput, deps: NoteSessionDeps = {}): NoteFooter | null {
  const { chatKey, usedWeb } = input;
  const noteSlugs = deps.noteSlugs ?? (() => Object.keys(loadNotesToml()));
  const noteSlug = input.noteLoaded ? input.noteSlug : citedSlug(input.answer, input.noteSlug, noteSlugs);
  // A loaded note already has its banner: only the web mark and Save offer remain.
  const label = noteSlug && !input.noteLoaded ? `📎 ${noteSlug}` : "";
  const plain = label ? { text: label } : null;
  if (!noteSlug) {
    return null;
  }
  if (!usedWeb) {
    if (!label) {
      return null;
    }
    questionId += 1;
    lastQuestion.set(chatKey, { id: questionId, prompt: input.prompt });
    return { text: label, replyMarkup: { inline_keyboard: [[{ text: "Search web", callback_data: `${CHECK_WEB_PREFIX}${questionId}` }]] } };
  }
  const section = "## History";
  // Notes that steer behaviour never take web text from a button.
  // A recall-only pick (neither loaded nor cited by the answer) is a BM25 guess: label it, never offer to write to it.
  const confirmed = input.noteLoaded || input.answer.includes(`${noteSlug} Note`);
  const guarded = !confirmed || NO_HISTORY_WRITE_SLUGS.has(noteSlug) || (PROCEDURE_NOTE_SLUGS as readonly string[]).includes(noteSlug);
  const saveText = webSaveText(input.answer);
  if (guarded || input.wroteNote || offerDismissedRecently(noteSlug, section, hashOfferSavePayload(noteSlug, section, saveText))) {
    return plain;
  }
  const summary = `${label ? `${label}\n\n` : ""}Save to ${noteSlug}?\n• ${saveText}`;
  const offer = createConfirmation(chatKey, "offer_save", { slug: noteSlug, section, text: saveText, payloadHash: hashOfferSavePayload(noteSlug, section, saveText) }, summary);
  return { text: summary, offer };
}
