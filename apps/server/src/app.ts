import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import { plannerRoutes } from "./planner.ts";
import { stashRoutes } from "./stash-routes.ts";
import type { JsonStore } from "./store.ts";
import { NinjaPrices, PriceChecker, RateLimitedError, TradeApiError, type ParsedItem, type StatsCache, type StatsResponse, type TradeClient } from "@poe2/core";

const STATS_TTL_MS = 24 * 3600 * 1000;

/** Currency, runes, fragments: traded in bulk, not through the item search. */
function isStackable(item: ParsedItem): boolean {
  return item.rarity === "Currency" || /stackable currency/i.test(item.itemClass);
}

/** Price one stackable from poe.ninja's exchange table (the same source the stash pricer uses). */
async function ninjaPrice(ninja: NinjaPrices, item: ParsedItem, league: string): Promise<{ amount: number; currency: string; confidence: "medium" } | undefined> {
  try {
    const p = (await ninja.priceMany([{ id: "unit", tabId: "", quantity: 1, item }], league)).get("unit");
    return p ? { amount: p.amount, currency: p.currency, confidence: "medium" } : undefined;
  } catch {
    return undefined;
  }
}

/** Stat definitions change only with patches: cache them on disk for a day. */
export function fileStatsCache(dir: string): StatsCache {
  const file = join(dir, "trade2-stats.json");
  return {
    async load() {
      try {
        const s = await stat(file);
        if (Date.now() - s.mtimeMs > STATS_TTL_MS) return undefined;
        return JSON.parse(await readFile(file, "utf8")) as StatsResponse;
      } catch {
        return undefined;
      }
    },
    async save(data) {
      await mkdir(dir, { recursive: true });
      await writeFile(file, JSON.stringify(data));
    },
  };
}

export function createApp(client: TradeClient, opts: { mock: boolean; directLookup: boolean; league: string; cache?: StatsCache; store: JsonStore; hasSession?: boolean }) {
  const checker = new PriceChecker(client, opts.cache);
  const ninja = new NinjaPrices(client);
  const app = new Hono();

  // The API holds the user's stash and price overrides, and binding 127.0.0.1 does not stop a page
  // in a browser from posting to it. Only this machine, only our own pages, only JSON bodies.
  const port = process.env.PORT || "8787";
  const origins = new Set([
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "http://127.0.0.1:5174",
    "http://localhost:5174",
  ]);
  app.use("*", async (c, next) => {
    const host = (c.req.header("host") ?? "").toLowerCase();
    if (host && !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)) {
      return c.json({ error: "This API only answers requests addressed to this machine." }, 403);
    }
    const origin = c.req.header("origin");
    if (origin && !origins.has(origin)) return c.json({ error: "Cross-site request refused." }, 403);
    if (/^(POST|PUT|PATCH|DELETE)$/.test(c.req.method) && !(c.req.header("content-type") ?? "").includes("application/json")) {
      return c.json({ error: "Send application/json." }, 415);
    }
    await next();
  });

  app.onError((err, c) => {
    if (err instanceof RateLimitedError) {
      c.header("Retry-After", String(err.retryAfterSec));
      return c.json({ error: err.message, retryAfterSec: err.retryAfterSec }, 429);
    }
    if (err instanceof TradeApiError) return c.json({ error: err.message, upstreamStatus: err.status }, 502);
    return c.json({ error: err.message }, 400);
  });

  plannerRoutes(app);
  app.get("/api/health", (c) => c.json({ ok: true, mock: opts.mock, directLookup: opts.directLookup, defaultLeague: opts.league }));
  // The league list comes from GGG and can be rate limited or offline; the dropdown must still work,
  // so a cached list is served when the call fails, and known leagues are the last resort.
  const KNOWN_LEAGUES = ["Standard", "Hardcore", "Runes of Aldur", "HC Runes of Aldur", "Forbidden Rites", "HC Forbidden Rites"];
  let leaguesCache: { at: number; ids: string[] } | undefined;
  app.get("/api/leagues", async (c) => {
    try {
      const ids = (await client.leagues()).map((l) => l.id);
      leaguesCache = { at: Date.now(), ids };
      return c.json({ leagues: ids.map((id) => ({ id })), source: opts.mock ? "mock" : "trade", mock: opts.mock });
    } catch (e) {
      if (leaguesCache && Date.now() - leaguesCache.at < 24 * 3600 * 1000) {
        return c.json({ leagues: leaguesCache.ids.map((id) => ({ id })), source: "cache", note: (e as Error).message, mock: opts.mock });
      }
      return c.json({ leagues: KNOWN_LEAGUES.map((id) => ({ id })), source: "builtin", note: (e as Error).message, mock: opts.mock });
    }
  });
  app.get("/api/rate-limit", (c) => c.json({ policies: client.rateLimitStatus() }));

  type Body = {
    text?: string;
    league?: string;
    modRange?: number;
    enabledStatIds?: string[];
    matchItemLevel?: boolean;
    matchBaseType?: boolean;
    fetchCount?: number;
    rates?: Record<string, number>;
    baseCurrency?: string;
  };
  const queryOpts = (b: Body) => ({
    modRange: b.modRange,
    enabledStatIds: b.enabledStatIds,
    matchItemLevel: b.matchItemLevel,
    matchBaseType: b.matchBaseType,
  });

  // Build the search and a link to it on the trade site. No trade search is made.
  app.post("/api/search-link", async (c) => {
    const body = await c.req.json<Body>();
    if (!body.text?.trim()) return c.json({ error: "Paste an item (Ctrl+C in game) into `text`." }, 400);
    const { built: _built, ...prep } = await checker.prepare({ text: body.text, league: body.league || opts.league, query: queryOpts(body) });
    return c.json({ ...prep, mock: opts.mock });
  });

  app.post("/api/price-check", async (c) => {
    if (!opts.directLookup)
      return c.json({ error: "Direct lookups are turned off (POE2_DIRECT_LOOKUP=0). Use the trade-site link instead." }, 403);
    const body = await c.req.json<{
      text?: string;
      league?: string;
      modRange?: number;
      enabledStatIds?: string[];
      matchItemLevel?: boolean;
      matchBaseType?: boolean;
      fetchCount?: number;
      rates?: Record<string, number>;
      baseCurrency?: string;
    }>();
    if (!body.text?.trim()) return c.json({ error: "Paste an item (Ctrl+C in game) into `text`." }, 400);
    const league = body.league || opts.league;
    const prepared = await checker.prepare({ text: body.text, league, query: queryOpts(body) });
    // Currency, runes and fragments: the item search matches waystone-priced noise, so price
    // them from poe.ninja's exchange table instead.
    if (isStackable(prepared.item)) {
      const { built: _built, ...prep } = prepared;
      const price = await ninjaPrice(ninja, prepared.item, league);
      return c.json({
        ...prep,
        searchId: "",
        searchUrl: prep.tradeLink,
        total: 0,
        summary: {
          listings: [],
          byCurrency: price ? [{ currency: price.currency, count: 1, sellers: 1, min: price.amount, median: price.amount, suggested: price.amount }] : [],
          mainCurrency: price?.currency,
          suggested: price,
        },
        mock: opts.mock,
      });
    }
    const result = await checker.price(prepared, {
      league,
      fetchCount: body.fetchCount,
      query: queryOpts(body),
      summary: { rates: body.rates, baseCurrency: body.baseCurrency },
    });
    return c.json({ ...result, mock: opts.mock });
  });

  app.route(
    "/api/stash",
    stashRoutes({ client, checker, store: opts.store, league: opts.league, directLookup: opts.directLookup, hasSession: !!opts.hasSession }),
  );

  return app;
}
