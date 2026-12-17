import assert from "node:assert/strict";
import test from "node:test";

import { assertOfferSaveAllowed, buildOfferSaveSummary, mergeSaveSection } from "../../src/assistant/tools.js";
import { confirmBody } from "../../src/telegram/confirm_body.js";

test("a Save offer on a long History still fits one Telegram message, buttons included", () => {
  const body = `## History\n${"- 2026-12-01 (user): an older line\n".repeat(300)}`;
  assert.ok(buildOfferSaveSummary("bank-save", "## History", "new fact", body).length < 200);
  assert.ok(confirmBody("a".repeat(3000), "s".repeat(5000)).length <= 4096);
});

test("an unknown slug is refused", () => {
  assert.throws(() => assertOfferSaveAllowed("no-such-note", "## Current pick", ["phone-buy"]), /unknown note slug/);
});

test("## Rules as a section is refused", () => {
  assert.throws(() => assertOfferSaveAllowed("phone-buy", "## Rules", ["phone-buy"]), /section must be one of/);
});

test("mergeSaveSection appends a bullet to ## Shortlist without touching the rest", () => {
  const body = "## Shortlist\n- Pixel 9\n\n## Rules\n- keep it short\n";
  const merged = mergeSaveSection(body, "## Shortlist", "Pixel 10");
  assert.match(merged, /- Pixel 9\n- Pixel 10\n/);
  assert.match(merged, /## Rules\n- keep it short/);
});

test("mergeSaveSection moves the previous Current pick into History when superseding", () => {
  const body = "## Current pick\nPixel 9\n\n## Rules\nshortlist at most 3\n";
  const merged = mergeSaveSection(body, "## Current pick", "Pixel 10");
  assert.match(merged, /## Current pick\nPixel 10\n/);
  assert.match(merged, /## History\n- \d{4}-\d{2}-\d{2} \(auto\) Picked Pixel 9 → Pixel 10/);
  assert.match(merged, /## Rules\nshortlist at most 3/);
});
