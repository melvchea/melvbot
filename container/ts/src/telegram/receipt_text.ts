import { googleSheetEditUrl } from "../google/drive_urls.js";
import type { WriteReceipt } from "../memory/change_log.js";
import { sheetLabel, type SheetName } from "../sheet/sheet_prose.js";

const MAX_DIFF_LINES = 8;
const MAX_LINE_CHARS = 160;
/** An appended History line is the whole change, so the receipt shows it in full. */
const MAX_APPEND_LINE_CHARS = 1000;

function isWriteReceipt(value: unknown): value is WriteReceipt {
  return typeof value === "object" && value !== null && (value as { receipt?: unknown }).receipt === true;
}

function clip(line: string, max: number): string {
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** Two versions of a long line, both cut to a window that starts just before they first differ. */
export function changedWindow(before: string, after: string, max: number): [string, string] {
  let at = 0;
  while (at < before.length && before[at] === after[at]) {
    at += 1;
  }
  const start = Math.max(before.length, after.length) > max ? Math.max(0, at - 40) : 0;
  const cut = (line: string) => clip(start > 0 ? `…${line.slice(start)}` : line, max);
  return [cut(before), cut(after)];
}

function diffLines(prefix: string, lines: string[], max: number): string[] {
  const shown = lines.map((line) => line.trim()).filter(Boolean);
  const head = shown.slice(0, MAX_DIFF_LINES).map((line) => `${prefix} ${clip(line, max)}`);
  const extra = shown.length - head.length;
  return extra > 0 ? [...head, `${prefix} …and ${extra} more`] : head;
}

const NOTE_VERB_TEXT: Record<string, string> = {
  "note add": "Saved note",
  "note replace-text": "Updated note",
  "note replace-section": "Updated note",
  "note prune-before": "Updated note",
  "note append-history": "Added to note",
};

function bulletBlock(label: string, lines: string[], max = MAX_LINE_CHARS): string[] {
  const shown = diffLines("•", lines, max);
  return shown.length > 0 ? ["", `${label}:`, ...shown] : [];
}

/** Pairs removed and added lines in order, so a changed long line shows the part that changed. */
function windowedDiff(removed: string[], added: string[]): { removed: string[]; added: string[] } {
  const out = { removed: removed.map((line) => line.trim()).filter(Boolean), added: added.map((line) => line.trim()).filter(Boolean) };
  for (let i = 0; i < Math.min(out.removed.length, out.added.length); i += 1) {
    [out.removed[i], out.added[i]] = changedWindow(out.removed[i], out.added[i], MAX_LINE_CHARS);
  }
  return out;
}

export function formatReceipt(receipt: WriteReceipt): string {
  const verb = NOTE_VERB_TEXT[receipt.action];
  const lines = [verb ? `${verb} ${receipt.target}` : `Saved: ${receipt.action} on ${receipt.target}`];
  const diff = windowedDiff(receipt.diff?.removed ?? [], receipt.diff?.added ?? []);
  lines.push(...bulletBlock("Added", diff.added, receipt.action === "note append-history" ? MAX_APPEND_LINE_CHARS : MAX_LINE_CHARS));
  lines.push(...bulletBlock("Removed", diff.removed));
  if (receipt.verified === false) {
    lines.push("Could not verify the write; please check it.");
  }
  if (receipt.url) {
    lines.push(receipt.url);
  }
  return lines.join("\n");
}

/** Turns a CLI write's JSON stdout into a short Telegram message; any other output is returned unchanged. */
export function friendlyCliOutput(stdout: string): string {
  const trimmed = stdout.trim();
  if (!trimmed.startsWith("{")) {
    return trimmed;
  }
  try {
    const parsed = JSON.parse(trimmed) as {
      receipt?: unknown;
      message?: unknown;
      verified?: unknown;
      title?: unknown;
      url?: unknown;
      note?: { linked?: unknown; slug?: unknown };
    };
    if (isWriteReceipt(parsed.receipt)) {
      return formatReceipt(parsed.receipt);
    }
    // Flat receipts (`note rename`, `note rename-slug`) carry a ready sentence in `message`.
    if (parsed.receipt === true && typeof parsed.message === "string" && parsed.message !== "") {
      return parsed.verified === false ? `${parsed.message}\nCould not verify the write; please check it.` : parsed.message;
    }
    // Handle sheet creation response
    if (typeof parsed.title === "string" && typeof parsed.url === "string") {
      const lines = [`Created sheet "${parsed.title}"`, parsed.url];
      if (parsed.note?.linked === true && typeof parsed.note.slug === "string") {
        lines.push(`Linked from note ${parsed.note.slug}.`);
      }
      return lines.join("\n");
    }
    return pinResultText(parsed as Record<string, unknown>) ?? spendBatchText(parsed as Record<string, unknown>) ?? voidResultText(parsed as Record<string, unknown>) ?? googleResultText(parsed as Record<string, unknown>) ?? trimmed;
  } catch {
    return trimmed;
  }
}

/** `sheet pin` results ({pinned: true, name, spreadsheet_id}); null for any other JSON. */
function pinResultText(parsed: Record<string, unknown>): string | null {
  if (parsed.pinned !== true || typeof parsed.name !== "string" || typeof parsed.spreadsheet_id !== "string") {
    return null;
  }
  return `Connected ${sheetLabel(parsed.name as SheetName)}\n${googleSheetEditUrl(parsed.spreadsheet_id)}`;
}

type BatchEntry = { inserted?: boolean; entry?: { merchant?: string; amount?: string; spent_on?: string } };

/** `sheet spend add` batch results ({voided: number[], added, telegram_totals}) as plain lines; null for any other JSON. */
function spendBatchText(parsed: Record<string, unknown>): string | null {
  if (!Array.isArray(parsed.voided) || !Array.isArray(parsed.added)) {
    return null;
  }
  const lines: string[] = [];
  if (parsed.voided.length > 0) {
    lines.push(`Voided ${parsed.voided.length === 1 ? "entry" : "entries"} ${parsed.voided.join(", ")}.`);
  }
  for (const item of parsed.added as BatchEntry[]) {
    const entry = item.entry ?? {};
    lines.push(`${item.inserted === false ? "Already logged" : "Logged"} ${entry.merchant} $${entry.amount} (${entry.spent_on}).`);
  }
  const totals = typeof parsed.telegram_totals === "string" ? parsed.telegram_totals : "";
  return totals ? `${lines.join("\n")}\n\n${totals}` : lines.join("\n");
}

/** `sheet spend void` results ({voided: true, id | ids}) as one plain sentence; null for any other JSON. */
function voidResultText(parsed: Record<string, unknown>): string | null {
  if (parsed.voided !== true) {
    return null;
  }
  if (typeof parsed.id === "number") {
    return `Voided entry ${parsed.id}.`;
  }
  if (Array.isArray(parsed.ids) && parsed.ids.length > 0) {
    return `Voided entries ${parsed.ids.join(", ")}.`;
  }
  return null;
}

const GOOGLE_VERB: Record<string, string> = { created: "created", updated: "updated", completed: "marked done", deleted: "deleted" };

/** Calendar/Tasks write results ({status, taskId|eventId|id, title|summary}) as one plain sentence; null for any other JSON. */
function googleResultText(parsed: Record<string, unknown>): string | null {
  const verb = typeof parsed.status === "string" ? GOOGLE_VERB[parsed.status] : undefined;
  if (!verb) {
    return null;
  }
  const kind = "eventId" in parsed || "summary" in parsed ? "Event" : "taskId" in parsed || "title" in parsed ? "Task" : null;
  if (!kind) {
    return null;
  }
  const name = [parsed.title, parsed.summary].find((value): value is string => typeof value === "string" && value !== "");
  return name ? `${kind} ${verb}: ${name}` : `${kind} ${verb}.`;
}
