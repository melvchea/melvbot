import { ProviderHttpError } from "./http_error.js";

export const FIRECRAWL_ENV_KEY = "FIRECRAWL_API_KEY";
export const FIRECRAWL_BASE_URL = "https://api.firecrawl.dev/v2";
export const FIRECRAWL_TIMEOUT_MS = 15_000;
/** Oldest copy Firecrawl may serve from its own cache (its default is 2 days); matches WEB_FETCH_CACHE_MS. */
export const FIRECRAWL_MAX_AGE_MS = 60 * 60_000;

async function post(path: string, body: unknown, timeoutMs: number): Promise<Record<string, unknown>> {
  const apiKey = process.env[FIRECRAWL_ENV_KEY]?.trim();
  if (!apiKey) {
    throw new Error(`${FIRECRAWL_ENV_KEY} is not set`);
  }
  const response = await fetch(`${FIRECRAWL_BASE_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new ProviderHttpError(response.status, await response.text());
  }
  const data = (await response.json()) as Record<string, unknown>;
  if (data.success === false) {
    throw new Error(`firecrawl ${path} failed`);
  }
  return data;
}

/** Firecrawl main-content markdown for one URL (POST /v2/scrape); null when the page has no text. */
export async function scrapeViaFirecrawl(url: string, timeoutMs: number): Promise<{ title: string; markdown: string } | null> {
  const data = await post("/scrape", { url, formats: ["markdown"], onlyMainContent: true, maxAge: FIRECRAWL_MAX_AGE_MS }, timeoutMs);
  const page = data.data as { markdown?: unknown; metadata?: { title?: unknown } } | undefined;
  const markdown = typeof page?.markdown === "string" ? page.markdown.trim() : "";
  if (!markdown) {
    return null;
  }
  const title = typeof page?.metadata?.title === "string" ? page.metadata.title.trim() : "";
  return { title, markdown };
}
