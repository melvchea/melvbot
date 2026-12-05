import { withDb } from "../assistant/loaded_note.js";

/** At most one tip per this window, across all shortcuts. */
const TIP_GAP_MS = 24 * 60 * 60_000;

type Shortcut = "web" | "think" | "load";

const TIPS: Record<Shortcut, (slug: string) => string> = {
  web: () => "Tip: start with web: to search the internet.",
  think: () => "Tip: start with think: for a more careful answer.",
  load: (slug) => `Tip: load note ${slug} keeps it for follow-ups.`,
};

const FRESH_FACT_RE = /\b(latest|prices?|rates?|terms|promos?|promotions?|rebates?|fees?)\b/i;
const PUSHBACK_RE = /\b(are you sure|that'?s (?:wrong|not right|incorrect)|you(?:'re| are) wrong|check again)\b/i;

let previousNoteSlug: string | null = null;

/** A typed shortcut is learnt: its tip never shows again. */
export function noteTypedShortcut(text: string): void {
  const match = /^\s*(?:(web|think)\s*:|(load)\s)/i.exec(text);
  const shortcut = (match?.[1] ?? match?.[2])?.toLowerCase();
  if (shortcut) {
    withDb((db) => db.prepare("INSERT INTO shortcut_tips (shortcut, used) VALUES (?, 1) ON CONFLICT(shortcut) DO UPDATE SET used = 1").run(shortcut));
  }
}

export type TipInput = { prompt: string; noteSlug: string | null; noteLoaded: boolean; usedWeb: boolean };

/** The tip to send under a reply, or null. Records it as shown. */
export function shortcutTip(input: TipInput, now = Date.now()): string | null {
  // Only the user's own words count, not a quoted earlier message.
  const text = input.prompt.startsWith("[Replying to earlier message:]") ? input.prompt.slice(input.prompt.lastIndexOf("\n\n") + 2) : input.prompt;
  const recalled = input.noteLoaded ? null : input.noteSlug;
  const repeated = recalled !== null && recalled === previousNoteSlug;
  previousNoteSlug = recalled;
  const candidates: Shortcut[] = [];
  if (PUSHBACK_RE.test(text)) {
    candidates.push("think");
  }
  if (!input.usedWeb && FRESH_FACT_RE.test(text)) {
    candidates.push("web");
  }
  if (repeated) {
    candidates.push("load");
  }
  if (candidates.length === 0) {
    return null;
  }
  return withDb((db) => {
    if (db.prepare("SELECT 1 FROM shortcut_tips WHERE shown_at > ?").get(now - TIP_GAP_MS)) {
      return null;
    }
    const shortcut = candidates.find((name) => !db.prepare("SELECT 1 FROM shortcut_tips WHERE shortcut = ? AND used = 1").get(name));
    if (!shortcut) {
      return null;
    }
    db.prepare("INSERT INTO shortcut_tips (shortcut, shown_at) VALUES (?, ?) ON CONFLICT(shortcut) DO UPDATE SET shown_at = excluded.shown_at").run(shortcut, now);
    return TIPS[shortcut](recalled ?? "");
  });
}
