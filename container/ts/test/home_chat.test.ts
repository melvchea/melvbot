import assert from "node:assert/strict";
import test from "node:test";

import { isHomeChat } from "../src/telegram/home_chat.js";

test("only the configured private chat is accepted; a group id fails closed", () => {
  assert.equal(isHomeChat(42, { TELEGRAM_CHAT_ID: "42" }), true);
  assert.equal(isHomeChat(43, { TELEGRAM_CHAT_ID: "42" }), false);
  assert.equal(isHomeChat(-100123, { TELEGRAM_CHAT_ID: "-100123" }), false);
});
