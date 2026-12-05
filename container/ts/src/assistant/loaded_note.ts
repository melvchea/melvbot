import { DatabaseSync } from "node:sqlite";

import { conversationDbPath, DB_BUSY_TIMEOUT_MS, ensureConversationDb } from "./conversation_store.js";

/** A loaded Note unloads after this long without a message that uses it. */
export const LOADED_NOTE_IDLE_MS = 15 * 60_000;

export type LoadedNote = { chatKey: string; slug: string; pinMessageId: number | null };

export function withDb<T>(run: (db: DatabaseSync) => T, dbPath = conversationDbPath()): T {
  ensureConversationDb(dbPath);
  const db = new DatabaseSync(dbPath, { timeout: DB_BUSY_TIMEOUT_MS });
  try {
    return run(db);
  } finally {
    db.close();
  }
}

type Row = { chat_key: string; slug: string; pin_message_id: number | null };

const fromRow = (row: Row): LoadedNote => ({ chatKey: row.chat_key, slug: row.slug, pinMessageId: row.pin_message_id });

export function setLoadedNote(chatKey: string, slug: string, pinMessageId: number | null, now = Date.now()): void {
  withDb((db) => db.prepare("INSERT OR REPLACE INTO loaded_notes VALUES (?, ?, ?, ?)").run(chatKey, slug, now, pinMessageId));
}

/** The chat's loaded Note slug (refreshing its idle clock), or null when none or idle too long. */
export function useLoadedNote(chatKey: string, now = Date.now(), dbPath?: string): string | null {
  return withDb((db) => {
    const row = db
      .prepare("UPDATE loaded_notes SET used_at = ? WHERE chat_key = ? AND used_at > ? RETURNING *")
      .get(now, chatKey, now - LOADED_NOTE_IDLE_MS) as Row | undefined;
    return row?.slug ?? null;
  }, dbPath);
}

/** Removes and returns the chat's loaded Note, expired or not. */
export function takeLoadedNote(chatKey: string): LoadedNote | null {
  return withDb((db) => {
    const row = db.prepare("DELETE FROM loaded_notes WHERE chat_key = ? RETURNING *").get(chatKey) as Row | undefined;
    return row ? fromRow(row) : null;
  });
}

/** Removes and returns every Note idle past the limit, so its banner can be unpinned. */
export function takeExpiredNotes(now = Date.now()): LoadedNote[] {
  return withDb((db) => (db.prepare("DELETE FROM loaded_notes WHERE used_at <= ? RETURNING *").all(now - LOADED_NOTE_IDLE_MS) as Row[]).map(fromRow));
}
