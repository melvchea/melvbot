import assert from "node:assert/strict";
import { test } from "node:test";

import { previewEvAdd, previewSpendAdd } from "../../src/assistant/soft_confirm.js";
import { EV_HEADERS, EV_TAB, evDedupeKey } from "../../src/sheet/ev.js";
import { fakeSheetTabs, TRANSACTIONS_HEAD } from "../helpers/fake_sheets.js";

const logged = ["12", "owner1", "card1", "2026-10-01", "Cold Storage Orchard", "42.10", "2026-10-01", "2026-10-31", "", ""];

test("spend add asks first from $500, on a duplicate or near-duplicate row, and when voiding", async (t) => {
  fakeSheetTabs(t, { Transactions: [TRANSACTIONS_HEAD, logged] });
  const preview = async (...rest: string[]) => (await previewSpendAdd(["sheet", "spend", "add", "--owner", "owner1", "--card", "card1", ...rest]))!;
  assert.deepEqual(await preview("2026-10-02", "Grab", "499.99"), { needsConfirm: false, summary: "" });
  assert.match((await preview("2026-10-02", "Grab", "500")).summary, /at or above \$500/);
  assert.match((await preview("2026-10-01", "Cold Storage Orchard", "42.10")).summary, /updates existing spend id 12/);
  assert.match((await preview("2026-10-01", "Cold Storage", "42.10")).summary, /near-duplicate rows: id 12/);
  assert.match((await preview("--void", "12", "2026-10-02", "Grab", "5")).summary, /voids spend id 12 \(Cold Storage Orchard/);
  assert.equal(await previewSpendAdd(["sheet", "spend", "add"]), null);
});

test("ev add asks first from $100, for a partial charge without energy, and on an existing row", async (t) => {
  const key = evDedupeKey({ chargeType: "full", chargedOn: "2026-10-01", odometerKm: 100, energyKwh: "60", site: null });
  const row: Record<string, string> = { id: "3", dedupe_key: key, charge_type: "full", charged_on: "2026-10-01" };
  fakeSheetTabs(t, { [EV_TAB]: [[...EV_HEADERS], EV_HEADERS.map((head) => row[head] ?? "")] });
  const preview = async (...rest: string[]) => (await previewEvAdd(["sheet", "ev", "add", ...rest]))!;
  assert.equal((await preview("2026-10-05", "--energy", "60", "--cost", "99.99")).needsConfirm, false);
  assert.match((await preview("2026-10-05", "--energy", "60", "--cost", "100")).summary, /at or above \$100/);
  assert.match((await preview("2026-10-05", "--type", "partial")).summary, /partial charge without --energy/);
  assert.match((await preview("2026-10-01", "--energy", "60", "--odometer", "100")).summary, /updates existing ev id 3/);
});
