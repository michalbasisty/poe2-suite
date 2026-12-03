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
  const mk = (amount: number, currency = "exalted", stackSize?: number): Listing => ({
    id: String(Math.random()),
    listing: { indexed: "", account: { name: "a" }, price: { type: "~price", amount, currency } },
    item: { name: "", typeLine: "", baseType: "", stackSize },
  });

  it("drops a bait listing and suggests from the cheap cluster", () => {
    const s = summarizeListings([mk(1), mk(20), mk(21), mk(22), mk(25), mk(30), mk(40)]);
    expect(s.listings.find((p) => p.amount === 1)?.outlier).toBe(true);
    expect(s.byCurrency[0]).toMatchObject({ currency: "exalted", min: 20 });
    expect(s.suggested?.amount).toBeCloseTo((20 + 21 + 22 + 25 + 30) / 5);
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
