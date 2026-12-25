---
paths:
  - "container/ts/src/**"
  - "host/assistant/prompts/**"
---

# Bot messages
- Code-rendered bot messages (cron reports, reminders): first line `Title Ddd D Mon HH:MM` (Asia/Singapore, 24h, e.g. `Weekly Reminder Sat 10 Oct 07:00`), no `for` or dashes, then a blank line, then the body.
- Reminders and alerts follow "Keep every reminder aligned" in `host/assistant/prompts/reminders.md` (one home per item, Telegram only, code-rendered fixed lists, no new jobs in taken time slots).
