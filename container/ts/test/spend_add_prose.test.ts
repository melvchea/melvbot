import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { parseSpendOps } from "../src/sheet/spend_prose.js";
import type { SpendCard } from "../src/sheet/spend_cycle.js";
import { guessSpendCard, recordChange } from "../src/memory/change_log.js";
import { tempDbPath } from "./helpers/temp.js";
import { dispatchProseIntercept } from "../src/telegram/prose_intercept.js";
import { handleProseCallback } from "../src/telegram/prose_callback_handler.js";
import { mockApi } from "./helpers/telegram_api.js";
import { FIXTURE_PROFILE, withProfile } from "./helpers/profile.js";

withProfile(FIXTURE_PROFILE);

const NOW = new Date("2026-10-03T04:00:00Z");
type Sent = { text: string; extra?: { reply_markup?: { inline_keyboard: { callback_data: string }[][] } } };
const msg = { message_id: 1, chat: { id: 42 }, from: { id: 7 } };

test("spend add writes with the chat key and replies with totals", async () => {
  const sent: Sent[] = [];
  const calls: { argv: string[]; chatKey: string }[] = [];
  const handled = await dispatchProseIntercept(mockApi({ sent }) as never, msg as never, "store these under bob\n1 Oct Grab 21.10\n1 Oct Grab 16.70", {
    spendAdd: {
      preview: async () => ({ needsConfirm: false, summary: "" }),
      run: async (argv, chatKey) => {
        calls.push({ argv, chatKey });
        return JSON.stringify({ inserted: calls.length === 1, near_duplicates: [] });
      },
      totals: async () => "Met Target $800",
    },
  });
  assert.equal(handled, true);
  assert.equal(calls[0].chatKey, "telegram:42");
  assert.deepEqual(calls[0].argv, ["sheet", "spend", "add", "--owner", "owner2", "--card", "card2", "2026-10-01", "Grab", "21.10"]);
  assert.equal(sent[0].text, "Logged Grab $21.10 → Bob CardTwo (1 Oct)\nAlready logged Grab $16.70 → Bob CardTwo (1 Oct)\n\nMet Target $800");
});

test("a message that is not a spend line is not intercepted or added", async () => {
  const sent: Sent[] = [];
  const calls: string[][] = [];
  const handled = await dispatchProseIntercept(mockApi({ sent }) as never, msg as never, "store these under bob\n1 Oct Grab 21.10\nnot a line", {
    spendAdd: {
      preview: async () => ({ needsConfirm: false, summary: "" }),
      run: async (argv) => (calls.push(argv), JSON.stringify({ inserted: true, near_duplicates: [] })),
      totals: async () => "",
    },
  });
  assert.equal(handled, false);
  assert.equal(calls.length, 0);
  assert.equal(sent.length, 0);
});

test("spend add needing confirm stores an offer; Confirm writes, Cancel does not", async () => {
  const written: string[][] = [];
  const spendAdd = {
    preview: async () => ({ needsConfirm: true, summary: "Log?\n\nNeeds confirm because:\n- amount $600.00 is at or above $500" }),
    run: async (argv: string[]) => {
      written.push(argv);
      return JSON.stringify({ inserted: true });
    },
    totals: async () => "T",
  };
  for (const choice of ["yes", "cancel"]) {
    const sent: Sent[] = [];
    await dispatchProseIntercept(mockApi({ sent }) as never, msg as never, "store bob Rolex 600 today", { spendAdd });
    assert.match(sent[0].text, /Needs confirm because/);
    assert.equal(written.length, choice === "yes" ? 0 : 1);
    const keyboard = sent[0].extra?.reply_markup?.inline_keyboard[0] ?? [];
    const data = keyboard.map((b) => b.callback_data).find((d) => d.endsWith(`:${choice}`)) as string;
    assert.match(data, /^pi:sa:/);
    const edits: string[] = [];
    await handleProseCallback(mockApi({ edits }) as never, { id: "1", data, from: { id: 7 }, message: { chat: { id: 42 }, message_id: 9 } } as never, { spendAdd });
    if (choice === "yes") {
      assert.equal(written.length, 1);
      assert.equal(written[0][9], "600");
      assert.match(edits[0], /^Logged Rolex \$600 → Bob CardTwo/);
    } else {
      assert.equal(written.length, 1);
      assert.equal(edits[0], "Cancelled.");
    }
  }
});

test("spend ops: delete by merchant and amount and '. '-joined ops are intercepted; bare prose is not", () => {
  const ops = parseSpendOps("for CardOne, delete 3 Oct FairPrice $6.79. add 3 Oct NTUC $1.77", NOW);
  assert.deepEqual(ops?.map((op) => op.kind), ["delete", "add"]);
  assert.equal(ops?.[0].kind === "delete" && ops[0].target, "FairPrice $6.79");
  const trailing = parseSpendOps("for CardOne, remove NTUC $110.38 26 Sep. add NTUC $110.38 27 Sep", NOW);
  assert.equal(trailing?.[0].kind === "delete" && trailing[0].target, "NTUC $110.38");
  assert.equal(parseSpendOps("delete the old meeting notes", NOW), null);
  assert.equal(parseSpendOps("remove $5 from my wishlist", NOW), null);
});

test("spend ops: date-first multi-item lines parse; questions and prose are left to Claude", () => {
  const ops = parseSpendOps("add 4 Oct Shopee $32.19 Vending $2 Vending $2", NOW);
  assert.deepEqual(ops?.[0].kind === "add" && ops[0].entries.map((e) => `${e.spentOn} ${e.merchant} ${e.amount}`), ["2026-10-04 Shopee 32.19", "2026-10-04 Vending 2", "2026-10-04 Vending 2"]);
  const update = parseSpendOps("update alice cardone spend today Vending $2 Vending2 $2.50 Vending3 $2", NOW);
  assert.deepEqual(update?.map((op) => op.kind === "add" && op.entries.map((e) => e.merchant)), [["Vending", "Vending2", "Vending3"]]);
  assert.equal((parseSpendOps("update the pay $5", NOW)?.[0] as { noCard?: string } | undefined)?.noCard, "claude"); // no card named: left to Claude
  assert.equal(parseSpendOps("Where is the nearest MRT", NOW), null);
  assert.equal(parseSpendOps("I paid $5 for lunch", NOW), null);
  assert.equal(parseSpendOps("amend the doc to be shorter", NOW), null);
});

/** Deps that record writes against two logged CardOne rows; the clock is fixed so "4 Oct" always means 2026. */
function spendChat(t: TestContext, chatId: number) {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const sent: Sent[] = [];
  const edits: string[] = [];
  const written: string[][] = [];
  const rows = [
    { id: "12", merchant: "KFC $11.55 and Shopee", amount: "17.28", spent_on: "2026-10-05", voided_at: null },
    { id: "13", merchant: "Grab", amount: "5", spent_on: "2026-10-05", voided_at: null },
  ];
  const spendAdd = {
    preview: async () => ({ needsConfirm: false, summary: "" }),
    run: async (argv: string[]) => {
      written.push(argv);
      return JSON.stringify({ inserted: true });
    },
    totals: async () => "",
    rows: async () => rows as never,
  };
  const chat = { message_id: 1, chat: { id: chatId }, from: { id: 7 } };
  const say = (text: string, guess: SpendCard | null = null) => dispatchProseIntercept(mockApi({ sent }) as never, chat as never, text, { spendAdd, guessSpendCard: () => guess });
  const tapYes = async (message: Sent) => {
    const data = message.extra?.reply_markup?.inline_keyboard[0].find((b) => b.callback_data.endsWith(":yes"))?.callback_data as string;
    await handleProseCallback(mockApi({ edits }) as never, { id: "1", data, from: { id: 7 }, message: { chat: { id: chatId }, message_id: 9 } } as never, { spendAdd });
  };
  return { sent, edits, written, say, tapYes };
}

test("a bare spend line asks for the card until one was named in the chat", async (t) => {
  const { sent, written, say } = spendChat(t, 77);
  await say("Vending $2 4 Oct");
  assert.equal(sent[0].text, "Name CardTwo or CardOne.");
  await say("add CardOne Grab $5");
  await say("Vending $2 4 Oct");
  assert.deepEqual(written[1], ["sheet", "spend", "add", "--owner", "owner1", "--card", "card1", "2026-10-04", "Vending", "2"]);
});

test("an unnamed card is guessed from spend history and writes only after Confirm", async (t) => {
  const { sent, written, say, tapYes } = spendChat(t, 79);
  await say("Vending $2 4 Oct", { owner: "owner1", card: "card1" });
  assert.match(sent[0].text, /^Log to .*\?\n- .*Vending[\s\S]*picked from your spend history/);
  assert.equal(written.length, 0);
  await tapYes(sent[0]);
  assert.deepEqual(written[0], ["sheet", "spend", "add", "--owner", "owner1", "--card", "card1", "2026-10-04", "Vending", "2"]);
});

test("guessSpendCard prefers the card a merchant was last logged on, else the last card used", () => {
  const dbPath = tempDbPath();
  assert.equal(guessSpendCard(["Hamasushi"], dbPath), null);
  const add = (card: string, merchant: string) => recordChange({ action: "spend add", target: `owner1/${card}`, before: null, after: { owner: "owner1", card, merchant }, dbPath });
  add("card4", "Hamasushi");
  add("card1", "Grab");
  assert.deepEqual(guessSpendCard(["hamasushi"], dbPath), { owner: "owner1", card: "card4" });
  assert.deepEqual(guessSpendCard(["NewShop"], dbPath), { owner: "owner1", card: "card1" });
});

test("Another on a guessed card lists the other cards; tapping one logs there", async (t) => {
  const { sent, written, say } = spendChat(t, 80);
  await say("Vending $2 4 Oct", { owner: "owner1", card: "card1" });
  const row = (sent[0].extra?.reply_markup?.inline_keyboard[0] ?? []) as { text?: string; callback_data: string }[];
  assert.deepEqual(row.map((b) => b.text), ["Yes", "No", "Another"]);
  let markup: { inline_keyboard: { text: string; callback_data: string }[][] } | undefined;
  const api = {
    ...mockApi(),
    editMessageText: async (_c: number, _m: number, _t: string, extra?: { reply_markup?: typeof markup }) => {
      markup = extra?.reply_markup;
      return null;
    },
  };
  const tap = (data: string) => handleProseCallback(api as never, { id: "1", data, from: { id: 7 }, message: { chat: { id: 80 }, message_id: 9 } } as never, { spendAdd: { preview: async () => ({ needsConfirm: false, summary: "" }), run: async (argv: string[]) => {
          written.push(argv);
          return JSON.stringify({ inserted: true });
        }, totals: async () => "" } });
  await tap(row[2].callback_data);
  const cardTwo = markup?.inline_keyboard.find((r) => r[0].text === "Bob CardTwo")?.[0].callback_data;
  assert.ok(cardTwo, "CardTwo is offered");
  assert.ok(!markup?.inline_keyboard.some((r) => r[0].text.endsWith("CardOne")), "the guessed card is not offered again");
  await tap(cardTwo);
  assert.deepEqual(written[0], ["sheet", "spend", "add", "--owner", "owner2", "--card", "card2", "2026-10-04", "Vending", "2"]);
});

test("amend then add in one message share the card; the rename writes only after Confirm", async (t) => {
  const { sent, edits, written, say, tapYes } = spendChat(t, 78);
  await say("for CardOne, amend KFC $11.55 and Shopee to be Shopee  add KFC $11.55 on 5 Oct");
  assert.match(sent[0].text, /^Rename 1 row\(s\) in Alice CardOne to "Shopee"\?/);
  assert.match(sent[1].text, /^Logged KFC \$11.55 → Alice CardOne \(5 Oct\)/);
  assert.equal(written.length, 1);
  await tapYes(sent[0]);
  assert.deepEqual(written[1], ["sheet", "spend", "add", "--owner", "owner1", "--card", "card1", "--void", "12", "2026-10-05", "Shopee", "17.28"]);
  assert.equal(edits[0], "Renamed 1 row(s).");
});

test("delete by name voids the row only after Confirm", async (t) => {
  const { sent, written, say, tapYes } = spendChat(t, 79);
  await say("delete 'KFC $11.55 and Shopee' line item from CardOne spend");
  assert.match(sent[0].text, /^Delete 1 row\(s\) from Alice CardOne\?/);
  assert.equal(written.length, 0);
  await tapYes(sent[0]);
  assert.deepEqual(written, [["sheet", "spend", "void", "12"]]);
});

test("delete with no matching row says so without calling Claude", async (t) => {
  const { sent, written, say } = spendChat(t, 80);
  await say("delete 'Nope' line item from CardOne spend");
  assert.equal(sent[0].text, "No matching row in Alice CardOne.");
  assert.equal(written.length, 0);
});
