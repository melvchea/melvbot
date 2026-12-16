import { calendarUpdate, type CalendarEventJson } from "../google/http.js";
import type { CallbackKeyboard } from "../nudges/callbacks.js";
import { clearAlerts, markAlertDone } from "./store.js";
import { sgtParts } from "./format.js";

export const REMINDER_PREFIX = "rm:";
export const REMINDER_DEFAULT_MINUTES = 15;

export type ReminderCallback = { action: "done" } | { action: "snooze"; minutes: number };

// --- reminders (rm:) ------------------------------------------------------

export function encodeReminderDone(eventId: string): string {
  return `${REMINDER_PREFIX}d|${eventId}`;
}

export function encodeReminderSnooze(eventId: string, minutes: number): string {
  return `${REMINDER_PREFIX}s|${eventId}|${minutes}`;
}

export function reminderKeyboard(eventId: string): CallbackKeyboard {
  return {
    inline_keyboard: [
      [
        { text: "Done", callback_data: encodeReminderDone(eventId) },
        { text: "Snooze 10m", callback_data: encodeReminderSnooze(eventId, 10) },
        { text: "Snooze 1h", callback_data: encodeReminderSnooze(eventId, 60) },
      ],
    ],
  };
}

/** Parses the part after `rm:`: `d|<eventId>` or `s|<eventId>|<minutes>`. */
export function parseReminderCallback(data: string): ({ eventId: string } & ReminderCallback) | null {
  const parts = data.split("|");
  const [action, eventId, minutes] = parts;
  if (!eventId) {
    return null;
  }
  if (action === "d" && parts.length === 2) {
    return { action: "done", eventId };
  }
  const mins = Number(minutes);
  if (action === "s" && parts.length === 3 && Number.isInteger(mins) && mins > 0 && mins <= 24 * 60) {
    return { action: "snooze", eventId, minutes: mins };
  }
  return null;
}

/** SGT wall-clock ISO (`2026-10-02T15:00:00+08:00`) for an instant. */
export function toSgtIso(ms: number): string {
  return `${new Date(ms + 8 * 3_600_000).toISOString().slice(0, 19)}+08:00`;
}

export type ReminderCallbackDeps = {
  update: typeof calendarUpdate;
  now: () => Date;
  dbPath?: string;
};

export type ReminderCallbackResult = {
  /** New message text (the buttons go away with it). */
  text: string;
  /** Set on a snooze so the ticker cache can follow the moved event. */
  moved?: CalendarEventJson;
};

/** `text` is the original alert text, so the edit keeps the reminder's title. */
export async function applyReminderCallback(
  parsed: { eventId: string } & ReminderCallback,
  originalText: string,
  deps: Partial<ReminderCallbackDeps> = {},
): Promise<ReminderCallbackResult> {
  const update = deps.update ?? calendarUpdate;
  const now = deps.now?.() ?? new Date();
  const body = originalText.replace(/^[^\s]+\s/, "");
  if (parsed.action === "done") {
    markAlertDone(parsed.eventId, deps.dbPath);
    return { text: `✅ ${body}` };
  }
  const startMs = now.getTime() + parsed.minutes * 60_000;
  const moved = await update(parsed.eventId, {
    start: toSgtIso(startMs),
    end: toSgtIso(startMs + REMINDER_DEFAULT_MINUTES * 60_000),
  });
  clearAlerts(parsed.eventId, deps.dbPath);
  return { text: `💤 snoozed to ${sgtParts(new Date(startMs)).time}`, moved };
}
