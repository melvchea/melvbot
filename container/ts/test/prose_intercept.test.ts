import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { tempDir } from "./helpers/temp.js";
import { mockApi, type Sent } from "./helpers/telegram_api.js";
import { INSTANT_PHRASES } from "../src/telegram/commands.js";
import { dispatchProseIntercept, wouldDispatchProseIntercept } from "../src/telegram/prose_intercept.js";

function seedToml(root: string): string {
  const tomlPath = path.join(root, "melvbot.toml");
  writeFileSync(
    tomlPath,
    `[sheets]
owner1_spreadsheet_id = "sheet-m"
owner2_spreadsheet_id = "sheet-c"
ev_spreadsheet_id = "sheet-b"

[notes]
`,
  );
  return tomlPath;
}

test("polite filler and word order do not defeat an intercept; explain-style questions still reach Claude", async () => {
  for (const text of ["could you ocr this", "list notes pls", "set weather fukui"]) {
    assert.equal(await wouldDispatchProseIntercept(text), true, text);
  }
  for (const text of ["can you explain the weather in Tokyo?", "please", "hey there", "thanks"]) {
    assert.equal(await wouldDispatchProseIntercept(text), false, text);
  }
});

test(",help lists only phrases that are answered without a model", async () => {
  const listed = ["weather", "weather in Tokyo", "ocr this", "list notes", "list sheets", "show spend", "show ev charges"];
  for (const text of listed) {
    assert.equal(await wouldDispatchProseIntercept(text), true, text);
  }
  assert.doesNotMatch(INSTANT_PHRASES.join(" "), /calendar|tasks|reminders|video|undo|rename|delete|combine|link/);
});

test("an intercepted exchange is handed to the next Claude turn once, so follow-ups keep context", async () => {
  const { takeInterceptContext } = await import("../src/telegram/intercept_context.js");
  const sent: Sent[] = [];
  const api = mockApi({ sent });
  const other = { message_id: 2, chat: { id: 43 }, from: { id: 7 } };
  process.env.MELVBOT_TOML = seedToml(tempDir("melvbot-prose-context-"));
  await dispatchProseIntercept(api as never, other as never, "list notes", {});
  assert.equal(sent[0].text, "No Notes.");
  assert.match(takeInterceptContext("telegram:43"), /User: list notes\nBot \(instant reply\): .*No Notes/s);
  assert.equal(takeInterceptContext("telegram:43"), "");
});
