import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_RETRY_AFTER_S,
  RetryAfter,
  SEND_PRIORITY,
  TelegramOutbox,
} from "../src/telegram/outbox.js";

/** An outbox on a fake clock, and one send of `execute` through it. */
async function send(execute: () => Promise<string>) {
  const clock = { now: 0 };
  const sleep = async (seconds: number) => {
    clock.now += Math.max(0, seconds);
  };
  const outbox = new TelegramOutbox({ clock: () => clock.now, sleep });
  const result = await outbox.enqueue("send:1:hi", { execute, priority: SEND_PRIORITY, queuedAt: 0, chatId: 1 });
  await outbox.close();
  return { result, waited: clock.now };
}

test("outbox waits retry_after then retries a short 429", async () => {
  let attempts = 0;
  const { result, waited } = await send(async () => {
    attempts += 1;
    if (attempts === 1) {
      throw new RetryAfter(3);
    }
    return "ok";
  });
  assert.equal(result, "ok");
  assert.equal(attempts, 2);
  assert.ok(waited >= 3);
});

test("outbox drops a flood-limited send past the retry cap and returns null", async () => {
  const { result } = await send(async () => {
    throw new RetryAfter(MAX_RETRY_AFTER_S + 1);
  });
  assert.equal(result, null);
});
