import type { PriceSource, Rates } from "./sources.ts";
import type { PricedItem, Snapshot, Stash, StashValuation, TabValue, UnitPrice } from "./types.ts";

export interface ValueOptions {
  /** Currency to report totals in. Default "exalted". */
  baseCurrency?: string;
  /** Value of 1 unit of each currency in baseCurrency, e.g. { divine: 380, chaos: 1/12 }. */
  rates?: Rates;
  /** Called as each source finishes, for progress display. */
  onProgress?: (source: string, priced: number) => void;
}

/**
 * Convert an amount between currencies with a rates table whose values are all expressed
 * in the same (any) unit. Returns undefined when a rate is missing.
 */
export function convert(amount: number, from: string, to: string, rates: Rates): number | undefined {
  if (from === to) return amount;
  const f = rates[from];
  const t = rates[to];
  if (!f || !t) return undefined;
  return (amount * f) / t;
}

/**
 * Price every item in the stash. Sources are tried in order and the first price wins, so put
 * the most trusted first (manual overrides, then poe.ninja, then trade lookups). Later sources
 * only see the items earlier ones could not price.
 */
export async function valueStash(stash: Stash, sources: PriceSource[], opts: ValueOptions = {}): Promise<StashValuation> {
  const base = opts.baseCurrency ?? "exalted";
  const rates: Rates = { [base]: 1, ...(opts.rates ?? {}) };
  const all = stash.tabs.flatMap((t) => t.items);
  const prices = new Map<string, UnitPrice>();
  for (const src of sources) {
    const remaining = all.filter((s) => !prices.has(s.id));
    if (!remaining.length) break;
    const got = await src.priceMany(remaining, stash.league);
    for (const [id, p] of got) if (!prices.has(id)) prices.set(id, p);
    opts.onProgress?.(src.name, got.size);
  }

  const items: PricedItem[] = all.map((s) => {
    const price = prices.get(s.id);
    const unit = price ? convert(price.amount, price.currency, base, rates) : undefined;
    return { ...s, price, value: unit === undefined ? undefined : unit * s.quantity };
  });

  const tabs: TabValue[] = stash.tabs.map((t) => {
    const its = items.filter((i) => i.tabId === t.id);
    return {
      tabId: t.id,
      name: t.name,
      items: its.length,
      priced: its.filter((i) => i.value !== undefined).length,
      value: its.reduce((a, i) => a + (i.value ?? 0), 0),
    };
  });
  const byRarity: Record<string, number> = {};
  for (const i of items) if (i.value) byRarity[i.item.rarity] = (byRarity[i.item.rarity] ?? 0) + i.value;

  return {
    league: stash.league,
    baseCurrency: base,
    total: tabs.reduce((a, t) => a + t.value, 0),
    tabs,
    byRarity,
    items: items.sort((a, b) => (b.value ?? -1) - (a.value ?? -1)),
    unpriced: items.filter((i) => i.value === undefined).length,
    at: new Date().toISOString(),
  };
}

export interface SellEntry {
  item: PricedItem;
  /** Text for the in-game price note, e.g. "~price 3 divine". */
  note: string;
  /** Total value in base currency. */
  value: number;
}

/**
 * Items worth listing: total value at or above `minValue` (base currency), most valuable first.
 * Currency items are left out unless includeCurrency is set.
 * The note uses the bigger currency when the price is at least 1 of it, so it reads naturally.
 */
export function sellList(
  v: StashValuation,
  opts: { minValue?: number; rates?: Rates; noteCurrencies?: string[]; undercut?: number; includeCurrency?: boolean } = {},
): SellEntry[] {
  const min = opts.minValue ?? 1;
  const rates: Rates = { [v.baseCurrency]: 1, ...(opts.rates ?? {}) };
  const order = (opts.noteCurrencies ?? ["divine", v.baseCurrency]).filter((c) => rates[c]);
  const undercut = opts.undercut ?? 0.95;
  return v.items
    .filter((i): i is PricedItem & { value: number } => (i.value ?? 0) >= min)
    // Currency is sold on the in-game Currency Exchange, not with price notes.
    .filter((i) => opts.includeCurrency || i.item.rarity !== "Currency")
    .map((item) => {
      const unitBase = (item.value / item.quantity) * undercut;
      let note = `~price ${round(unitBase)} ${v.baseCurrency}`;
      for (const c of order) {
        const amt = convert(unitBase, v.baseCurrency, c, rates);
        if (amt !== undefined && amt >= 1) {
          note = `~price ${round(amt)} ${c}`;
          break;
        }
      }
      return { item, note, value: item.value };
    });
}

function round(n: number): number {
  return n >= 10 ? Math.round(n) : Math.round(n * 10) / 10;
}

export function snapshotOf(v: StashValuation): Snapshot {
  return {
    at: v.at,
    league: v.league,
    baseCurrency: v.baseCurrency,
    total: v.total,
    tabs: v.tabs.map((t) => ({ tabId: t.tabId, name: t.name, value: t.value })),
  };
}

/** Change between two snapshots, total and per tab. */
export function diffSnapshots(prev: Snapshot, next: Snapshot) {
  const prevTabs = new Map(prev.tabs.map((t) => [t.tabId, t.value]));
  return {
    from: prev.at,
    to: next.at,
    total: next.total - prev.total,
    tabs: next.tabs.map((t) => ({ tabId: t.tabId, name: t.name, change: t.value - (prevTabs.get(t.tabId) ?? 0) })),
  };
}
