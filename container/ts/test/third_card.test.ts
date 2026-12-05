import assert from "node:assert/strict";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { parseRulesArgs } from "../src/sheet/cli.js";
import { spendCycle } from "../src/sheet/spend_cycle.js";
import { listSpend } from "../src/sheet/spend_list.js";
import { resolveSpendCardAlias } from "../src/sheet/spend_prose.js";
import { upsertSpend, voidSpend } from "../src/sheet/spend_write.js";
import { setMelvbotEnv } from "./helpers/env.js";
import { stubFetch } from "./helpers/fetch.js";
import { googleHome } from "./helpers/google_home.js";
import { FIXTURE_PROFILE, withProfile } from "./helpers/profile.js";

withProfile(`${FIXTURE_PROFILE}card3 = "CardThree"\n`);

test("third card: names, 27th-26th cycle and its own rules Sheet", () => {
  const card = { owner: "owner1", card: "card3" } as const;
  assert.deepEqual(resolveSpendCardAlias("cardthree spend"), card);
  assert.deepEqual(resolveSpendCardAlias("Alice"), { owner: "owner1", card: "card1" });
  assert.deepEqual(spendCycle(card, "2026-12-05"), { cycleStart: "2026-11-27", cycleEnd: "2026-12-26" });
  assert.deepEqual(parseRulesArgs(["Alice", "CardThree", "target", "500.00"]), { sheet: "owner1b", rest: ["target", "500.00"] });
});

test("third card: add, list and void use the owner1b Sheet and ids above 2,000,000", async () => {
  const home = googleHome();
  appendFileSync(path.join(home.dir, "melvbot.toml"), "");
  const toml = path.join(home.dir, "melvbot.toml");
  writeFileSync(toml, readFileSync(toml, "utf8").replace("[sheets]", '[sheets]\nowner1b_spreadsheet_id = "third"'));
  const restoreDb = setMelvbotEnv({ MELVBOT_DB: path.join(home.dir, "melvbot.db") });
  const tabs: Record<string, string[][]> = {
    Transactions: [["id", "owner", "card", "spent_on", "merchant", "amount", "cycle_start", "cycle_end", "source_ref", "voided_at"]],
    Rules: [["key", "value"], ["target", "500.00"]],
  };
  const stub = stubFetch((url, init) => {
    assert.match(url.pathname, /\/spreadsheets\/third\//);
    const range = decodeURIComponent(/values\/([^?]+)/.exec(url.href)![1]).replace(/'/g, "");
    const [tab, cell] = range.replace(/:append$/, "").split("!");
    const rows = tabs[tab!]!;
    if (init?.method === "POST") {
      rows.push(JSON.parse(String(init.body)).values[0]);
    } else if (init?.method === "PUT") {
      rows[Number(cell!.slice(1)) - 1] = JSON.parse(String(init.body)).values[0];
    }
    return { ok: true, status: 200, json: async () => ({ values: rows }) } as Response;
  });
  const card = { owner: "owner1", card: "card3" };
  try {
    const added = await upsertSpend({ ...card, spentOn: "2026-12-05", merchant: "Decathlon", amount: "179.40" });
    assert.equal(added.entry.id, 2_000_001);
    const listed = await listSpend({ ...card, cycleDate: "2026-12-05" });
    assert.deepEqual([listed.total, listed.headroom], ["179.40", "320.60"]);
    await voidSpend(added.entry.id);
    assert.equal((await listSpend({ ...card, cycleDate: "2026-12-05" })).total, "0.00");
  } finally {
    stub.restore();
    restoreDb();
    home.restore();
  }
});
