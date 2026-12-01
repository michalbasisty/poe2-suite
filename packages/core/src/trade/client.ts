import { PolicyLimiter, type LimiterOptions, type PolicyStatus } from "./ratelimit.ts";
import type { FetchResponse, League, Listing, SearchResponse, StatsResponse, TradeQuery } from "./types.ts";

export interface TradeClientOptions {
  /** Descriptive User-Agent with contact info. GGG asks every tool to set one. */
  userAgent: string;
  /** Optional pathofexile.com session cookie. */
  poesessid?: string;
  baseUrl?: string;
  realm?: "poe2";
  fetch?: typeof fetch;
  limiter?: LimiterOptions;
  /** Pace for poe.ninja, which sends no rate-limit headers. Default 10 requests / 5 s. */
  ninjaLimiter?: LimiterOptions;
}

export class TradeApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: string,
    url: string,
  ) {
    super(`pathofexile.com returned ${status} for ${url}: ${body.slice(0, 300)}`);
    this.name = "TradeApiError";
  }
}

/** The fetch endpoint takes at most 10 listing ids per call. */
export const FETCH_CHUNK = 10;

export class TradeClient {
  readonly baseUrl: string;
  readonly realm: string;
  private readonly opts: TradeClientOptions;
  private readonly fetchImpl: typeof fetch;
  /** Separate buckets: GGG limits search, fetch and static data with separate policies. */
  readonly limiters: Record<"search" | "fetch" | "data" | "stash" | "ninja", PolicyLimiter>;

  constructor(opts: TradeClientOptions) {
    if (!opts.userAgent) throw new Error("TradeClient needs a userAgent");
    this.opts = opts;
    this.baseUrl = (opts.baseUrl ?? "https://www.pathofexile.com").replace(/\/$/, "");
    this.realm = opts.realm ?? "poe2";
    this.fetchImpl = opts.fetch ?? fetch;
    this.limiters = {
      search: new PolicyLimiter("search", opts.limiter),
      fetch: new PolicyLimiter("fetch", opts.limiter),
      data: new PolicyLimiter("data", opts.limiter),
      stash: new PolicyLimiter("stash", opts.limiter),
      // poe.ninja sends no rate-limit headers; stay polite with a fixed pace.
      ninja: new PolicyLimiter("ninja", { safetyMargin: 0, initialTier: { maxHits: 10, periodSec: 5, penaltySec: 0 }, ...opts.ninjaLimiter }),
    };
  }

  /** GET JSON from pathofexile.com (path) or any absolute URL, through the bucket's limiter. */
  getJson<T>(bucket: keyof TradeClient["limiters"], pathOrUrl: string): Promise<T> {
    return this.request<T>(bucket, pathOrUrl);
  }

  private async request<T>(bucket: keyof TradeClient["limiters"], path: string, init: RequestInit = {}): Promise<T> {
    const url = /^https?:/.test(path) ? path : `${this.baseUrl}${path}`;
    const toGgg = url.startsWith(this.baseUrl);
    const headers: Record<string, string> = {
      "User-Agent": this.opts.userAgent,
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    };
    if (this.opts.poesessid && toGgg) headers.Cookie = `POESESSID=${this.opts.poesessid}`;
    return this.limiters[bucket].schedule(async () => {
      const res = await this.fetchImpl(url, { ...init, headers });
      const getter = (n: string) => res.headers.get(n);
      if (res.status === 429) return { value: undefined as T, headers: getter, status: 429 };
      const text = await res.text();
      if (!res.ok) throw new TradeApiError(res.status, text, url);
      return { value: JSON.parse(text) as T, headers: getter, status: res.status };
    });
  }

  async leagues(): Promise<League[]> {
    const r = await this.request<{ result: League[] }>("data", "/api/trade2/data/leagues");
    return r.result.filter((l) => !l.realm || l.realm === this.realm);
  }

  stats(): Promise<StatsResponse> {
    return this.request<StatsResponse>("data", "/api/trade2/data/stats");
  }

  search(league: string, query: TradeQuery): Promise<SearchResponse> {
    return this.request<SearchResponse>("search", `/api/trade2/search/${this.realm}/${encodeURIComponent(league)}`, {
      method: "POST",
      body: JSON.stringify(query),
    });
  }

  /** Fetch listing details. Splits into chunks of 10 (the API maximum). */
  async fetchListings(ids: string[], queryId: string): Promise<Listing[]> {
    const out: Listing[] = [];
    for (let i = 0; i < ids.length; i += FETCH_CHUNK) {
      const chunk = ids.slice(i, i + FETCH_CHUNK);
      const r = await this.request<FetchResponse>(
        "fetch",
        `/api/trade2/fetch/${chunk.join(",")}?query=${encodeURIComponent(queryId)}&realm=${this.realm}`,
      );
      for (const l of r.result) if (l) out.push(l);
    }
    return out;
  }

  /** Link a human can open to see the same search on the trade site. */
  searchUrl(league: string, searchId: string): string {
    return `${this.baseUrl}/trade2/search/${this.realm}/${encodeURIComponent(league)}/${searchId}`;
  }

  rateLimitStatus(): PolicyStatus[] {
    return Object.values(this.limiters).map((l) => l.status());
  }
}
