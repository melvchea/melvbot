import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { cliCmdLabel } from "../../src/assistant/custom_tools.js";
import { recallMissFlag } from "../../src/assistant/turn.js";
import { rankNotes, selectNoteForInjection, taggablePick, untrustedSource } from "../../src/assistant/recall.js";
import { refreshNoteFts } from "../../src/assistant/recall_index.js";
import { assertSheetHeaders } from "../../src/sheet/sheets.js";

test("selectNoteForInjection returns only the top note and gates weak scores", () => {
  assert.equal(selectNoteForInjection([{ slug: "a", score: 3 }, { slug: "b", score: 2.9 }])?.slug, "a");
  assert.equal(selectNoteForInjection([{ slug: "a", score: 0.01 }]), null);
  assert.equal(selectNoteForInjection([]), null);
});

test("taggablePick drops weak and ambiguous picks (Kyoto question tagged frontend-frameworks at 2.3)", () => {
  const pick = { key: "a@1", slug: "a", score: 5 };
  assert.equal(taggablePick(pick), "a");
  assert.equal(taggablePick({ ...pick, score: 2.3 }), null);
  assert.equal(taggablePick({ ...pick, ambiguous: true }), null);
  assert.equal(taggablePick({ ...pick, key: null }), null);
  // Spend logging recalled bank-save by words alone and tagged the reply with it.
  assert.equal(taggablePick(pick, ["sheet rules", "sheet spend"]), null);
});

test("note ranking ignores filler words, so `what` alone never picks a note", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "recall-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, "conversation.db");
  writeFileSync(dbPath, "");
  const note = (slug: string, body: string) => ({ slug, title: slug, useWhen: "", tags: [], body });
  const notes = [note("frameworks", "what to pick"), note("trip", "Kiyomizudera visit"), note("bank", "savings"), note("phone", "plan")];
  refreshNoteFts(notes, dbPath);
  assert.deepEqual(rankNotes("what is kiyomizudera known for?", notes, dbPath).map((entry) => entry.slug), ["trip"]);
});

test("a Note recalled lately in the chat outranks a one-off keyword hit", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "recall-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, "conversation.db");
  writeFileSync(dbPath, "");
  const note = (slug: string, body: string) => ({ slug, title: slug, useWhen: "", tags: [], body });
  const notes = [note("trip", "Chirihama coast drive itinerary"), note("lunch-order", "chirihama chirihama chirihama sand sculptures chirihama"), note("bank", "savings")];
  refreshNoteFts(notes, dbPath);
  const query = "where are the sand sculptures in chirihama";
  assert.equal(rankNotes(query, notes, dbPath)[0].slug, "lunch-order");
  assert.equal(rankNotes(query, notes, dbPath, new Set(["trip"]))[0].slug, "trip");
});

test("cliCmdLabel keeps the note slug but never free text, and recallMissFlag still sees `note get <slug>`", () => {
  assert.equal(cliCmdLabel(["note", "get", "phone-buy"]), "note get phone-buy");
  assert.equal(cliCmdLabel(["note", "--json", "replace-text", "bank-save", "secret"]), "note replace-text bank-save");
  assert.equal(cliCmdLabel(["sheet", "spend", "add", "Grab $30"]), "sheet spend");
  assert.equal(recallMissFlag(["note get phone-buy"], false), 1);
  assert.equal(recallMissFlag(["note get phone-buy"], true), 0);
  assert.equal(recallMissFlag(["note append-history x"], false), 0);
});

test("assertSheetHeaders rejects a drifted Rules header", () => {
  assert.doesNotThrow(() => assertSheetHeaders([["key", "value"], ["target", "1.00"]], ["key", "value"], "Rules"));
  assert.throws(() => assertSheetHeaders([["name", "amount"]], ["key", "value"], "Rules"), /format 1/);
});

test("untrustedSource flags forwarded and web notes, and treats untagged as typed", () => {
  assert.equal(untrustedSource(["Source:Web", "ev"]), "web");
  assert.equal(untrustedSource(["source:forwarded"]), "forwarded");
  assert.equal(untrustedSource(["travel"]), null);
});
