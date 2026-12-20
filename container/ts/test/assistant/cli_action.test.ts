import assert from "node:assert/strict";
import { test } from "node:test";

import { tempDbPath } from "../helpers/temp.js";

process.env.MELVBOT_ASSISTANT_CONVERSATION_DB = tempDbPath();

import { actionRequiresConfirm } from "../../src/assistant/confirm.js";
import { cliAction, newMcpTurnState, rememberUrls, runMelvbotCliInner, stageShrinkError, webBlocked, webFetchUrlRefusal } from "../../src/assistant/custom_tools.js";
import { isGuardedWriteAction } from "../../src/assistant/write_guard.js";

test("google and sheet writes use the full verb for confirm and the injection guard", () => {
  const tasksDelete = cliAction(["google", "tasks", "delete", "abc"]);
  assert.equal(tasksDelete, "google tasks delete");
  assert.equal(isGuardedWriteAction(tasksDelete ?? ""), true);

  const tasksCreate = cliAction(["google", "tasks", "create", "Call clinic"]);
  assert.equal(tasksCreate, "google tasks create");
  assert.equal(actionRequiresConfirm(tasksCreate ?? ""), false);
  assert.equal(isGuardedWriteAction(tasksCreate ?? ""), true);

  assert.equal(cliAction(["sheet", "spend", "void", "1"]), "sheet spend void");
  assert.equal(cliAction(["cron", "delete", "job"]), "cron delete");
});

test("every delete, void and rule change needs Confirm, from the argv the model sends", () => {
  for (const argv of [
    ["note", "delete", "trip"],
    ["note", "rename-slug", "trip", "kyoto"],
    ["sheet", "spend", "void", "1"],
    ["sheet", "ev", "void", "1"],
    ["sheet", "rules", "set", "owner1", "target", "1.00"],
    ["sheet", "rules", "delete", "owner1", "notes"],
    ["cron", "delete", "job"],
    ["google", "tasks", "delete", "abc"],
    ["google", "calendar", "delete", "abc"],
  ]) {
    assert.equal(actionRequiresConfirm(cliAction(argv) ?? ""), true, argv.join(" "));
  }
});

test("telegram sheet create only queues a Confirm and never creates; cron is refused", async () => {
  const argv = ["sheet", "create", "Alt scenario", "--note", "bank-save", "--tab", "Spend:Category,Amount"];
  const state = newMcpTurnState("telegram", "chat-1", "create a new sheet", false);
  const result = await runMelvbotCliInner({ args: argv }, state);
  assert.match(result.content[0].text, /needs confirmation/);
  assert.match(state.pendingConfirmation?.summary ?? "", /Alt scenario[\s\S]*Spend \(Category, Amount\)[\s\S]*bank-save/);
  const cron = await runMelvbotCliInner({ args: argv }, newMcpTurnState("cron", null, "", false));
  assert.equal(cron.isError, true);
});

test("telegram sheet pin only queues a Confirm naming the slot; cron is refused", async () => {
  const argv = ["sheet", "pin", "ev", "--spreadsheet-id", "abc123"];
  const state = newMcpTurnState("telegram", "chat-1", "pin this sheet", false);
  const result = await runMelvbotCliInner({ args: argv }, state);
  assert.match(result.content[0].text, /needs confirmation/);
  assert.match(state.pendingConfirmation?.summary ?? "", /sheet pin ev --spreadsheet-id abc123/);
  const cron = await runMelvbotCliInner({ args: argv }, newMcpTurnState("cron", null, "", false));
  assert.equal(cron.isError, true);
});

test("DCA cron turn refuses web tools; normal turns keep them", async () => {
  const blocked = await webBlocked(newMcpTurnState("cron", null, "", false, true));
  assert.equal(blocked?.isError, true);
  assert.equal(webBlocked(newMcpTurnState("cron", null, "", false)), null);
});

test("an offered note write (stage: true) leaves a pending confirmation that a bare yes can consume without Claude", async () => {
  const { consumeConfirmation, latestPendingConfirmationCode } = await import("../../src/assistant/confirm.js");
  const argv = ["note", "append-history", "tv-buy", "2026-10-08 chose model X"];
  const state = newMcpTurnState("telegram", "telegram:77", "yes add it", false);
  const result = await runMelvbotCliInner({ args: argv, stage: true }, state);
  assert.match(result.content[0].text, /needs confirmation/);
  const code = latestPendingConfirmationCode("telegram:77");
  assert.equal(code, state.pendingConfirmation?.code);
  assert.deepEqual((consumeConfirmation(code ?? "") as { payload: unknown } | null)?.payload, { args: argv });
});

test("staging a write the size guard would block returns guidance; --allow-shrink or a small edit passes", () => {
  const old = `## Plan\nkeep\n\n## History\n${"- line\n".repeat(300)}`;
  const section = ["note", "replace-section", "dca", "## History", "- one", "--expect-rev", "r1"];
  assert.match(stageShrinkError("note replace-section", section, old) ?? "", /--allow-shrink/);
  assert.equal(stageShrinkError("note replace-section", [...section, "--allow-shrink"], old), null);
  assert.equal(stageShrinkError("note replace-section", ["note", "replace-section", "dca", "## Plan", "new", "--expect-rev", "r1"], old), null);
  assert.equal(stageShrinkError("note add", ["note", "add", "house-rules", "--body", "x"], old), null);
});

test("note add --allow-shrink is refused unstaged and stages a Confirm when staged", async () => {
  const argv = ["note", "add", "dca", "--title", "DCA", "--body", "short", "--expect-rev", "r1", "--allow-shrink"];
  const direct = await runMelvbotCliInner({ args: argv }, newMcpTurnState("telegram", "telegram:78", "clean up", false));
  assert.equal(direct.isError, true);
  assert.match(direct.content[0].text, /stage: true/);
  const state = newMcpTurnState("telegram", "telegram:78", "clean up", false);
  const staged = await runMelvbotCliInner({ args: argv, stage: true }, state);
  assert.match(staged.content[0].text, /needs confirmation/);
  assert.match(state.pendingConfirmation?.summary ?? "", /Replace the whole note dca/);
  const section = ["note", "replace-section", "dca", "## History", "- x", "--expect-rev", "r1", "--allow-shrink"];
  const directSection = await runMelvbotCliInner({ args: section }, newMcpTurnState("telegram", "telegram:78", "clean up", false));
  assert.equal(directSection.isError, true);
  assert.match(directSection.content[0].text, /stage: true/);
});

// Bug class: after web content was read, a model-built URL could carry Note text out in its query.
test("web_fetch after untrusted content opens only URLs seen this turn", () => {
  const state = newMcpTurnState("telegram", "chat-1", "check https://a.example/page.", false);
  assert.equal(webFetchUrlRefusal(state, ["https://evil.example/?d=secret"]), null, "no untrusted content yet");
  state.untrustedContentSeen = true;
  assert.equal(webFetchUrlRefusal(state, ["https://a.example/page#top"]), null, "user's URL, fragment and trailing dot ignored");
  assert.match(webFetchUrlRefusal(state, ["https://evil.example/?d=secret"]) ?? "", /refused.*evil\.example/);
  rememberUrls(state, "1. Hit\n   https://b.example/x?y=1\n");
  assert.equal(webFetchUrlRefusal(state, ["https://b.example/x?y=1"]), null, "a search hit is allowed");
  assert.match(webFetchUrlRefusal(state, ["https://b.example/x?y=1&d=secret"]) ?? "", /refused/, "an altered URL is not");
  const prefetched = newMcpTurnState("telegram", "chat-1", "reviews?", true, false, "<untrusted>https://c.example/r</untrusted>");
  assert.equal(webFetchUrlRefusal(prefetched, ["https://c.example/r"]), null, "a prefetched hit is allowed");
});
