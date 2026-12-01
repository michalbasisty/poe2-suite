import type { Listing } from "../trade/types.ts";

export interface PricePoint {
  amount: number;
  currency: string;
  account: string;
  indexed: string;
  listingId: string;
  /** Price per unit for stackable items. */
  perUnit: number;
  /** True if we think this is a price-fix / bait listing and left it out of the stats. */
  outlier: boolean;
}

export interface CurrencyStats {
  currency: string;
  count: number;
  min: number;
  median: number;
  /** Average of the cheapest few non-outlier listings: what you would realistically list at. */
  suggested: number;
}

export interface PriceSummary {
  listings: PricePoint[];
  byCurrency: CurrencyStats[];
  /** Currency most listings are priced in. */
  mainCurrency?: string;
  /** Suggested price, in mainCurrency (or `baseCurrency` if rates were given). */
  suggested?: { amount: number; currency: string; confidence: "low" | "medium" | "high" };
}

export interface SummaryOptions {
  /** Value of each currency in units of baseCurrency, e.g. { divine: 300, exalted: 1 }. */
  rates?: Record<string, number>;
  baseCurrency?: string;
  /** How many of the cheapest listings the suggestion averages. Default 5. */
  sampleSize?: number;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/**
 * Mark cheap outliers: listings far below the cluster of the next few. Typical cause is a
 * seller "price fixing" with a bait price they won't honour, or a typo.
 */
function markOutliers(points: PricePoint[]): void {
  const values = points.map((p) => p.perUnit);
  for (let i = 0; i < points.length; i++) {
    const ahead = values.slice(i + 1, i + 6);
    if (ahead.length < 3) break;
    const ref = median(ahead);
    if (values[i]! < ref * 0.5) points[i]!.outlier = true;
    else break; // sorted ascending: once one is in range the rest are too
  }
}

export function summarizeListings(listings: Listing[], opts: SummaryOptions = {}): PriceSummary {
  const sampleSize = opts.sampleSize ?? 5;
  const points: PricePoint[] = [];
  for (const l of listings) {
    const p = l.listing.price;
    if (!p || !(p.amount > 0)) continue;
    const stack = l.item.stackSize && l.item.stackSize > 1 ? l.item.stackSize : 1;
    points.push({
      amount: p.amount,
      currency: p.currency,
      account: l.listing.account.name,
      indexed: l.listing.indexed,
      listingId: l.id,
      perUnit: p.amount / stack,
      outlier: false,
    });
  }

  const groups = new Map<string, PricePoint[]>();
  for (const p of points) groups.set(p.currency, [...(groups.get(p.currency) ?? []), p]);

  const byCurrency: CurrencyStats[] = [];
  for (const [currency, ps] of groups) {
    ps.sort((a, b) => a.perUnit - b.perUnit);
    markOutliers(ps);
    const clean = ps.filter((p) => !p.outlier).map((p) => p.perUnit);
    if (!clean.length) continue;
    const sample = clean.slice(0, sampleSize);
    byCurrency.push({
      currency,
      count: ps.length,
      min: clean[0]!,
      median: median(clean),
      suggested: sample.reduce((a, b) => a + b, 0) / sample.length,
    });
  }
  byCurrency.sort((a, b) => b.count - a.count);

  const summary: PriceSummary = { listings: points, byCurrency, mainCurrency: byCurrency[0]?.currency };

  const rates = opts.rates;
  if (rates && opts.baseCurrency) {
    // Convert every listing into the base currency and take one combined suggestion.
    const conv = points
      .filter((p) => !p.outlier && rates[p.currency])
      .map((p) => p.perUnit * rates[p.currency]!)
      .sort((a, b) => a - b);
    if (conv.length) {
      const sample = conv.slice(0, sampleSize);
      summary.suggested = {
        amount: sample.reduce((a, b) => a + b, 0) / sample.length,
        currency: opts.baseCurrency,
        confidence: confidence(conv.length),
      };
    }
  } else if (byCurrency[0]) {
    summary.suggested = {
      amount: byCurrency[0].suggested,
      currency: byCurrency[0].currency,
      confidence: confidence(byCurrency[0].count),
    };
  }
  return summary;
}

function confidence(n: number): "low" | "medium" | "high" {
  return n >= 10 ? "high" : n >= 4 ? "medium" : "low";
}
