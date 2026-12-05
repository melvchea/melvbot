const CONFIRM_MAX_CHARS = 4000;
const CUT_NOTICE = "\n\n… (cut: too long to show in full)";

/** Telegram rejects text over 4096 chars, which would lose the buttons: drop the answer first, then cut the summary. */
export function confirmBody(answer: string, summary: string): string {
  const full = answer ? `${answer}\n\n${summary}` : summary;
  if (full.length <= CONFIRM_MAX_CHARS) {
    return full;
  }
  return summary.length <= CONFIRM_MAX_CHARS ? summary : `${summary.slice(0, CONFIRM_MAX_CHARS - CUT_NOTICE.length)}${CUT_NOTICE}`;
}
