import type { ParsedItem } from "../item/types.ts";
import type { PriceChecker } from "../price/checker.ts";
import type { TradeClient } from "../trade/client.ts";
import { RateLimitedError } from "../trade/ratelimit.ts";

/** What a price source can price: a stable id, the parsed item, and how many of it. */
export interface PricedItem {
  id: string;
  item: ParsedItem;
  quantity: number;
}

/** Price for one unit of an item, in a named currency. */
export interface UnitPrice {
  amount: number;
  currency: string;
  source: string;
  confidence: "low" | "medium" | "high";
  /** When the price was looked up (ISO). */
  at: string;
  detail?: string;
}

/** Key that identifies "the same thing" for bulk prices: unique name, else base type (+ gem level). */
export function itemKey(item: ParsedItem): string {
  if (item.rarity === "Unique") return `unique:${item.name || item.baseType}`.toLowerCase();
  if (item.rarity === "Gem") return `gem:${item.baseType}:${item.gemLevel ?? 1}`.toLowerCase();
  return `type:${item.baseType}`.toLowerCase();
}

/**
 * Key for a manual override. Two rares or magics on the same base are not worth the same, so their
 * own mod lines are part of the key; a unique or currency is one thing wherever it drops.
 */
export function overrideKey(item: ParsedItem): string {
  const key = itemKey(item);
  if (item.rarity !== "Rare" && item.rarity !== "Magic") return key;
  const sig = item.mods
    .map((m) => `${m.text}|${m.values.join(",")}`)
    .sort()
    .join(";");
  if (!sig) return key;
  let h = 2166136261;
  for (let i = 0; i < sig.length; i++) h = Math.imul(h ^ sig.charCodeAt(i), 16777619);
  return `${key}|${(h >>> 0).toString(36)}`;
}

export interface PriceSource {
  readonly name: string;
  /** Price what you can; leave the rest out of the map. Keyed by PricedItem.id. */
  priceMany(items: PricedItem[], league: string): Promise<Map<string, UnitPrice>>;
}

/** Currency rates relative to a base currency, e.g. { exalted: 1, divine: 380, chaos: 12 }. */
export type Rates = Record<string, number>;

// ---------------------------------------------------------------------------------------------
// Manual overrides

export class ManualPrices implements PriceSource {
  readonly name = "manual";
  /**
   * `prices` is keyed by "<league>|<overrideKey>". A key without a league prefix is still read, so
   * prices set before leagues were separated keep working.
   */
  constructor(
    private readonly prices: Record<string, { amount: number; currency: string }>,
    private readonly league?: string,
  ) {}
  async priceMany(items: PricedItem[], league?: string): Promise<Map<string, UnitPrice>> {
    const l = league ?? this.league ?? "";
    const out = new Map<string, UnitPrice>();
    for (const s of items) {
      const key = overrideKey(s.item);
      const p = this.prices[`${l}|${key}`] ?? this.prices[key];
      if (p) out.set(s.id, { ...p, source: this.name, confidence: "high", at: new Date().toISOString(), detail: "set by you" });
    }
    return out;
  }
}

// ---------------------------------------------------------------------------------------------
// poe.ninja bulk prices

export interface NinjaEntry {
  key: string;
  name: string;
  amount: number;
  currency: string;
}

/**
 * Read one poe.ninja overview response. Handles the shapes poe.ninja has used:
 *  - exchange overview: { core: { primary, rates }, lines: [{ id, primaryValue }], items: [{ id, name }] }
 *  - item overview:     { lines: [{ name, baseType?, gemLevel?, chaosValue, divineValue?, exaltedValue? }] }
 *  - currency overview: { lines: [{ currencyTypeName, chaosEquivalent }] }
 * Returns entries plus any currency rates the response carries.
 */
export function parseNinjaOverview(json: unknown, kind: "exchange" | "unique" | "gem"): { entries: NinjaEntry[]; rates?: Rates; primary?: string } {
  const j = json as {
    core?: { primary?: string; rates?: Record<string, number> };
    lines?: Record<string, unknown>[];
    items?: { id: string; name: string }[];
  };
  const entries: NinjaEntry[] = [];
  const lines = j.lines ?? [];
  if (j.core?.primary && j.items) {
    const names = new Map(j.items.map((i) => [i.id, i.name]));
    for (const l of lines) {
      const name = names.get(String(l.id));
      const v = Number(l.primaryValue);
      if (name && v > 0) entries.push({ key: `type:${name}`.toLowerCase(), name, amount: v, currency: j.core.primary });
    }
    // core.rates: how many of X one primary is worth -> invert into "value of X in primary".
    const rates: Rates = { [j.core.primary]: 1 };
    for (const [cur, perPrimary] of Object.entries(j.core.rates ?? {})) if (perPrimary > 0) rates[cur] = 1 / perPrimary;
    return { entries, rates, primary: j.core.primary };
  }
  for (const l of lines) {
    const name = String(l.name ?? l.currencyTypeName ?? "");
    if (!name) continue;
    const [amount, currency] =
      Number(l.exaltedValue) > 0
        ? [Number(l.exaltedValue), "exalted"]
        : Number(l.divineValue) > 0 && Number(l.divineValue) >= 1
          ? [Number(l.divineValue), "divine"]
          : [Number(l.chaosValue ?? l.chaosEquivalent), "chaos"];
    if (!(amount > 0)) continue;
    const key =
      kind === "unique" ? `unique:${name}` : kind === "gem" ? `gem:${name}:${Number(l.gemLevel ?? 1)}` : `type:${name}`;
    entries.push({ key: key.toLowerCase(), name, amount, currency });
  }
  return { entries };
}

export interface NinjaOptions {
  /** URL templates; {league} and {type} are filled in. Check poe.ninja's site if these move. */
  exchangeUrl?: string;
  exchangeTypes?: string[];
  itemUrl?: string;
  uniqueTypes?: string[];
  gemTypes?: string[];
  /** How long to keep a league's tables before refetching. Default 30 min. */
  ttlMs?: number;
}

const NINJA_DEFAULTS: Required<NinjaOptions> = {
  exchangeUrl: "https://poe.ninja/poe2/api/economy/exchange/current/overview?league={league}&type={type}",
  exchangeTypes: ["Currency", "Fragments", "Runes", "Essences", "SoulCores", "Omens", "Expedition", "Ritual", "Delirium", "Breach", "Abyss", "UncutGems", "LineageSupportGems", "Idols"],
  itemUrl: "https://poe.ninja/poe2/api/economy/stash/current/item/overview?league={league}&type={type}",
  // poe.ninja's PoE 2 item endpoint 404s (uniques have no bulk source any more), so uniques are
  // priced by trade lookups instead — see TradePrices below.
  uniqueTypes: [],
  gemTypes: [],
  ttlMs: 30 * 60 * 1000,
};

/**
 * Bulk prices from poe.ninja: currency-like items, fragments, runes, uniques. One fetch per
 * category per league, cached. Requests go through the client's "ninja" limiter.
 * NOTE: endpoint paths are best guesses for poe.ninja's PoE 2 API and are configurable.
 */
export class NinjaPrices implements PriceSource {
  readonly name = "poe.ninja";
  private readonly o: Required<NinjaOptions>;
  private cache = new Map<string, { at: number; table: Promise<Map<string, NinjaEntry>>; rates: Rates }>();
  /** Errors from the last load, per category, so the UI can say what didn't load. */
  readonly errors = new Map<string, string>();

  constructor(
    private readonly client: TradeClient,
    opts: NinjaOptions = {},
  ) {
    this.o = { ...NINJA_DEFAULTS, ...opts };
  }

  private load(league: string) {
    const hit = this.cache.get(league);
    if (hit && Date.now() - hit.at < this.o.ttlMs) return hit;
    const rates: Rates = {};
    const fill = (tpl: string, type: string) => tpl.replace("{league}", encodeURIComponent(league)).replace("{type}", encodeURIComponent(type));
    const jobs: [string, "exchange" | "unique" | "gem"][] = [
      ...this.o.exchangeTypes.map((t) => [fill(this.o.exchangeUrl, t), "exchange"] as [string, "exchange"]),
      ...this.o.uniqueTypes.map((t) => [fill(this.o.itemUrl, t), "unique"] as [string, "unique"]),
      ...this.o.gemTypes.map((t) => [fill(this.o.itemUrl, t), "gem"] as [string, "gem"]),
    ];
    const table = (async () => {
      const map = new Map<string, NinjaEntry>();
      this.errors.clear();
      for (const [url, kind] of jobs) {
        try {
          const r = parseNinjaOverview(await this.client.getJson("ninja", url), kind);
          for (const e of r.entries) map.set(e.key, e);
          if (r.rates) Object.assign(rates, r.rates);
        } catch (e) {
          this.errors.set(url, (e as Error).message);
        }
      }
      return map;
    })();
    const entry = { at: Date.now(), table, rates };
    this.cache.set(league, entry);
    return entry;
  }

  /** Currency rates poe.ninja reported for the league (value of 1 unit in its primary currency). */
  async rates(league: string): Promise<Rates> {
    const e = this.load(league);
    await e.table;
    return e.rates;
  }

  async priceMany(items: PricedItem[], league: string): Promise<Map<string, UnitPrice>> {
    const table = await this.load(league).table;
    const out = new Map<string, UnitPrice>();
    const at = new Date().toISOString();
    for (const s of items) {
      // Rares and magic items need a mod-aware lookup; poe.ninja only knows names/bases.
      if (s.item.rarity === "Rare" || s.item.rarity === "Magic") continue;
      const e = table.get(itemKey(s.item)) ?? (s.item.rarity === "Gem" ? table.get(`type:${s.item.baseType}`.toLowerCase()) : undefined);
      if (e) out.set(s.id, { amount: e.amount, currency: e.currency, source: this.name, confidence: "medium", at });
    }
    return out;
  }
}

// ---------------------------------------------------------------------------------------------
// Trade lookups for items bulk sources can't price (rares, magic, odd uniques)

export interface TradeSourceOptions {
  /** Max number of trade searches per valuation run. Each costs a search + a fetch. Default 15. */
  maxLookups?: number;
  /** Which items deserve a trade lookup. Default: identified rares with at least 3 mods. */
  filter?: (s: PricedItem) => boolean;
  fetchCount?: number;
}

export class TradePrices implements PriceSource {
  readonly name = "trade";
  /** Set when a run stopped early because of rate limits. */
  stoppedEarly?: string;
  /** Why an item got no price, so a valuation can say it instead of only counting it. */
  readonly reasons = new Map<string, string>();

  constructor(
    private readonly checker: PriceChecker,
    private readonly opts: TradeSourceOptions = {},
  ) {}

  async priceMany(items: PricedItem[], league: string): Promise<Map<string, UnitPrice>> {
    this.stoppedEarly = undefined;
    this.reasons.clear();
    const filter =
      this.opts.filter ??
      ((s) =>
        (s.item.rarity === "Rare" && !s.item.unidentified && s.item.mods.length >= 3) ||
        // Uniques have no bulk source: poe.ninja's PoE 2 item endpoint is gone, so one trade lookup each.
        s.item.rarity === "Unique");
    const todo = items.filter(filter).slice(0, this.opts.maxLookups ?? 15);
    const out = new Map<string, UnitPrice>();
    for (const s of todo) {
      try {
        const r = await this.checker.checkParsed(s.item, { league, fetchCount: this.opts.fetchCount ?? 10 });
        const sug = r.summary.suggested;
        if (sug) out.set(s.id, { amount: sug.amount, currency: sug.currency, source: this.name, confidence: sug.confidence, at: new Date().toISOString(), detail: r.searchUrl });
        else this.reasons.set(s.id, r.total === 0 ? "no listings match it" : "listings are unpriced or bait");
      } catch (e) {
        if (e instanceof RateLimitedError) {
          this.stoppedEarly = e.message;
          this.reasons.set(s.id, "rate limited");
          break;
        }
        // one bad item shouldn't stop the run
        this.reasons.set(s.id, `trade error: ${(e as Error).message}`);
      }
    }
    return out;
  }
}
