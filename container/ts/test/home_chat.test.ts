import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isHomeChat } from "../src/telegram/home_chat.js";

describe("isHomeChat", () => {
  it("accepts only the configured private chat", () => {
    assert.equal(isHomeChat(42, { TELEGRAM_CHAT_ID: "42" }), true);
    assert.equal(isHomeChat(43, { TELEGRAM_CHAT_ID: "42" }), false);
  });

  it("fails closed for a group id", () => {
    assert.equal(isHomeChat(-100123, { TELEGRAM_CHAT_ID: "-100123" }), false);
  });
});
