import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";

import { BACKUP_KEEP, backupRestoreReport, runBackup } from "../src/cron/backup.js";
import { stubFetch, type FetchHandler } from "./helpers/fetch.js";
import { googleHome } from "./helpers/google_home.js";

/** A Google home with one note, fetch routed through `handler`; both undone when the test ends. */
function backupHome(t: TestContext, handler: FetchHandler) {
  const home = googleHome({ notes: { house: "doc-n" } });
  const stub = stubFetch(handler);
  t.after(stub.restore);
  t.after(home.restore);
  return { home: home.dir, root: path.join(home.dir, "backups"), calls: stub.calls };
}

const oneTab = (title = "Tab", values = [["x"]]) => new Response(JSON.stringify({ sheets: [{ properties: { title } }], values }));

test("weekly backup writes notes and one CSV per spreadsheet tab into the dated folder and keeps the newest 8", async (t) => {
  const tabsById: Record<string, string[]> = { m: ["Transactions", "Rules"], c: ["Tab"], b: ["Tab"] };
  const { home, calls } = backupHome(t, (url) => {
    if (url.hostname === "www.googleapis.com") {
      return new Response("exported");
    }
    const id = url.pathname.split("/")[3];
    if (url.pathname.includes("/values/")) {
      return new Response(JSON.stringify({ values: [["h1", "h2"], ["a,b", "c"]] }));
    }
    return new Response(JSON.stringify({ sheets: tabsById[id].map((title) => ({ properties: { title } })) }));
  });
  const root = path.join(home, ".melvbot", "backups");
  for (let day = 1; day <= 9; day += 1) {
    mkdirSync(path.join(root, `2026-10-0${day}`), { recursive: true });
  }
  assert.equal(await runBackup(new Date("2026-10-11T04:00:00Z"), root), null);
  const day = readdirSync(root).sort().at(-1);
  assert.equal(day, "2026-10-11");
  assert.deepEqual(readdirSync(path.join(root, day!, "sheets")).sort(), ["ev_Tab.csv", "owner1_Rules.csv", "owner1_Transactions.csv", "owner2_Tab.csv"]);
  assert.equal(readFileSync(path.join(root, day!, "sheets", "owner1_Rules.csv"), "utf8"), 'h1,h2\n"a,b",c\n');
  assert.equal(readFileSync(path.join(root, day!, "notes", "house.md"), "utf8"), "exported");
  assert.equal(readdirSync(root).length, BACKUP_KEEP);
  assert.equal(calls.filter((call) => call.url.hostname === "www.googleapis.com").length, 1);
});

test("weekly backup returns a titled failure line when one export fails and still writes the rest", async (t) => {
  const { root } = backupHome(t, (url) => {
    if (url.pathname.includes("doc-n")) {
      return new Response("", { status: 500 });
    }
    return oneTab();
  });
  const failure = await runBackup(new Date("2026-10-11T04:00:00Z"), root);
  assert.match(failure ?? "", /^Backup Failed Sun 11 Oct 12:00\n\n1 of 4 exports failed, first error: Google export failed with status 500$/);
  assert.equal(readdirSync(path.join(root, "2026-10-11", "sheets")).length, 3);
});

test("weekly backup retries a timed-out export instead of failing the run", async (t) => {
  let noteCalls = 0;
  const { root } = backupHome(t, (url) => {
    if (url.pathname.includes("doc-n")) {
      noteCalls += 1;
      if (noteCalls === 1) {
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      }
      return new Response("# note\n");
    }
    return oneTab();
  });
  assert.equal(await runBackup(new Date("2026-10-11T04:00:00Z"), root), null);
  assert.equal(noteCalls, 2);
});

test("weekly backup fails an empty note export instead of writing an empty file", async (t) => {
  const { root } = backupHome(t, (url) => {
    if (url.hostname === "www.googleapis.com") {
      return new Response(" \n");
    }
    return oneTab();
  });
  const failure = await runBackup(new Date("2026-10-11T04:00:00Z"), root);
  assert.equal(failure, "Backup Failed Sun 11 Oct 12:00\n\n1 of 4 exports failed, first error: note house exported empty");
  assert.equal(readdirSync(path.join(root, "2026-10-11", "sheets")).length, 3);
  assert.equal(readdirSync(path.join(root, "2026-10-11")).includes("notes"), false);
});

test("backup restore report classifies saved files as same, differs, missing from live or extra in live", async (t) => {
  const { root } = backupHome(t, (url) => {
    if (url.hostname === "www.googleapis.com") {
      return new Response("exported");
    }
    return oneTab("Rules", [["h1", "h2"]]);
  });
  mkdirSync(path.join(root, "2026-10-11", "notes"), { recursive: true });
  mkdirSync(path.join(root, "2026-10-11", "sheets"), { recursive: true });
  writeFileSync(path.join(root, "2026-10-11", "notes", "house.md"), "exported");
  writeFileSync(path.join(root, "2026-10-11", "notes", "gone.md"), "x");
  writeFileSync(path.join(root, "2026-10-11", "sheets", "owner1_Rules.csv"), "old\n");
  writeFileSync(path.join(root, "2026-10-11", "sheets", "owner2_Rules.csv"), "h1,h2\n");
  assert.deepEqual(await backupRestoreReport("2026-10-11", root), {
    day: "2026-10-11",
    same: ["notes/house.md", "sheets/owner2_Rules.csv"],
    differs: ["sheets/owner1_Rules.csv"],
    missingLive: ["notes/gone.md"],
    extraLive: ["sheets/ev_Rules.csv"],
    failures: [],
    shrunk: [],
    fewerRows: [],
  });
});

test("backup alerts when a note lost over half its bytes or a sheet lost rows against the previous dated backup", async (t) => {
  const { root } = backupHome(t, (url) => {
    if (url.hostname === "www.googleapis.com") {
      return new Response("exported");
    }
    return oneTab("Rules", [["h1", "h2"]]);
  });
  mkdirSync(path.join(root, "2026-10-10", "notes"), { recursive: true });
  mkdirSync(path.join(root, "2026-10-10", "sheets"), { recursive: true });
  writeFileSync(path.join(root, "2026-10-10", "notes", "house.md"), "x".repeat(30));
  writeFileSync(path.join(root, "2026-10-10", "sheets", "owner1_Rules.csv"), "h1,h2\na,b\nc,d\n");
  writeFileSync(path.join(root, "2026-10-10", "sheets", "ev_Rules.csv"), "h1,h2\n");
  assert.equal(
    await runBackup(new Date("2026-10-11T04:00:00Z"), root),
    "Backup Alert Sun 11 Oct 12:00\n\nnotes shrunk over 50%: notes/house.md\nsheets with fewer rows: sheets/owner1_Rules.csv",
  );
  const report = await backupRestoreReport("2026-10-11", root);
  assert.deepEqual(report.shrunk, ["notes/house.md"]);
  assert.deepEqual(report.fewerRows, ["sheets/owner1_Rules.csv"]);
});
