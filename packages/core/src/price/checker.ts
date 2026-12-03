import { parseItemText } from "../item/parse.ts";
import type { ParsedItem } from "../item/types.ts";
import type { TradeClient } from "../trade/client.ts";
import { buildQuery, tradeSearchLink, type BuiltQuery, type QueryOptions } from "../trade/query.ts";
import { StatIndex } from "../trade/stats.ts";
import type { StatsResponse, TradeQuery } from "../trade/types.ts";
import { summarizeListings, type PriceSummary, type SummaryOptions } from "./summary.ts";

export interface PriceCheckRequest {
  text: string;
  league: string;
  query?: QueryOptions;
  summary?: SummaryOptions;
  /** How many listings to fetch details for (cheapest first). Default 20, max 50. */
  fetchCount?: number;
}

export interface PreparedSearch {
  item: ParsedItem;
  strategy: string;
  matchedMods: { text: string; statId: string; statText: string; min?: number; max?: number; enabled: boolean }[];
  unmatchedMods: string[];
  /** Opens this exact search on the official trade site. Needs no API call. */
  tradeLink: string;
  tradeQuery: unknown;
}

export interface PriceCheckResult extends PreparedSearch {
  searchId: string;
  searchUrl: string;
  total: number;
  summary: PriceSummary;
  /** True when nothing matched every modifier and prices come from a relaxed (count) search. */
  relaxed?: boolean;
}

export interface StatsCache {
  load(): Promise<StatsResponse | undefined>;
  save(data: StatsResponse): Promise<void>;
}

/** Glues parser -> stat matching -> search -> fetch -> summary. One instance per process. */
export class PriceChecker {
  private statIndex?: Promise<StatIndex>;

  constructor(
    private readonly client: TradeClient,
    private readonly cache?: StatsCache,
  ) {}

  stats(): Promise<StatIndex> {
    this.statIndex ??= (async () => {
      let data = await this.cache?.load();
      if (!data) {
        data = await this.client.stats();
        await this.cache?.save(data);
      }
      return new StatIndex(data);
    })().catch((e) => {
      this.statIndex = undefined; // let the next call retry
      throw e;
    });
    return this.statIndex;
  }

  /**
   * Parse the item and build the trade search, without searching. Safe to call when direct
   * lookups are off: only rares/magic items need the stat list (cached for a day).
   */
  async prepare(req: Omit<PriceCheckRequest, "fetchCount" | "summary">): Promise<PreparedSearch & { built: BuiltQuery }> {
    const item = parseItemText(req.text);
    if (!item.baseType && !item.name) throw new Error("Could not read an item from that text. Copy it in-game with Ctrl+C.");
    return this.prepareParsed(item, req);
  }

  /** Same as prepare, for an item that is already parsed (stash JSON, another app). */
  async prepareParsed(item: ParsedItem, req: { league: string; query?: QueryOptions }): Promise<PreparedSearch & { built: BuiltQuery }> {
    const needsStats = item.rarity === "Rare" || item.rarity === "Magic";
    const stats = needsStats ? await this.stats() : undefined;
    const built = buildQuery(item, stats, req.query);
    const filters = built.query.query.stats?.[0]?.filters ?? [];
    return {
      built,
      item,
      strategy: built.strategy,
      matchedMods: built.matched.map((m, i) => ({
        text: m.mod.text,
        statId: m.statId,
        statText: m.statText,
        min: filters[i]?.value?.min,
        max: filters[i]?.value?.max,
        enabled: !filters[i]?.disabled,
      })),
      unmatchedMods: built.unmatched,
      tradeLink: tradeSearchLink(req.league, built.query, this.client.baseUrl, this.client.realm),
      tradeQuery: built.query,
    };
  }

  /** Full price check: prepare, then search and fetch listings from the trade API. */
  async check(req: PriceCheckRequest): Promise<PriceCheckResult> {
    return this.price(await this.prepare(req), req);
  }

  /** Full price check for an already-parsed item. */
  async checkParsed(item: ParsedItem, req: Omit<PriceCheckRequest, "text">): Promise<PriceCheckResult> {
    return this.price(await this.prepareParsed(item, req), req);
  }

  /** Search and fetch for a prepared item. Public so callers can price currency another way first. */
  async price(prep: PreparedSearch & { built: BuiltQuery }, req: Omit<PriceCheckRequest, "text">): Promise<PriceCheckResult> {
    const { built, ...rest } = prep;
    return this.run({ built, ...rest }, req);
  }

  private async run({ built, ...prep }: PreparedSearch & { built: BuiltQuery }, req: Omit<PriceCheckRequest, "text">): Promise<PriceCheckResult> {
    let search = await this.client.search(req.league, built.query);
    let relaxed = false;
    // Nothing has every modifier: compare against items sharing most of them (60% or more).
    if (search.total === 0) {
      const looser = relaxedQuery(built.query);
      if (looser) {
        const alt = await this.client.search(req.league, looser);
        if (alt.total > 0) {
          search = alt;
          relaxed = true;
        }
      }
    }
    const n = Math.min(req.fetchCount ?? 20, 50, search.result.length);
    const listings = n ? await this.client.fetchListings(search.result.slice(0, n), search.id) : [];
    return {
      ...prep,
      searchId: search.id,
      searchUrl: this.client.searchUrl(req.league, search.id),
      total: search.total,
      summary: summarizeListings(listings, req.summary),
      ...(relaxed ? { relaxed } : {}),
    };
  }
}

/**
 * The same search as a "count" group: at least `fraction` of the modifiers instead of all of them.
 * Undefined when there are too few filters to relax (two filters already describe the item).
 */
export function relaxedQuery(query: TradeQuery, fraction = 0.6): TradeQuery | undefined {
  const group = query.query.stats?.[0];
  const filters = group?.filters.filter((f) => !f.disabled) ?? [];
  if (!group || group.type !== "and" || filters.length <= 2) return undefined;
  const min = Math.max(2, Math.ceil(filters.length * fraction));
  return { ...query, query: { ...query.query, stats: [{ type: "count", value: { min }, filters: group.filters }] } };
}
