/** Google Maps Grounding Lite (remote MCP over HTTP): place search and routes. */
export const MAPS_ENV_KEY = "GOOGLE_MAPS_API_KEY";
export const MAPS_MCP_URL = "https://mapstools.googleapis.com/mcp";
const MAPS_TIMEOUT_MS = 15_000;

export type TravelMode = "DRIVE" | "WALK" | "TRANSIT" | "BICYCLE";

type MapsData = {
  summary?: string;
  places?: { googleMapsLinks?: { placeUrl?: string } }[];
  routes?: { distanceMeters?: number; duration?: string; attribution?: { url?: string } }[];
};

type RpcReply = {
  error?: { message?: string };
  result?: { isError?: boolean; structuredContent?: MapsData; content?: { text?: string }[] };
};

async function call(name: string, args: Record<string, unknown>): Promise<MapsData> {
  const apiKey = process.env[MAPS_ENV_KEY]?.trim();
  if (!apiKey) {
    throw new Error(`Google Maps is not set up (${MAPS_ENV_KEY} is not set)`);
  }
  const response = await fetch(MAPS_MCP_URL, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "x-goog-api-key": apiKey },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    signal: AbortSignal.timeout(MAPS_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Google Maps HTTP ${response.status}`);
  }
  const body = await response.text();
  // The reply is plain JSON, or one server-sent event carrying it.
  const reply = JSON.parse(/^data: ?(.*)$/m.exec(body)?.[1] ?? body) as RpcReply;
  const text = reply.result?.content?.[0]?.text;
  if (reply.error || !reply.result || reply.result.isError) {
    throw new Error(`Google Maps: ${reply.error?.message ?? text ?? "no result"}`);
  }
  return reply.result.structuredContent ?? (JSON.parse(text ?? "{}") as MapsData);
}

export async function mapsSearch(query: string): Promise<string> {
  const data = await call("search_places", { textQuery: query, regionCode: "SG" });
  // Summary citations such as [0] index into places.
  const links = (data.places ?? []).map((place, index) => `[${index}] ${place.googleMapsLinks?.placeUrl ?? ""}`);
  return links.length ? `${data.summary ?? ""}\n\nGoogle Maps sources:\n${links.join("\n")}` : "No places found.";
}

export async function mapsRoute(origin: string, destination: string, mode: TravelMode = "DRIVE"): Promise<string> {
  const data = await call("compute_routes", { origin: { address: origin }, destination: { address: destination }, travelMode: mode });
  const route = data.routes?.[0];
  if (!route) {
    return "No route found.";
  }
  const km = ((route.distanceMeters ?? 0) / 1000).toFixed(1);
  const minutes = Math.round(Number.parseFloat(route.duration ?? "0") / 60);
  return `${mode}: ${km} km, about ${minutes} min (no live traffic)\nSource: Google Maps ${route.attribution?.url ?? ""}`.trim();
}
