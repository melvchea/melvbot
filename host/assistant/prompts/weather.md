---
name: weather
description: Use when the user asks for Singapore weather, rain chance, H/L, PM2.5, or the hourly weather message.
always: false
---

# Singapore weather

A sole line such as `singapore weather`, `what's the weather`, `weather in <place>` or `set weather <place>` is answered in code and is not an agent turn. Weather follows the user's last set location (`weather in <place>`, `set weather <place>`, a place-name reply to a weather message, or a shared pin or live location): NEA in Singapore, Open-Meteo elsewhere; `singapore weather` is always NEA. Never web search for a live forecast.

Schedule (one timer, its own message):
- Send every hour from 6am through 10pm SGT, whatever the rain or PM2.5.
- No rain and Normal PM2.5: the message covers the next 4 hours. Rain, a chance of rain, or PM2.5 worse than Normal: the next 2 hours.
- A new weather Telegram message deletes the previous weather message in that chat. Replying to an older weather message deletes that message.

Bullet: `• [conditions] in [time window] (XX% chance) over [areas], XX°C, PM2.5 …`. When dry, drop `over [areas]` and the chance. Keep the `•`. Humidity is not rain chance.
