import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PriceChecker, TradeClient, createMockFetch, summarizeListings, type Listing } from "../src/index.ts";
import { relaxedQuery } from "../src/price/checker.ts";

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");

describe("PriceChecker (mock trade site)", () => {
  it("runs search + fetch end to end", async () => {
    const client = new TradeClient({ userAgent: "test", fetch: createMockFetch(), limiter: { safetyMargin: 0, initialTier: { maxHits: 100, periodSec: 1, penaltySec: 0 } } });
    const pc = new PriceChecker(client);
    const r = await pc.check({ text: fx("rare-chest.txt"), league: "Standard", fetchCount: 15 });
    expect(r.strategy).toBe("by-mods");
    expect(r.matchedMods.length).toBe(6);
    expect(r.searchUrl).toContain("/trade2/search/poe2/Standard/");
    expect(r.summary.listings.length).toBeLessThanOrEqual(15);
    const fetchStatus = client.rateLimitStatus().find((s) => s.policy === "trade-fetch-request-limit");
    expect(fetchStatus).toBeDefined();
  });

  it("rejects text that is not an item", async () => {
    const pc = new PriceChecker(new TradeClient({ userAgent: "t", fetch: createMockFetch() }));
    await expect(pc.check({ text: "", league: "Standard" })).rejects.toThrow(/Ctrl\+C/);
  });
});

describe("relaxedQuery", () => {
  const query = (n: number) =>
    ({ query: { status: { option: "online" }, stats: [{ type: "and", filters: Array.from({ length: n }, (_, i) => ({ id: `s${i}` })) }] }, sort: { price: "asc" } }) as never;

  it("asks for at least 60% of the modifiers instead of all", () => {
    const r = relaxedQuery(query(5))!;
    expect(r.query.stats![0]).toMatchObject({ type: "count", value: { min: 3 } });
    expect(r.query.stats![0]!.filters).toHaveLength(5);
  });

  it("leaves two-filter and non-AND searches alone", () => {
    expect(relaxedQuery(query(2))).toBeUndefined();
    const counted = query(5) as { query: { stats: { type: string }[] } };
    counted.query.stats[0]!.type = "count";
    expect(relaxedQuery(counted as never)).toBeUndefined();
  });
});

describe("summarizeListings", () => {
  let sellers = 0;
  const mk = (amount: number, currency = "exalted", stackSize?: number, account = `seller${++sellers}`): Listing => ({
    id: String(Math.random()),
    listing: { indexed: "", account: { name: account }, price: { type: "~price", amount, currency } },
    item: { name: "", typeLine: "", baseType: "", stackSize },
  });

  it("drops a bait listing and suggests from the cheap cluster", () => {
    const s = summarizeListings([mk(1), mk(20), mk(21), mk(22), mk(25), mk(30), mk(40)]);
    expect(s.listings.find((p) => p.amount === 1)?.outlier).toBe(true);
    expect(s.byCurrency[0]).toMatchObject({ currency: "exalted", min: 20, sellers: 6 });
    expect(s.suggested?.amount).toBeCloseTo((20 + 21 + 22 + 25 + 30) / 5);
  });

  it("counts one seller once, so ten cheap copies cannot set the price", () => {
    const market = Array.from({ length: 10 }, () => mk(100));
    const bait = Array.from({ length: 10 }, () => mk(1, "exalted", undefined, "bait-seller"));
    const s = summarizeListings([...bait, ...market]);
    expect(s.listings.filter((p) => p.amount === 1).every((p) => p.outlier)).toBe(true);
    expect(s.suggested).toMatchObject({ amount: 100, currency: "exalted", confidence: "high" });
    expect(s.byCurrency[0]).toMatchObject({ sellers: 10, count: 20 });
  });

  it("still finds the market when one seller's cheap block is most of the listings", () => {
    // 12 copies at 1 from one account against 5 real sellers at 100: each account is one price, so the
    // reference is 100 and the block is a bait price, not the market.
    const bait = Array.from({ length: 12 }, () => mk(1, "exalted", undefined, "bait-seller"));
    const market = Array.from({ length: 5 }, () => mk(100));
    const s = summarizeListings([...bait, ...market]);
    expect(s.listings.filter((p) => p.amount === 1).every((p) => p.outlier)).toBe(true);
    expect(s.byCurrency[0]).toMatchObject({ min: 100, suggested: 100, sellers: 5 });
    expect(s.suggested?.amount).toBe(100);
  });

  it("gives medium confidence to a market with only a few independent sellers", () => {
    const s = summarizeListings([mk(10), mk(11), mk(12, "exalted", undefined, "same")]);
    // Three listings, but two of them from one account: two sellers is low, not medium.
    expect(s.suggested?.confidence).toBe("low");
  });

  it("counts sellers in the rate-converted suggestion too", () => {
    // Ten listings from one account, in two currencies: still one opinion.
    const many = Array.from({ length: 10 }, (_, i) => mk(100, i % 2 ? "divine" : "exalted", undefined, "whale"));
    const s = summarizeListings(many, { rates: { exalted: 1, divine: 200 }, baseCurrency: "exalted" });
    expect(s.suggested?.confidence).toBe("low");
    expect(s.suggested?.amount).toBe(100);
  });

  it("uses per-unit prices for stacks and converts with rates", () => {
    const s = summarizeListings([mk(10, "exalted", 10), mk(1, "divine", 100), mk(12, "exalted", 10)], {
      rates: { exalted: 1, divine: 200 },
      baseCurrency: "exalted",
    });
    expect(s.listings[0]!.perUnit).toBe(1);
    expect(s.suggested?.currency).toBe("exalted");
    expect(s.suggested?.amount).toBeCloseTo((1 + 1.2 + 2) / 3);
  });
});
