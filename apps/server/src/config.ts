import { fileURLToPath } from "node:url";
import { createMockFetch, TradeClient, type TradeClientOptions } from "@poe2/core";

export const config = {
  port: Number(process.env.PORT ?? 8787),
  mock: process.env.POE2_MOCK === "1",
  /** On by default (Michał chose direct lookups). POE2_DIRECT_LOOKUP=0 = only build searches and open them on the trade site. */
  directLookup: process.env.POE2_DIRECT_LOOKUP !== "0",
  league: process.env.POE2_LEAGUE ?? "Standard",
  userAgent: process.env.POE2_USER_AGENT ?? "poe2-suite/0.1 (local prototype)",
  poesessid: process.env.POESESSID || undefined,
  /** Local data (imported stash, price overrides, net-worth snapshots). Mock mode uses its own folder. */
  dataDir: process.env.POE2_DATA_DIR ?? fileURLToPath(new URL(process.env.POE2_MOCK === "1" ? "../../../.data-mock/" : "../../../.data/", import.meta.url)),
  cacheDir: process.env.POE2_CACHE_DIR ?? fileURLToPath(new URL("../../../.cache/", import.meta.url)),
};

export function makeClient(): TradeClient {
  const opts: TradeClientOptions = { userAgent: config.userAgent, poesessid: config.poesessid };
  if (config.mock) opts.fetch = createMockFetch();
  return new TradeClient(opts);
}
