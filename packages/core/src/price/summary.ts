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
  /** Listings, including ones the same seller repeated. */
  count: number;
  /** Distinct sellers behind the numbers below (one account's copies count once). */
  sellers: number;
  min: number;
  median: number;
  /** Average of the cheapest few non-outlier listings, one per seller: what you would list at. */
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
 * Mark cheap outliers: listings far below the market. Compared against the whole set, not the next
 * few listings — a block of bait prices from one seller then hides itself, because each of its
 * copies is judged by its equally cheap neighbours.
 */
function markOutliers(points: PricePoint[]): void {
  if (!points.length) return;
  // Reference the market, not the listings: each seller counts at their own cheapest price, so a block
  // of cheap copies cannot move the median it is judged against, even when it is most of the page.
  const ref = median(cheapestPerSeller(points));
  for (const p of points) if (p.perUnit < ref * 0.5) p.outlier = true;
}

/** One account's copies are one data point, at that seller's cheapest price. */
function cheapestPerSeller(points: { account: string; perUnit: number }[]): number[] {
  const bySeller = new Map<string, number>();
  for (const p of points) {
    const seen = bySeller.get(p.account);
    if (seen === undefined || p.perUnit < seen) bySeller.set(p.account, p.perUnit);
  }
  return [...bySeller.values()].sort((a, b) => a - b);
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
    const prices = cheapestPerSeller(ps.filter((p) => !p.outlier));
    if (!prices.length) continue;
    const sample = prices.slice(0, sampleSize);
    byCurrency.push({
      currency,
      count: ps.length,
      sellers: prices.length,
      min: prices[0]!,
      median: median(prices),
      suggested: sample.reduce((a, b) => a + b, 0) / sample.length,
    });
  }
  byCurrency.sort((a, b) => b.count - a.count);

  const summary: PriceSummary = { listings: points, byCurrency, mainCurrency: byCurrency[0]?.currency };

  const rates = opts.rates;
  if (rates && opts.baseCurrency) {
    // Convert every listing into the base currency and take one combined suggestion, still one vote
    // per seller so a single account cannot move the price.
    const conv = cheapestPerSeller(
      points.filter((p) => !p.outlier && rates[p.currency]).map((p) => ({ account: p.account, perUnit: p.perUnit * rates[p.currency]! })),
    );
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
      confidence: confidence(byCurrency[0].sellers),
    };
  }
  return summary;
}

/** Confidence follows independent sellers, not listings: ten copies from one account are one opinion. */
function confidence(sellers: number): "low" | "medium" | "high" {
  return sellers >= 10 ? "high" : sellers >= 4 ? "medium" : "low";
}
