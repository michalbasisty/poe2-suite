import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import { plannerRoutes } from "./planner.ts";
import { stashRoutes } from "./stash-routes.ts";
import type { JsonStore } from "./store.ts";
import { PriceChecker, RateLimitedError, TradeApiError, type StatsCache, type StatsResponse, type TradeClient } from "@poe2/core";

const STATS_TTL_MS = 24 * 3600 * 1000;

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
  const app = new Hono();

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
  app.get("/api/leagues", async (c) => c.json({ leagues: await client.leagues(), mock: opts.mock }));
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
    const result = await checker.check({
      text: body.text,
      league: body.league || opts.league,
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
