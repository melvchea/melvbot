import { writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";

import { setMelvbotEnv } from "./env.js";
import { jsonResponse, stubFetch } from "./fetch.js";
import { tempDir } from "./temp.js";

export type FakeNote = { slug: string; docId: string; title: string; body: string; revisionId?: string; updatedAt?: string };

function docText(note: FakeNote): string {
  return `title: ${note.title}\ntags: []\ncreated_at: 2026-09-01\nupdated_at: \${note.updatedAt ?? "2026-09-20"}\n\n${note.body}`;
}

/**
 * Fake Drive and Docs APIs over `notes`, pinned in a temp melvbot.toml. The notes are read live, so a test may
 * edit one. Writes are accepted and only recorded in `calls`. Undone when the test ends.
 */
export function fakeNotes(t: TestContext, notes: FakeNote[]) {
  const dir = tempDir("fake-notes-");
  const pinned = notes.map((note) => `"${note.slug}" = "${note.docId}"`).join("\n");
  writeFileSync(path.join(dir, "melvbot.toml"), `[notes]\n${pinned}\n`);
  writeFileSync(path.join(dir, "google_token.json"), JSON.stringify({ token: "t" }));
  const stub = stubFetch((url, init) => {
    if (init?.method && init.method !== "GET") {
      return jsonResponse({});
    }
    const [, api, docId] = /(files|documents)\/([^/?:]+)/.exec(url.href) ?? [];
    const note = notes.find((entry) => entry.docId === docId);
    if (!note) {
      throw new Error(`unexpected fetch: ${url.href}`);
    }
    if (api === "files") {
      return jsonResponse({ id: docId, name: note.title, trashed: false, modifiedTime: note.updatedAt, appProperties: { tags: "[]" } });
    }
    const content = [{ endIndex: 5, paragraph: { elements: [{ textRun: { content: docText(note) } }] } }];
    return jsonResponse({ documentId: docId, revisionId: note.revisionId, body: { content } });
  });
  t.after(stub.restore);
  t.after(setMelvbotEnv({ MELVBOT_TOML: path.join(dir, "melvbot.toml"), MELVBOT_GOOGLE_HOME: dir }));
  return { calls: stub.calls };
}
