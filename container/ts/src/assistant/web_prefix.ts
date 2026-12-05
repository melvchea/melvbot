/** `web:` or "from latest internet" at the start of a message forces a web search for that turn. */
const WEB_PREFIX_RE = /^\s*(?:web\s*:|(?:from|check|search)\s+(?:the\s+)?latest\s+(?:internet|web)\b[,:]?)\s*/i;
/** A trailing "update and save note x" is an instruction, not part of the search. */
const SAVE_TAIL_RE = /[\s.?!,;]*\b(?:update|save|amend)\b[^.?!]*\bnote\b[\s\S]*$/i;

export function webPrefix(text: string): { forced: boolean; text: string; query: string } {
  const match = WEB_PREFIX_RE.exec(text);
  const rest = match ? text.slice(match[0].length).trim() : "";
  if (!rest) {
    return { forced: false, text, query: "" };
  }
  return { forced: true, text: rest, query: rest.replace(SAVE_TAIL_RE, "").trim() || rest };
}
