import assert from "node:assert/strict";
import test from "node:test";
import {
  markNudgeDone,
  shouldShowNudge,
} from "../../src/nudges/store.js";
import { tempDbPath } from "../helpers/temp.js";

test("Done hides a nudge for that period only", () => {
  const db = tempDbPath();
  const now = new Date("2026-09-15T10:00:00Z");
  markNudgeDone("headroom:owner1", "2026-09-01", now, db);
  assert.equal(shouldShowNudge("headroom:owner1", "2026-09-01", now, db), false);
  assert.equal(shouldShowNudge("headroom:owner1", "2026-10-01", now, db), true);
});
