import { DatabaseSync } from "node:sqlite";

import { conversationDbPath, DB_BUSY_TIMEOUT_MS, ensureConversationDb } from "./conversation_store.js";

/** A loaded Note unloads after this long without a message that uses it. */
export const LOADED_NOTE_IDLE_MS = 15 * 60_000;

export function withDb<T>(run: (db: DatabaseSync) => T, dbPath = conversationDbPath()): T {
  ensureConversationDb(dbPath);
  const db = new DatabaseSync(dbPath, { timeout: DB_BUSY_TIMEOUT_MS });
  try {
    return run(db);
  } finally {
    db.close();
  }
}

type Row = { slug: string; used_at: number };

export function setLoadedNote(chatKey: string, slug: string, now = Date.now()): void {
  withDb((db) => db.prepare("INSERT OR REPLACE INTO loaded_notes (chat_key, slug, used_at) VALUES (?, ?, ?)").run(chatKey, slug, now));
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

/** Unloads the chat's Note; returns its slug, or null when none or already idle too long. */
export function takeLoadedNote(chatKey: string, now = Date.now()): string | null {
  return withDb((db) => {
    const row = db.prepare("DELETE FROM loaded_notes WHERE chat_key = ? RETURNING *").get(chatKey) as Row | undefined;
    return row && row.used_at > now - LOADED_NOTE_IDLE_MS ? row.slug : null;
  });
}
