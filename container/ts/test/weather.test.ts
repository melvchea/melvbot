import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  replacePriorMessages,
} from "../src/telegram/weather_message.js";

import { formatWeatherMessage, renderWeatherBullet, renderWindClause, shouldSendWeather } from "../src/telegram/weather.js";
import { dispatchProseIntercept, matchWeather } from "../src/telegram/prose_intercept.js";
import { setPlaceFromReply } from "../src/telegram/weather.js";
import { isWeatherMessage, readSharedLocation, writeSharedLocation } from "../src/telegram/weather_message.js";
import { setMelvbotEnv } from "./helpers/env.js";
import { mockApi, type Sent } from "./helpers/telegram_api.js";
import { tempDir } from "./helpers/temp.js";

test("morning update deletes every message of the prior run and records the new ones", async () => {
  const file = path.join(tempDir("morning-"), "morning-messages.json");
  const deleted: number[] = [];
  const api = {
    deleteMessage: async (_chat: number, id: number) => {
      deleted.push(id);
    },
  };
  await replacePriorMessages(api, 1, [10, 11, 12], file);
  assert.deepEqual(deleted, []);
  await replacePriorMessages(api, 1, [20, 21], file);
  assert.deepEqual(deleted, [10, 11, 12]);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { chatId: 1, messageIds: [20, 21] });
});

test("hourly weather posts every hour 06:00-22:00 SGT regardless of rain or PM2.5", () => {
  assert.equal(shouldSendWeather(6), true);
  assert.equal(shouldSendWeather(11), true);
  assert.equal(shouldSendWeather(22), true);
  assert.equal(shouldSendWeather(5), false);
  assert.equal(shouldSendWeather(23), false);
});

test("4-hour window takes hours 2-4 rain from the hourly outlook", () => {
  const now = new Date("2026-10-25T12:00:00+08:00");
  const t0 = now.getTime() / 1000;
  const outlook = (hour: number, code: number, prob: number) => {
    const time = [0, 1, 2, 3, 4, 5].map((h) => t0 + h * 3600);
    const codes = time.map((_, h) => (h === hour ? code : 3));
    const probs = time.map((_, h) => (h === hour ? prob : 0));
    return { time, weather_code: codes, precipitation_probability: probs };
  };
  const forecast = { general: { temperature: { high: 33, low: 24 }, forecast: "Fair" } };
  const bullet = (hour: number, code: number, prob: number) =>
    renderWeatherBullet(forecast, null, now, 4, outlook(hour, code, prob));
  assert.equal(bullet(3, 95, 70), "Thundery Showers in next 4 hours (70% chance), 24°C-33°C");
  assert.match(bullet(2, 80, 55), /^Showers in next 4 hours \(55% chance\)/);
  assert.match(bullet(0, 95, 90), /\(no rain\)/);
  assert.match(bullet(5, 95, 90), /\(no rain\)/);
  assert.match(bullet(3, 80, 30), /\(no rain\)/);
});

test("wind clause uses circular mean so 350° and 10° average to N", () => {
  assert.equal(renderWindClause([350, 10, 0]), ", Wind N");
  assert.equal(renderWindClause([100, 106, 139]), ", Wind SE");
  assert.equal(renderWindClause([]), "");
});

test("a shared location outside Singapore gets local Open-Meteo weather", async (t) => {
  const now = new Date("2026-12-08T04:00:00Z");
  t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.match(url, /open-meteo\.com.*latitude=35\.68&longitude=139\.69/);
    return Response.json(url.includes("air-quality")
      ? { current: { pm2_5: 12 } }
      : {
          utc_offset_seconds: 32400,
          current: { temperature_2m: 9.4, weather_code: 3, wind_direction_10m: 0 },
          hourly: { time: [now.getTime() / 1000 + 3600], weather_code: [61], precipitation_probability: [70] },
        });
  });
  const text = await formatWeatherMessage({ now, location: { latitude: 35.68, longitude: 139.69 }, cronLayout: true });
  assert.equal(text, "Local Weather Tue 8 Dec 12:00\n\n🌧️ Rain in next 4 hours (70% chance), 9°C, Wind N, PM2.5 12 (Normal)");
});

test("typed weather asks are intercepted, other places are not", () => {
  assert.equal(matchWeather("What's the weather?"), "here");
  assert.equal(matchWeather("singapore weather"), "singapore");
  assert.deepEqual(matchWeather("weather in Tokyo"), { place: "tokyo" });
  assert.deepEqual(matchWeather("set weather fukui"), { place: "fukui", set: true });
  assert.deepEqual(matchWeather("Set weather to Fukui"), { place: "fukui", set: true });
  assert.equal(matchWeather("weather in the afternoon"), null);
});

test("set weather with an unknown name is answered in code; weather in still reaches Claude", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({}));
  const sent: Sent[] = [];
  const api = mockApi({ sent });
  const msg = { message_id: 1, chat: { id: 44 }, from: { id: 7 } };
  assert.equal(await dispatchProseIntercept(api as never, msg as never, "set weather shigakogen", {}), true);
  assert.match(sent[0].text, /^Place not found: shigakogen\./);
  assert.equal(await dispatchProseIntercept(api as never, msg as never, "weather in shigakogen", {}), false);
});

test("a replied place is saved and its name survives a nameless pin", async (t) => {
  t.after(setMelvbotEnv({ MELVBOT_CONFIG_DIR: tempDir("place-") }));
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ results: [{ name: "Kyoto", latitude: 35.0212, longitude: 135.7556, population: 1_400_000, country: "Japan" }] }),
  );
  assert.equal(await setPlaceFromReply("thanks"), null);
  assert.equal(await setPlaceFromReply("Kyot"), null);
  assert.equal(await setPlaceFromReply("kyoto"), "Set to Kyoto, Japan");
  writeSharedLocation({ latitude: 35.0212, longitude: 135.7556 });
  assert.deepEqual(readSharedLocation(), { latitude: 35.02, longitude: 135.76, name: "Kyoto" });
  assert.equal(isWeatherMessage("Kyoto Weather Thu 10 Dec 08:00"), true);
});
