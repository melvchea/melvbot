import type { TestContext } from "node:test";

import { jsonResponse, stubFetch } from "./fetch.js";
import { googleHome } from "./google_home.js";

export const TRANSACTIONS_HEAD = ["id", "owner", "card", "spent_on", "merchant", "amount", "cycle_start", "cycle_end", "source_ref", "voided_at"];

/** Read-only fake Sheets API: every spreadsheet answers with `tabs` by tab name. Undone when the test ends. */
export function fakeSheetTabs(t: TestContext, tabs: Record<string, string[][]>): void {
  t.after(googleHome().restore);
  const stub = stubFetch((url) => {
    const tab = decodeURIComponent(/values\/([^?]+)/.exec(url.href)![1]).replace(/'/g, "");
    return jsonResponse({ values: tabs[tab] });
  });
  t.after(stub.restore);
}
