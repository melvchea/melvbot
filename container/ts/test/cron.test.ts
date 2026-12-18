import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { latestSlotToday, slotKey, todaysSlots } from "../src/cron/due.js";
import { createReminderTasks, runCronOnce } from "../src/cron/run_once.js";
import { taskLinkEntities } from "../src/reminders/format.js";
import { cronDb } from "./helpers/cron_db.js";
import { setMelvbotEnv } from "./helpers/env.js";

test("cron slots honor SGT schedule and slot keys", () => {
  const now = new Date("2026-09-20T14:00:00+08:00");
  const slots = todaysSlots("0 13 * * *", now);
  assert.equal(slots.length, 1);
  assert.equal(slotKey(slots[0]), "2026-09-20T13:00+08:00");
  assert.equal(latestSlotToday("0 13 * * *", now)?.getTime(), slots[0].getTime());
  assert.equal(todaysSlots("triggered", now).length, 0);
});

test("a failed run releases its slot so the systemd retry can claim it", async (t) => {
  const { configDir, dbPath } = cronDb({ id: "maintfail", kind: "maint_report", schedule: "0 0 * * *" });
  t.after(setMelvbotEnv({ MELVBOT_CONFIG_DIR: configDir }));
  await assert.rejects(() => runCronOnce("maintfail"), /requires a script/);
  const read = new DatabaseSync(dbPath, { readOnly: true });
  t.after(() => read.close());
  const row = read.prepare("SELECT COUNT(*) AS n FROM cron_run_slots WHERE job_id=?").get("maintfail") as { n: number };
  assert.equal(row.n, 0);
});

test("reminder bullets become Tasks due today unless an open one already exists", async () => {
  const created: { title: string; due?: string }[] = [];
  const text = "Weekly Reminder Sat 31 Oct 07:05\n\n• Book basketball\n• Charge car this evening";
  const { allDone, tasks } = await createReminderTasks(text, new Date("2026-10-31T07:05:00+08:00"), {
    search: async (q) => (q === "Book basketball" ? [{ id: "1", title: q, status: "needsAction", due: "2026-10-31T00:00:00.000Z", completed: "", notes: "", webViewLink: "https://tasks.google.com/task/1" }] : []),
    create: async (task) => {
      created.push(task);
      return { status: "created", id: "2", title: task.title, webViewLink: "https://tasks.google.com/task/2" };
    },
  });
  assert.deepEqual(created, [{ title: "Charge car this evening", due: "2026-10-31" }]);
  assert.equal(allDone, true);
  assert.deepEqual(
    taskLinkEntities(text, tasks).map((e) => [text.slice(e.offset, e.offset + e.length), e.url]),
    [
      ["Book basketball", "https://tasks.google.com/task/1"],
      ["Charge car this evening", "https://tasks.google.com/task/2"],
    ],
  );
});
