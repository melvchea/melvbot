import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export type SheetsToml = {
  owner1SpreadsheetId: string;
  owner2SpreadsheetId: string;
  evSpreadsheetId: string;
  /** owner1's third card; the card is off until this Sheet is pinned. */
  owner1bSpreadsheetId?: string;
  /** owner1's fourth card (calendar month, no target); off until pinned. */
  owner1cSpreadsheetId?: string;
};

export function tomlFilePath(): string {
  return (
    process.env.MELVBOT_TOML ??
    path.join(process.env.HOME ?? "/home/melvbot", ".melvbot", "melvbot.toml")
  );
}

function unquote(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

export function parseSheetsSection(text: string): SheetsToml | null {
  const lines = text.split("\n");
  let inSheets = false;
  let owner1SpreadsheetId = "";
  let owner2SpreadsheetId = "";
  let evSpreadsheetId = "";
  let owner1bSpreadsheetId = "";
  let owner1cSpreadsheetId = "";
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith("[") && line.endsWith("]")) {
      inSheets = line === "[sheets]";
      continue;
    }
    if (!inSheets || !line || line.startsWith("#")) {
      continue;
    }
    const eq = line.indexOf("=");
    if (eq === -1) {
      continue;
    }
    const key = unquote(line.slice(0, eq).trim());
    const value = unquote(line.slice(eq + 1).trim());
    if (key === "owner1_spreadsheet_id") {
      owner1SpreadsheetId = value;
    } else if (key === "owner2_spreadsheet_id") {
      owner2SpreadsheetId = value;
    } else if (key === "owner1b_spreadsheet_id") {
      owner1bSpreadsheetId = value;
    } else if (key === "owner1c_spreadsheet_id") {
      owner1cSpreadsheetId = value;
    } else if (key === "ev_spreadsheet_id") {
      evSpreadsheetId = value;
    }
    // llm_spreadsheet_id is ignored for backward compatibility
  }
  if (!owner1SpreadsheetId || !owner2SpreadsheetId || !evSpreadsheetId) {
    return null;
  }
  return {
    owner1SpreadsheetId,
    owner2SpreadsheetId,
    evSpreadsheetId,
    ...(owner1bSpreadsheetId ? { owner1bSpreadsheetId } : {}),
    ...(owner1cSpreadsheetId ? { owner1cSpreadsheetId } : {}),
  };
}

/** The Sheet backing a card; throws when the third or fourth card has no pinned Sheet. */
export function spendSheetId(card: { owner: string; card: string }, ids = loadSheetsToml()): string {
  if (card.card === "card4") {
    if (!ids.owner1cSpreadsheetId) {
      throw new Error("missing owner1c_spreadsheet_id in melvbot.toml (sheet pin owner1c)");
    }
    return ids.owner1cSpreadsheetId;
  }
  if (card.card !== "card3") {
    return card.owner === "owner1" ? ids.owner1SpreadsheetId : ids.owner2SpreadsheetId;
  }
  if (!ids.owner1bSpreadsheetId) {
    throw new Error("missing owner1b_spreadsheet_id in melvbot.toml (sheet pin owner1b)");
  }
  return ids.owner1bSpreadsheetId;
}

/** True once the fourth card's Sheet is pinned. */
export function hasFourthCard(filePath = tomlFilePath()): boolean {
  return existsSync(filePath) && Boolean(parseSheetsSection(readFileSync(filePath, "utf8"))?.owner1cSpreadsheetId);
}

/** True once the third card's Sheet is pinned; false on a missing or partial toml. */
export function hasThirdCard(filePath = tomlFilePath()): boolean {
  return existsSync(filePath) && Boolean(parseSheetsSection(readFileSync(filePath, "utf8"))?.owner1bSpreadsheetId);
}

export function parseNotesSection(text: string): Record<string, string> {
  const notes: Record<string, string> = {};
  let inNotes = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("[") && line.endsWith("]")) {
      inNotes = line === "[notes]";
      continue;
    }
    if (!inNotes || !line || line.startsWith("#")) {
      continue;
    }
    const eq = line.indexOf("=");
    if (eq === -1) {
      continue;
    }
    const key = unquote(line.slice(0, eq).trim());
    const value = unquote(line.slice(eq + 1).trim());
    if (key && value) {
      notes[key] = value;
    }
  }
  return notes;
}

export function loadNotesToml(filePath = tomlFilePath()): Record<string, string> {
  if (!existsSync(filePath)) {
    throw new Error("missing [notes] in melvbot.toml");
  }
  return parseNotesSection(readFileSync(filePath, "utf8"));
}

export function loadSheetsToml(filePath = tomlFilePath()): SheetsToml {
  if (!existsSync(filePath)) {
    throw new Error("missing [sheets] in melvbot.toml");
  }
  const parsed = parseSheetsSection(readFileSync(filePath, "utf8"));
  if (parsed === null) {
    throw new Error("missing [sheets] spreadsheet ids in melvbot.toml");
  }
  return parsed;
}
