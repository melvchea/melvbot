import assert from "node:assert/strict";
import test from "node:test";
import { writeFileSync } from "node:fs";
import path from "node:path";

import {
  appendNoteHistory,
  autoHistoryLine,
  assertHouseRulesSize,
  overwriteGuardError,
  pruneBodyBefore,
  replaceNoteSection,
  resolveDescribeUseWhen,
} from "../src/note/notes.js";
import { listNoteIndexes, trashDriveFile } from "../src/note/notes_google.js";
import { setMelvbotEnv } from "./helpers/env.js";
import { jsonResponse, stubFetch } from "./helpers/fetch.js";
import { tempDir } from "./helpers/temp.js";

test("a History line the caller already dated keeps one date, and another date survives", () => {
  assert.equal(autoHistoryLine("2026-12-05", "2026-12-05 (user): card is hers"), "- 2026-12-05 (auto) (user): card is hers");
  assert.equal(autoHistoryLine("2026-12-05", "2026-10-08 chose model X"), "- 2026-12-05 (auto) 2026-10-08 chose model X");
});

test("appendNoteHistory refuses about-me and house-rules before touching the network", async () => {
  await assert.rejects(() => appendNoteHistory("about-me", "some fact"), /refuses about-me/);
  await assert.rejects(() => appendNoteHistory("house-rules", "some rule"), /refuses house-rules/);
});

test("house-rules write over 1600 chars is refused when it grows the body, allowed when it shrinks or keeps the length", () => {
  assert.throws(() => assertHouseRulesSize("house-rules", "x".repeat(1601), "x".repeat(1500)), /house-rules is 1601\/2000 chars; merge or prune/);
  assert.doesNotThrow(() => assertHouseRulesSize("house-rules", "x".repeat(1700), "x".repeat(1800)));
  assert.doesNotThrow(() => assertHouseRulesSize("house-rules", "x".repeat(1601), "x".repeat(1601)));
});

test("replaceNoteSection rejects a bad slug or a heading that is not one ## line", async () => {
  await assert.rejects(() => replaceNoteSection("Bad Slug", "## Rules", "x", "rev"), /lowercase hyphenated/);
  await assert.rejects(() => replaceNoteSection("ok-slug", "Rules", "x", "rev"), /single "## Title" line/);
});

test("overwrite guard skips a Doc this call just created but refuses an already-pinned slug without a revision", () => {
  // new slug: addNote passes no existing record (Doc just created) -> no refusal
  assert.equal(overwriteGuardError("new-note", undefined, {}), null);
  // pinned slug without --expect-rev -> refused with the re-read instruction; with it -> allowed
  assert.match(overwriteGuardError("old-note", "rev1", {}) ?? "", /already exists.*re-read the note \(note get\) and retry/);
  assert.equal(overwriteGuardError("old-note", "rev1", { expectRevisionId: "rev1" }), null);
});

test("a tag-only describe keeps the current use_when instead of overwriting it", () => {
  assert.equal(resolveDescribeUseWhen(undefined, ["time-sensitive"], "Use when comparing phones."), "Use when comparing phones.");
  assert.equal(resolveDescribeUseWhen("New text", ["x"], "old"), "New text");
  assert.throws(() => resolveDescribeUseWhen(undefined, [], "old"), /use_when must not be empty/);
});

test("note delete trashes the Doc via PATCH trashed, never a permanent Drive DELETE", async () => {
  const dir = tempDir("note-trash-");
  writeFileSync(path.join(dir, "google_token.json"), JSON.stringify({ token: "t" }));
  const restoreEnv = setMelvbotEnv({ MELVBOT_GOOGLE_HOME: dir });
  const stub = stubFetch(() => jsonResponse({}));
  try {
    await trashDriveFile("doc1");
    assert.deepEqual(
      stub.calls.map((call) => [call.init?.method, call.url.pathname, call.init?.body]),
      [["PATCH", "/drive/v3/files/doc1", JSON.stringify({ trashed: true })]],
    );
  } finally {
    stub.restore();
    restoreEnv();
  }
});

test("one missing note Doc is skipped instead of failing the whole note index", async () => {
  const dir = tempDir("note-missing-");
  writeFileSync(path.join(dir, "google_token.json"), JSON.stringify({ token: "t" }));
  const restoreEnv = setMelvbotEnv({ MELVBOT_GOOGLE_HOME: dir });
  const stub = stubFetch((url) =>
    url.pathname.endsWith("/gone") ? jsonResponse({ error: { message: "File not found: gone." } }, 404) : jsonResponse({ name: "Kept" }),
  );
  const warn = console.warn;
  console.warn = () => {};
  try {
    const indexes = await listNoteIndexes({ lost: "gone", kept: "doc1" }, null);
    assert.deepEqual(indexes.map((note) => note.slug), ["kept"]);
  } finally {
    console.warn = warn;
    stub.restore();
    restoreEnv();
  }
});

test("pruneBodyBefore drops dated items older than the cutoff and keeps undated text, headings and newer items", () => {
  const body = [
    "Plan intro",
    "## 3 Sep 2026",
    "old detail",
    "- 3 Oct: topped up",
    "## CURRENT STATUS",
    "undated status",
    "30 Oct 2026 renewed",
    "kept detail",
    "5 Nov: next",
  ].join("\n");
  const pruned = pruneBodyBefore(body, "2026-10-30");
  assert.equal(pruned.removed, 2);
  assert.equal(pruned.body, ["Plan intro", "## CURRENT STATUS", "undated status", "30 Oct 2026 renewed", "kept detail", "5 Nov: next"].join("\n"));
  assert.equal(pruneBodyBefore("no dates here", "2026-10-30").removed, 0);
  assert.throws(() => pruneBodyBefore(body, "30 Oct"), /YYYY-MM-DD/);
});
