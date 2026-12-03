// @poe2/core: shared logic for the PoE 2 tool suite.
// Item parsing, trade API access and pricing live here so the price checker,
// stash pricer and build planner all use the same code.

export * from "./item/types.ts";
export { parseItemText, parseNumbers } from "./item/parse.ts";

export * from "./trade/types.ts";
export { TradeClient, TradeApiError, FETCH_CHUNK, type TradeClientOptions } from "./trade/client.ts";
export { PolicyLimiter, RateLimitedError, parseTiers, type RateTier, type PolicyStatus } from "./trade/ratelimit.ts";
export { StatIndex, toTemplate, type StatMatch } from "./trade/stats.ts";
export { buildQuery, tradeSearchLink, ITEM_CLASS_CATEGORY, type QueryOptions, type BuiltQuery } from "./trade/query.ts";
export { createMockFetch, MOCK_STATS } from "./trade/mock.ts";

export { summarizeListings, type PriceSummary, type SummaryOptions, type CurrencyStats, type PricePoint } from "./price/summary.ts";
export { PriceChecker, type PriceCheckRequest, type PriceCheckResult, type PreparedSearch, type StatsCache } from "./price/checker.ts";

export { parsedItemFromApi, type ApiItem } from "./item/from-api.ts";
export * from "./stash/types.ts";
export { splitItemTexts, stashFromItemTexts, stashFromJson, fetchStashWithSession } from "./stash/import.ts";
export {
  itemKey,
  overrideKey,
  ManualPrices,
  NinjaPrices,
  TradePrices,
  parseNinjaOverview,
  type PriceSource,
  type Rates,
  type NinjaOptions,
  type NinjaEntry,
  type TradeSourceOptions,
} from "./stash/sources.ts";
export { valueStash, sellList, snapshotOf, diffSnapshots, convert, type ValueOptions, type SellEntry } from "./stash/value.ts";
