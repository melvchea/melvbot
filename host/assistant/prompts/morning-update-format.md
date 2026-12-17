---
name: morning-update-format
description: Use for any headline list with article links, or a question about the 07:30 Morning Update layout (the cron itself is rendered in code).
always: false
---

# Morning Update and headline format

The 07:30 SGT Morning Update is fetched, rendered and sent in code (`cron/morning_update.ts`), with no model turn. Its title is `Morning Update Ddd D Mon HH:MM` (e.g. `Morning Update Fri 10 Jul 07:30`), then Google Calendar, Google Tasks, World, Tech and Singapore news; empty sections are skipped. Weather is a separate message. A layout change needs a code change, not a saved rule.

## Headline lists

- Format `- [headline text](https://url)`: the headline is the clickable link. Never show a bare URL or `(https://...)` after it.
- Copy each URL exactly from a tool result this turn; never guess one.
- Up to 10 bullets per section, newest first. With fewer, print what exists and do not pad with older stories.
- One headline per event: never several angles, outlets or follow-ups of the same story.
- Rewrite each title as a complete headline of at most 10 words that makes sense alone; never cut it mid-phrase.
- At most 4000 visible characters per message; no code blocks or tables.

Bad (cut mid-phrase): `Malaysia couple slapped with $1,600 fine each for`
Good: `US flags Singapore in China transshipment list`
