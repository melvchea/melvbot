import { readSharedLocation, writeSharedLocation, type SharedLocation } from "./weather_message.js";

const FORECAST_24H =
  "https://api.data.gov.sg/v1/environment/24-hour-weather-forecast";
const FORECAST_2H =
  "https://api.data.gov.sg/v1/environment/2-hour-weather-forecast";
const PM25_URL = "https://api-open.data.gov.sg/v2/real-time/api/pm25";
const WIND_URL = "https://api-open.data.gov.sg/v2/real-time/api/wind-direction";
const TEMP_URL = "https://api-open.data.gov.sg/v2/real-time/api/air-temperature";
const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const OUTLOOK_URL =
  "https://api.open-meteo.com/v1/forecast?latitude=1.3521&longitude=103.8198" +
  "&hourly=precipitation_probability,weather_code&forecast_hours=6&timezone=Asia%2FSingapore&timeformat=unixtime";
const RAIN_CODE_MIN = 51;
const THUNDER_CODE_MIN = 95;
const RAIN_CHANCE_MIN = 50;
const FETCH_TIMEOUT_MS = 15_000;
const USER_AGENT = "melvbot-weather/1.0";
const SGT = "Asia/Singapore";
const WEATHER_DAY_START_HOUR = 6;
const WEATHER_DAY_END_HOUR = 22;
const PM25_NORMAL_MAX = 55;
const PM25_ELEVATED_MAX = 150;
const PM25_HIGH_MAX = 250;
const NOWCAST_HOURS = 2;
const ROUTINE_HOURS = 4;
const MAX_NAMED_TOWNS = 5;
const WIDE_RAIN_REGIONS = 4;
const WIDE_RAIN_TOWNS = 8;
const RAIN_CHANCE_THUNDER = 80;
const RAIN_CHANCE_WIDE = 60;
const RAIN_CHANCE_SOME = 40;
const REGION_ORDER = ["north", "south", "east", "west", "central"] as const;
const RAIN_TOKENS = ["shower", "rain", "thunder", "drizzle", "storm"] as const;
const DAY_NIGHT = /\s*\((?:Day|Night)\)\s*/gi;
const REGION_TOWNS: Record<(typeof REGION_ORDER)[number], readonly string[]> = {
  north: ["Woodlands", "Yishun", "Sembawang", "Ang Mo Kio"],
  south: ["City", "Queenstown", "Bukit Merah", "Sentosa"],
  east: ["Bedok", "Tampines", "Pasir Ris", "Changi"],
  west: ["Jurong West", "Clementi", "Choa Chu Kang", "Tuas"],
  central: ["Bishan", "Toa Payoh", "Novena", "Serangoon"],
};
const AREA_REGION: Record<string, (typeof REGION_ORDER)[number]> = {
  "Ang Mo Kio": "north",
  Mandai: "north",
  Seletar: "north",
  Sembawang: "north",
  "Sungei Kadut": "north",
  Woodlands: "north",
  Yishun: "north",
  "Bukit Merah": "south",
  City: "south",
  Queenstown: "south",
  Sentosa: "south",
  "Southern Islands": "south",
  Bedok: "east",
  Changi: "east",
  Geylang: "east",
  "Marine Parade": "east",
  "Pasir Ris": "east",
  "Paya Lebar": "east",
  "Pulau Tekong": "east",
  "Pulau Ubin": "east",
  Tampines: "east",
  "Boon Lay": "west",
  "Bukit Batok": "west",
  "Bukit Panjang": "west",
  "Choa Chu Kang": "west",
  Clementi: "west",
  "Jalan Bahar": "west",
  "Jurong East": "west",
  "Jurong Island": "west",
  "Jurong West": "west",
  "Lim Chu Kang": "west",
  Pioneer: "west",
  Tengah: "west",
  Tuas: "west",
  "Western Islands": "west",
  "Western Water Catchment": "west",
  Bishan: "central",
  "Bukit Timah": "central",
  "Central Water Catchment": "central",
  Hougang: "central",
  Kallang: "central",
  Novena: "central",
  Punggol: "central",
  Sengkang: "central",
  Serangoon: "central",
  Tanglin: "central",
  "Toa Payoh": "central",
};

type SgtParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function sgtParts(now: Date): SgtParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: SGT,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const num = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  return {
    year: num("year"),
    month: num("month"),
    day: num("day"),
    hour: num("hour"),
    minute: num("minute"),
    second: num("second"),
  };
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function sgtHour(now: Date): number {
  return sgtParts(now).hour;
}

function dateTimeQuery(at: Date): string {
  const parts = sgtParts(at);
  const stamp = `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}T${pad2(parts.hour)}:${pad2(parts.minute)}:${pad2(parts.second)}`;
  return `?date_time=${encodeURIComponent(stamp)}`;
}

async function fetchJson(url: string, at?: Date): Promise<Record<string, unknown>> {
  const target = at ? `${url}${dateTimeQuery(at)}` : url;
  const response = await fetch(target, {
    headers: { "user-agent": USER_AGENT },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`NEA weather fetch failed: ${target}`);
  }
  const payload = (await response.json()) as { items?: Record<string, unknown>[] };
  const item = payload.items?.[0];
  if (!item) {
    throw new Error(`NEA weather fetch empty: ${target}`);
  }
  return item;
}

export async function fetchNowcastItem(now: Date): Promise<Record<string, unknown>> {
  return fetchJson(FORECAST_2H, now);
}

export function nowcastHasRain(
  nowcast: Record<string, unknown> | null | undefined,
  now: Date,
): boolean {
  return nowcastRainTowns(nowcast, now).length > 0;
}

export async function fetchPm25Item(): Promise<Record<string, unknown> | null> {
  const response = await fetch(PM25_URL, {
    headers: { "user-agent": USER_AGENT },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`NEA PM2.5 fetch failed: ${PM25_URL}`);
  }
  const payload = (await response.json()) as {
    data?: { items?: Record<string, unknown>[] };
  };
  return payload.data?.items?.[0] ?? null;
}

export async function fetchWindDegrees(): Promise<number[]> {
  const response = await fetch(WIND_URL, {
    headers: { "user-agent": USER_AGENT },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`NEA wind fetch failed: ${WIND_URL}`);
  }
  const payload = (await response.json()) as {
    data?: { readings?: { data?: { value?: unknown }[] }[] };
  };
  const rows = payload.data?.readings?.[0]?.data ?? [];
  return rows.map((row) => row.value).filter((value): value is number => typeof value === "number");
}

export async function fetchAirTemp(): Promise<number | null> {
  const response = await fetch(TEMP_URL, {
    headers: { "user-agent": USER_AGENT },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`NEA temperature fetch failed: ${TEMP_URL}`);
  }
  const payload = (await response.json()) as {
    data?: { readings?: { data?: { value?: unknown }[] }[] };
  };
  const values = (payload.data?.readings?.[0]?.data ?? [])
    .map((row) => row.value)
    .filter((value): value is number => typeof value === "number");
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function tempText(low: number, high: number, now: number | null | undefined): string {
  return now == null ? `${low}°C-${high}°C` : `${Math.round(now)}°C`;
}

export function renderWindClause(degrees: number[] | null | undefined): string {
  if (!degrees?.length) {
    return "";
  }
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const x = degrees.reduce((sum, deg) => sum + Math.sin(rad(deg)), 0);
  const y = degrees.reduce((sum, deg) => sum + Math.cos(rad(deg)), 0);
  const mean = ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;
  return `, Wind ${COMPASS[Math.round(mean / 45) % 8]}`;
}

function intField(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return Math.trunc(parsed);
    }
  }
  return fallback;
}

function parseSgt(value: unknown): Date | null {
  if (!value || typeof value !== "string") {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function isRain(text: string): boolean {
  const lower = text.toLowerCase();
  return RAIN_TOKENS.some((token) => lower.includes(token));
}

function cleanConditions(text: string): string {
  const cleaned = text.replace(DAY_NIGHT, "").trim() || "Fair";
  if (cleaned.toLowerCase() === cleaned) {
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }
  return cleaned;
}

function pickConditions(texts: Iterable<string>): string {
  const cleaned = [...texts].map((text) => cleanConditions(String(text))).filter((text) => text.trim());
  if (cleaned.length === 0) {
    return "Fair";
  }
  const rainy = cleaned.filter(isRain);
  const pool = rainy.length ? rainy : cleaned;
  const counts = new Map<string, number>();
  for (const text of pool) {
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  let best = pool[0];
  let bestCount = counts.get(best) ?? 0;
  const seen = new Set<string>([best]);
  for (const text of pool) {
    if (seen.has(text)) {
      continue;
    }
    seen.add(text);
    const count = counts.get(text) ?? 0;
    if (count > bestCount) {
      best = text;
      bestCount = count;
    }
  }
  return best;
}

function nowcastCoversNow(
  nowcast: Record<string, unknown> | null | undefined,
  now: Date,
): boolean {
  if (!nowcast) {
    return false;
  }
  const valid = (nowcast.valid_period as { start?: string; end?: string } | undefined) ?? {};
  const end = parseSgt(valid.end);
  if (end === null) {
    return true;
  }
  return now < end;
}

function nowcastRainTowns(
  nowcast: Record<string, unknown> | null | undefined,
  now: Date,
): [string, string][] {
  if (!nowcast || !nowcastCoversNow(nowcast, now)) {
    return [];
  }
  const byArea = new Map<string, string>();
  for (const row of (nowcast.forecasts as { area?: string; forecast?: string }[] | undefined) ?? []) {
    byArea.set(String(row.area ?? ""), String(row.forecast ?? ""));
  }
  const towns: [string, string][] = [];
  for (const area of Object.keys(AREA_REGION)) {
    const text = byArea.get(area) ?? "";
    if (isRain(text)) {
      towns.push([area, text]);
    }
  }
  return towns;
}

export type HourlyOutlook = {
  time: number[];
  precipitation_probability: (number | null)[];
  weather_code: (number | null)[];
};

// NEA has no 4-hour product: hours 2-4 come from Open-Meteo's hourly model forecast.
export async function fetchHourlyOutlook(): Promise<HourlyOutlook | null> {
  const response = await fetch(OUTLOOK_URL, {
    headers: { "user-agent": USER_AGENT },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Open-Meteo fetch failed: ${OUTLOOK_URL}`);
  }
  const payload = (await response.json()) as { hourly?: HourlyOutlook };
  return payload.hourly ?? null;
}

function outlookRain(
  outlook: HourlyOutlook | null | undefined,
  now: Date,
): { conditions: string; chance: number } | null {
  if (!outlook) {
    return null;
  }
  const from = now.getTime() + NOWCAST_HOURS * 3_600_000;
  const to = now.getTime() + ROUTINE_HOURS * 3_600_000;
  let chance = 0;
  let code = 0;
  outlook.time.forEach((seconds, i) => {
    const start = seconds * 1000;
    const slotCode = outlook.weather_code[i] ?? 0;
    const slotChance = outlook.precipitation_probability[i] ?? 0;
    if (start + 3_600_000 <= from || start >= to || slotCode < RAIN_CODE_MIN || slotChance < RAIN_CHANCE_MIN) {
      return;
    }
    chance = Math.max(chance, slotChance);
    code = Math.max(code, slotCode);
  });
  if (!chance) {
    return null;
  }
  return { conditions: code >= THUNDER_CODE_MIN ? "Thundery Showers" : "Showers", chance };
}

function joinNames(names: string[]): string {
  if (names.length === 1) {
    return names[0];
  }
  if (names.length === 2) {
    return `${names[0]} and ${names[1]}`;
  }
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function townsForRegions(regions: string[]): string[] {
  const names: string[] = [];
  for (const region of regions) {
    const town = REGION_TOWNS[region as (typeof REGION_ORDER)[number]]?.[0];
    if (town && !names.includes(town)) {
      names.push(town);
    }
  }
  return names;
}

function whereText(rainy: string[], towns: string[]): string {
  const orderedTowns = Object.keys(AREA_REGION).filter((name) => towns.includes(name));
  let orderedRegions = REGION_ORDER.filter((name) => rainy.includes(name));
  if (orderedTowns.length) {
    if (orderedTowns.length <= MAX_NAMED_TOWNS) {
      return joinNames(orderedTowns);
    }
    if (!orderedRegions.length) {
      orderedRegions = REGION_ORDER.filter((region) =>
        orderedTowns.some((name) => AREA_REGION[name] === region),
      );
    }
    const collapsed = townsForRegions([...orderedRegions]);
    return collapsed.length ? joinNames(collapsed) : "many areas";
  }
  if (orderedRegions.length) {
    return joinNames(townsForRegions([...orderedRegions]));
  }
  return "";
}

function areaClause(rainy: string[], towns: string[]): string {
  const where = whereText(rainy, towns);
  return where ? ` over ${where}` : "";
}

function rainChance(
  conditions: string,
  rainyRegions: Record<string, string>,
  towns: [string, string][],
): number {
  if (conditions.toLowerCase().includes("thunder")) {
    return RAIN_CHANCE_THUNDER;
  }
  if (Object.keys(rainyRegions).length >= WIDE_RAIN_REGIONS || towns.length >= WIDE_RAIN_TOWNS) {
    return RAIN_CHANCE_WIDE;
  }
  return RAIN_CHANCE_SOME;
}

export function pm25Band(high: number): string {
  if (high <= PM25_NORMAL_MAX) {
    return "Normal";
  }
  if (high <= PM25_ELEVATED_MAX) {
    return "Elevated";
  }
  if (high <= PM25_HIGH_MAX) {
    return "High";
  }
  return "Very High";
}

export function measuredPm25Band(pm25: Record<string, unknown> | null | undefined): string | null {
  const range = pm25Range(pm25);
  return range ? pm25Band(range.high) : null;
}

export function pm25BandFromItem(pm25: Record<string, unknown> | null | undefined): string {
  return measuredPm25Band(pm25) ?? "Normal";
}

function pm25Range(pm25: Record<string, unknown> | null | undefined): { low: number; high: number } | null {
  if (!pm25) {
    return null;
  }
  const readings = pm25.readings && typeof pm25.readings === "object" ? (pm25.readings as Record<string, unknown>) : {};
  const regional = readings.pm25_one_hourly;
  if (!regional || typeof regional !== "object") {
    return null;
  }
  const values: number[] = [];
  for (const region of REGION_ORDER) {
    const raw = (regional as Record<string, unknown>)[region];
    if (raw === undefined || raw === null) {
      continue;
    }
    const parsed = intField(raw, Number.NaN);
    if (Number.isNaN(parsed)) {
      continue;
    }
    values.push(parsed);
  }
  if (!values.length) {
    return null;
  }
  return { low: Math.min(...values), high: Math.max(...values) };
}

export function shouldSendWeather(hour: number): boolean {
  return hour >= WEATHER_DAY_START_HOUR && hour <= WEATHER_DAY_END_HOUR;
}

function windowHours(raining: boolean, band: string): number {
  return raining || band !== "Normal" ? NOWCAST_HOURS : ROUTINE_HOURS;
}

function hourWindow(hours: number): string {
  return `next ${hours} hours`;
}

function pm25Activity(band: string): string {
  if (band === "Elevated") {
    return "Elevated: reduce strenuous outdoor activity";
  }
  if (band === "High") {
    return "High: avoid strenuous outdoor activity";
  }
  if (band === "Very High") {
    return "Very High: minimise all outdoor activity";
  }
  return band;
}

export function renderPm25Clause(pm25: Record<string, unknown> | null | undefined): string {
  const range = pm25Range(pm25);
  if (!range) {
    return "";
  }
  const label = pm25Activity(pm25Band(range.high));
  if (range.low === range.high) {
    return `, PM2.5 ${range.high} (${label})`;
  }
  return `, PM2.5 ${range.low}-${range.high} (${label})`;
}

function dryConditions(
  forecast: Record<string, unknown>,
  nowcast: Record<string, unknown> | null | undefined,
): string {
  const texts = ((nowcast?.forecasts as { forecast?: string }[] | undefined) ?? [])
    .map((row) => String(row.forecast ?? ""))
    .filter((text) => text.trim() && !isRain(text));
  if (texts.length) {
    return pickConditions(texts);
  }
  const general = (forecast.general as { forecast?: string } | undefined)?.forecast ?? "Fair";
  const cleaned = cleanConditions(String(general));
  return isRain(cleaned) ? "Fair" : cleaned;
}

export function conditionIcon(condition: string, sgtHour: number): string {
  const lower = condition.toLowerCase();
  if (lower.includes("thunder")) return "⛈️";
  if (lower.includes("shower") || lower.includes("rain") || lower.includes("drizzle")) return "🌧️";
  if (lower.includes("haz") || lower.includes("mist")) return "🌫️";
  if (lower.includes("wind")) return "💨";
  if (lower.includes("partly cloudy")) return "⛅";
  if (lower.includes("cloudy") || lower.includes("overcast")) return "☁️";
  if (lower.includes("fair") || lower.includes("sunny")) return sgtHour >= 7 && sgtHour < 19 ? "☀️" : "🌙";
  return "🌤️";
}

export function renderWeatherBullet(
  forecast: Record<string, unknown>,
  nowcast: Record<string, unknown> | null | undefined,
  now: Date,
  aheadHours = NOWCAST_HOURS,
  outlook?: HourlyOutlook | null,
  airTemp?: number | null,
): string {
  const general = (forecast.general as {
    temperature?: { high?: number; low?: number };
  } | undefined) ?? {};
  const high = intField(general.temperature?.high, 0);
  const low = intField(general.temperature?.low, 0);
  const window = hourWindow(aheadHours);
  const temp = tempText(low, high, airTemp);
  const towns = nowcastRainTowns(nowcast, now);
  if (towns.length) {
    const conditions = pickConditions(towns.map(([, text]) => text));
    const areas = areaClause([], towns.map(([area]) => area));
    const chance = rainChance(conditions, {}, towns);
    return `${conditions} in ${window} (${chance}% chance)${areas}, ${temp}`;
  }
  const later = aheadHours > NOWCAST_HOURS ? outlookRain(outlook, now) : null;
  if (later) {
    return `${later.conditions} in ${window} (${later.chance}% chance), ${temp}`;
  }
  const conditions = dryConditions(forecast, nowcastCoversNow(nowcast, now) ? nowcast : null);
  return `${conditions} in ${window} (no rain), ${temp}`;
}

function formatCronWeatherDate(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: SGT,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).formatToParts(now);
  const weekday = parts.find((part) => part.type === "weekday")?.value ?? "";
  const day = parts.find((part) => part.type === "day")?.value ?? "";
  let month = parts.find((part) => part.type === "month")?.value ?? "";
  if (month.endsWith(".")) {
    month = month.slice(0, -1);
  }
  if (month === "Sept") {
    month = "Sep";
  }
  return `${weekday} ${day} ${month}`;
}

function isInSingapore({ latitude, longitude }: SharedLocation): boolean {
  return latitude >= 1.15 && latitude <= 1.48 && longitude >= 103.6 && longitude <= 104.1;
}

async function fetchJsonUrl<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: { "user-agent": USER_AGENT },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Weather fetch failed: ${response.status}`);
  }
  return (await response.json()) as T;
}

function skyConditions(code: number): string {
  if (code >= THUNDER_CODE_MIN) return "Thundery Showers";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "Snow";
  if (code >= 80) return "Showers";
  if (code >= 61) return "Rain";
  if (code >= RAIN_CODE_MIN) return "Drizzle";
  if (code >= 45) return "Mist";
  if (code === 3) return "Cloudy";
  return code === 2 ? "Partly Cloudy" : "Fair";
}

type LocalForecast = {
  utc_offset_seconds: number;
  current: { temperature_2m: number; weather_code: number; wind_direction_10m: number };
  hourly: HourlyOutlook;
};

type Place = { name: string; latitude: number; longitude: number; population?: number; admin1?: string; country?: string };

/**
 * Saves a typed place as the weather location and returns a "Set to …" line naming the match, so a wrong
 * one is visible; null when it is not a known place. `strict` is for bare replies.
 */
export async function setPlaceByName(query: string, strict = false): Promise<string | null> {
  const found = await fetchJsonUrl<{ results?: Place[] }>(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=1&language=en`,
  );
  const place = found.results?.[0];
  if (!place || (strict && (place.name.toLowerCase() !== query.toLowerCase() || (place.population ?? 0) < 1000))) {
    return null;
  }
  writeSharedLocation(place);
  return `Set to ${[place.name, place.admin1, place.country].filter(Boolean).join(", ")}`;
}

const SMALL_TALK = /^(?:thanks|thank you|thx|ok|okay|yes|no|nice|good|great|cool|wow|why|hot|cold|rain)$/i;

/** A reply to a weather message that is just a place name sets the location. */
export async function setPlaceFromReply(text: string): Promise<string | null> {
  const query = text.trim();
  if (!/^\p{L}[\p{L} .'’-]{1,39}$/u.test(query) || query.split(/\s+/).length > 4 || SMALL_TALK.test(query)) {
    return null;
  }
  return setPlaceByName(query, true);
}

/** Town or city of a shared pin, from OpenStreetMap; undefined when unknown or unreachable. */
async function reversePlaceName({ latitude, longitude }: SharedLocation): Promise<string | undefined> {
  try {
    const found = await fetchJsonUrl<{ name?: string; address?: Record<string, string> }>(
      `https://nominatim.openstreetmap.org/reverse?lat=${latitude}&lon=${longitude}&format=jsonv2&zoom=10&accept-language=en`,
    );
    const at = found.address ?? {};
    return at.city ?? at.town ?? at.village ?? at.municipality ?? at.county ?? (found.name || undefined);
  } catch {
    return undefined;
  }
}

/** Outside Singapore, NEA has nothing: Open-Meteo at the shared location. */
async function formatLocalWeather(location: SharedLocation, now: Date, cronLayout: boolean): Promise<string> {
  const at = `latitude=${location.latitude}&longitude=${location.longitude}`;
  const [forecast, air] = await Promise.all([
    fetchJsonUrl<LocalForecast>(
      `https://api.open-meteo.com/v1/forecast?${at}&current=temperature_2m,weather_code,wind_direction_10m` +
        "&hourly=precipitation_probability,weather_code&forecast_hours=6&timezone=auto&timeformat=unixtime",
    ),
    fetchJsonUrl<{ current?: { pm2_5?: number | null } }>(
      `https://air-quality-api.open-meteo.com/v1/air-quality?${at}&current=pm2_5`,
    ).catch(() => null),
  ]);
  const { current, hourly } = forecast;
  let chance = 0;
  let code = current.weather_code;
  hourly.time.forEach((seconds, i) => {
    const start = seconds * 1000;
    const slotCode = hourly.weather_code[i] ?? 0;
    const slotChance = hourly.precipitation_probability[i] ?? 0;
    const inWindow = start + 3_600_000 > now.getTime() && start < now.getTime() + ROUTINE_HOURS * 3_600_000;
    if (inWindow && slotCode >= RAIN_CODE_MIN && slotChance >= RAIN_CHANCE_MIN) {
      chance = Math.max(chance, slotChance);
      code = Math.max(code, slotCode);
    }
  });
  const conditions = skyConditions(code);
  const odds = chance ? `${chance}% chance` : code >= RAIN_CODE_MIN ? "now" : "no rain";
  const pm25 = air?.current?.pm2_5;
  const airClause = pm25 == null ? "" : `, PM2.5 ${Math.round(pm25)} (${pm25Activity(pm25Band(pm25))})`;
  const bullet = `${conditions} in ${hourWindow(ROUTINE_HOURS)} (${odds}), ${Math.round(current.temperature_2m)}°C` +
    renderWindClause([current.wind_direction_10m]) + airClause;
  const parts = sgtParts(now);
  const title = `${location.name ?? "Local"} Weather ${formatCronWeatherDate(now)} ${pad2(parts.hour)}:${pad2(parts.minute)}`;
  const localHour = new Date(now.getTime() + forecast.utc_offset_seconds * 1000).getUTCHours();
  return cronLayout ? `${title}\n\n${conditionIcon(conditions, localHour)} ${bullet}` : `🌤️ ${title}\n${bullet}`;
}

export async function formatWeatherMessage(
  options: {
    now?: Date;
    forecast?: Record<string, unknown>;
    nowcast?: Record<string, unknown> | null;
    pm25?: Record<string, unknown> | null;
    wind?: number[] | null;
    outlook?: HourlyOutlook | null;
    airTemp?: number | null;
    cronLayout?: boolean;
    location?: SharedLocation | null;
  } = {},
): Promise<string> {
  const now = options.now ?? new Date();
  const location = options.location === undefined ? readSharedLocation() : options.location;
  if (location && !isInSingapore(location)) {
    if (!location.name && options.location === undefined) {
      const name = await reversePlaceName(location);
      if (name) {
        location.name = name;
        writeSharedLocation(location);
      }
    }
    return formatLocalWeather(location, now, options.cronLayout ?? false);
  }
  const live = options.forecast === undefined;
  const forecast = options.forecast ?? (await fetchJson(FORECAST_24H, now));
  const nowcast =
    options.nowcast !== undefined ? options.nowcast : await fetchJson(FORECAST_2H, now);
  let pm25 = options.pm25;
  if (pm25 === undefined && live) {
    try {
      pm25 = await fetchPm25Item();
    } catch {
      pm25 = null;
    }
  }
  let wind = options.wind;
  if (wind === undefined && live) {
    try {
      wind = await fetchWindDegrees();
    } catch {
      wind = null;
    }
  }
  let airTemp = options.airTemp;
  if (airTemp === undefined && live) {
    try {
      airTemp = await fetchAirTemp();
    } catch {
      airTemp = null;
    }
  }
  const raining = nowcastHasRain(nowcast, now);
  const band = pm25BandFromItem(pm25);
  let aheadHours = windowHours(raining, band);
  let outlook = options.outlook;
  if (aheadHours > NOWCAST_HOURS && outlook === undefined && live) {
    try {
      outlook = await fetchHourlyOutlook();
    } catch {
      outlook = null;
    }
  }
  if (!outlook) {
    aheadHours = NOWCAST_HOURS;
  }
  const bullet = renderWeatherBullet(forecast, nowcast, now, aheadHours, outlook, airTemp);
  const clause = renderWindClause(wind) + renderPm25Clause(pm25);

  const parts = sgtParts(now);
  const title = `Singapore Weather ${formatCronWeatherDate(now)} ${pad2(parts.hour)}:${pad2(parts.minute)}`;
  if (options.cronLayout) {
    const conditionMatch = bullet.match(/^[A-Za-z\s]+/);
    const condition = conditionMatch?.[0] ?? "Fair";
    const icon = conditionIcon(condition, sgtHour(now));
    return `${title}\n\n${icon} ${bullet}${clause}`;
  }

  const header = `🌤️ ${title}`;
  return `${header}\n${bullet}${clause}`;
}

const WEATHER_BLOCK = /^🌤️[^\n]*(?:\n(?!📅|📋|🌍|💻|🇸🇬|🌤️).*)*/m;

export function replaceWeatherSection(text: string, weather: string): string {
  const next = weather.trim();
  if (WEATHER_BLOCK.test(text)) {
    return text.replace(WEATHER_BLOCK, next).trim();
  }
  return `${text.trimEnd()}\n\n${next}`;
}
