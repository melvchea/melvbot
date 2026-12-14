import { kagiStatus, searchWebViaKagi } from "./providers/kagi_search.js";

export type SearchHit = { title: string; url: string; snippet: string; date?: string };
export type CallerKind = "interactive" | "background";
export type SearchRoute = "cache" | "kagi";
export type SearchOutcome = { hits: SearchHit[]; route: SearchRoute };

export type RouterDeps = {
  kagi: (query: string, limit: number) => Promise<SearchHit[]>;
  /** Configured and breaker closed; the search is skipped otherwise. */
  kagiAvailable: () => boolean;
  log: (line: string) => void;
};

export const defaultRouterDeps: RouterDeps = {
  kagi: (query, limit) => searchWebViaKagi(query, limit),
  kagiAvailable: () => kagiStatus() === "ready",
  log: (line) => console.error(line),
};

const errText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Searches Kagi (the only provider). Returns no hits, with a logged reason, when Kagi is unavailable or
 * returns nothing; throws when the request itself failed.
 */
export async function routedSearch(
  query: string,
  limit: number,
  kind: CallerKind,
  deps: RouterDeps = defaultRouterDeps,
): Promise<SearchOutcome> {
  const started = Date.now();
  const finish = (hits: SearchHit[]): SearchOutcome => {
    deps.log(`web_search: route=kagi kind=${kind} ms=${Date.now() - started} hits=${hits.length}`);
    return { hits, route: "kagi" };
  };
  if (!deps.kagiAvailable()) {
    deps.log(`web_search: kagi ${kagiStatus()}`);
    return finish([]);
  }
  try {
    const hits = await deps.kagi(query, limit);
    if (hits.length === 0) {
      deps.log("web_search: kagi 0 results");
    }
    return finish(hits);
  } catch (error) {
    throw new Error(`web search failed: kagi ${errText(error)}`);
  }
}
