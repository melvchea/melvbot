import assert from "node:assert/strict";
import test from "node:test";

import { friendlyCliOutput } from "../src/telegram/receipt_text.js";
import { spendCycle } from "../src/sheet/spend_cycle.js";
import { parseSpendAddDirective } from "../src/sheet/spend_prose.js";
import { spendTelegramTotals } from "../src/sheet/spend_telegram.js";
import { FIXTURE_PROFILE, withProfile } from "./helpers/profile.js";

withProfile(`${FIXTURE_PROFILE}card4 = "CardFour"\n`);

const card = { owner: "owner1", card: "card4" } as const;

test("fourth card: named in a store line, not swallowed into the merchant", () => {
  for (const name of ["CardFour", "UOB CardFour"]) {
    const parsed = parseSpendAddDirective(`store ${name} spend Hamasushi $59.46`);
    assert.deepEqual(parsed?.card, card);
    assert.deepEqual(parsed?.entries.map((entry) => [entry.merchant, entry.amount]), [["Hamasushi", "59.46"]]);
  }
});

test("fourth card: calendar month cycle and totals without a target", () => {
  assert.deepEqual(spendCycle(card, "2026-12-28"), { cycleStart: "2026-12-01", cycleEnd: "2026-12-31" });
  assert.equal(spendTelegramTotals(59.46, 0, null), "Spent $59.46");
});

test("fourth card: a pin result reads as a sentence, not JSON", () => {
  const out = friendlyCliOutput(JSON.stringify({ pinned: true, name: "owner1c", spreadsheet_id: "abc" }));
  assert.equal(out, "Connected Alice CardFour Sheet\nhttps://docs.google.com/spreadsheets/d/abc/edit");
});

test("sheet label: the first card's Sheet names its card", () => {
  const out = friendlyCliOutput(JSON.stringify({ pinned: true, name: "owner1", spreadsheet_id: "abc" }));
  assert.match(out ?? "", /^Connected Alice CardOne Sheet\n/);
});
