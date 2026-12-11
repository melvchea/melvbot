---
name: weather
description: Use when the user asks for Singapore weather, rain chance, H/L, PSI, or morning-update weather bullets.
always: false
---

# Singapore weather

A sole line such as `singapore weather`, `what's the weather`, `weather in <place>` or `set weather <place>` is answered in code and is not an agent turn. Weather follows the user's last set location (`weather in <place>`, `set weather <place>`, a place-name reply to a weather message, or a shared pin or live location): NEA in Singapore, Open-Meteo elsewhere; `singapore weather` is always NEA. Never web search for a live forecast.

Schedule: morning and afternoon NEA still go out on the morning update and afternoon weather timers.
- Send every hour from 6am through 10pm SGT, whatever the rain or PM2.5.
- No rain and Normal PM2.5: the message covers the next 4 hours. Rain, a chance of rain, or PM2.5 worse than Normal: the next 2 hours.
- A new weather Telegram message deletes the previous weather message in that chat. Replying to an older weather message deletes that message.

Bullet: `• [conditions] in the {morning|afternoon} (XX% chance) over [areas], XX°C, PSI …`. When dry, drop `over [areas]` and the chance. Keep the `•`. Humidity is not rain chance.
