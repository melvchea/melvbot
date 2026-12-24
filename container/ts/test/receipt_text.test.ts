import assert from "node:assert/strict";
import test from "node:test";
import { changedWindow, friendlyCliOutput } from "../src/telegram/receipt_text.js";

// Bug: a replaced long line looked identical under Added and Removed.
test("a long replaced line is shown from where it changed", () => {
  const head = "x".repeat(300);
  const [before, after] = changedWindow(`${head} 1.7% cashback`, `${head} 1.5% cashback`, 160);
  assert.match(before, /1\.7%/);
  assert.match(after, /1\.5%/);
});

// Bug: `note rename-slug` replied with its raw flat receipt JSON instead of the message sentence.
test("friendlyCliOutput shows the message of a flat receipt", () => {
  const json = '{"receipt":true,"action":"note rename-slug","verified":true,"message":"Renamed Note slug: a → b"}';
  assert.equal(friendlyCliOutput(json), "Renamed Note slug: a → b");
});

// Bug: a confirmed "delete spend" replied with the raw {"voided": true, "id": …} JSON.
test("friendlyCliOutput words spend void results as plain text", () => {
  assert.equal(friendlyCliOutput('{\n  "voided": true,\n  "id": 1000088\n}'), "Voided entry 1000088.");
  assert.equal(friendlyCliOutput('{"voided":true,"ids":[1,2]}'), "Voided entries 1, 2.");
  assert.equal(
    friendlyCliOutput(
      JSON.stringify({
        voided: [153],
        added: [{ inserted: true, entry: { merchant: "McDonald's", amount: "43.15", spent_on: "2026-12-24" } }],
        added_total: "43.15",
        telegram_totals: "$509.20 to Target $1,000",
      }),
    ),
    "Voided entry 153.\nLogged McDonald's $43.15 (2026-12-24).\n\n$509.20 to Target $1,000",
  );
});
