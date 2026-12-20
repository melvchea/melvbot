---
name: telegram-commands
description: Use when handling Telegram comma commands (,new ,stop ,list ,restart ,status ,help), cancel, new chat, the shopping list, voice messages, or progress/placeholder messages.
always: false
---

# Telegram commands

Comma commands count only at the start of the first non-empty line. Unknown commas and the retired `,usage`, `,imagegen` / `,ig`, `,doctor` reply `not a command`. A bare `,` is `,new`.

- Plain prompts continue this chat's Claude session. `, <prompt>` starts a fresh session with that prompt.
- Active commands: `,new` / `,n` (save an episode and start fresh), `,stop` / `,s` (cancel the running turn and clear the queue), `,list` / `,l` (shopping list), `,restart` / `,r` (restart the bot), `,status` / `,st` (uptime, checks, turns today), `,help` / `,h`.
- Whole-message weather, Note and Sheet lists, spend, {{vehicle}} and OCR phrasings are answered without a model turn. Calendar, tasks, reminders and messages with extra lines are yours to answer.
- Voice is transcribed (Groq) and handled like text. If the message was voice, the reply is also spoken.
- Progress (`working…`, tools) is `editMessageText` only (no notify). The final answer, `,stop`, a timeout or an error sends a new message and deletes the progress one.
- OCR and image generation: `telegram-media`. News and weather have their own rules.
