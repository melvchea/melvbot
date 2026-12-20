import assert from "node:assert/strict";
import { utimesSync, writeFileSync } from "node:fs";
import test from "node:test";

import { releaseTurnLock, TURN_LOCK_STALE_MS, tryAcquireTurnLock, turnLockPath, withTurnLockExclusive } from "../src/session/turn_lock.js";
import { nextGetUpdatesOffset, updateOffsetPath, writeLastUpdateId } from "../src/telegram/update_offset.js";
import { setMelvbotEnv } from "./helpers/env.js";
import { tempDir } from "./helpers/temp.js";

test("a held turn lock makes a second turn busy; a stale one is taken over", async (t) => {
  t.after(setMelvbotEnv({ MELVBOT_CONFIG_DIR: tempDir("turn-lock-") }));
  const held = tryAcquireTurnLock()!;
  assert.deepEqual(await withTurnLockExclusive(async () => "ran"), { ok: false, skipped: "turn_busy" });
  const aged = new Date(Date.now() - TURN_LOCK_STALE_MS - 1_000);
  utimesSync(turnLockPath(), aged, aged);
  assert.deepEqual(await withTurnLockExclusive(async () => "ran"), { ok: true, value: "ran" });
  releaseTurnLock(held);
  await assert.rejects(withTurnLockExclusive(async () => Promise.reject(new Error("boom"))), /boom/);
  assert.equal((await withTurnLockExclusive(async () => 1)).ok, true, "a failed turn releases the lock");
});

test("getUpdates resumes after the last handled update; a missing or corrupt file starts fresh", (t) => {
  t.after(setMelvbotEnv({ MELVBOT_CONFIG_DIR: tempDir("offset-") }));
  assert.equal(nextGetUpdatesOffset(), undefined);
  writeLastUpdateId(41);
  assert.equal(nextGetUpdatesOffset(), 42);
  writeFileSync(updateOffsetPath(), '{"last_update_id":');
  assert.equal(nextGetUpdatesOffset(), undefined);
});
