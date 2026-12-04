import { describe, expect, it } from "vitest";
import {
  createMockFetch,
  ManualPrices,
  NinjaPrices,
  overrideKey,
  parseNinjaOverview,
  PriceChecker,
  TradeClient,
  TradePrices,
} from "../src/index.ts";

const client = () =>
  new TradeClient({ userAgent: "test", fetch: createMockFetch(), limiter: { safetyMargin: 0, initialTier: { maxHits: 100, periodSec: 1, penaltySec: 0 } }, ninjaLimiter: { initialTier: { maxHits: 100, periodSec: 1, penaltySec: 0 } } });

describe("poe.ninja parsing", () => {
  it("reads the exchange shape and its rates", () => {
    const r = parseNinjaOverview(
      { core: { primary: "exalted", rates: { divine: 0.0025 } }, items: [{ id: "a", name: "Divine Orb" }], lines: [{ id: "a", primaryValue: 400 }] },
      "exchange",
    );
    expect(r.entries[0]).toMatchObject({ key: "type:divine orb", amount: 400, currency: "exalted" });
    expect(r.rates!.divine).toBeCloseTo(400);
  });

  it("reads the item overview shape", () => {
    const r = parseNinjaOverview({ lines: [{ name: "Blackheart", chaosValue: 30, divineValue: 0.1 }] }, "unique");
    expect(r.entries[0]).toMatchObject({ key: "unique:blackheart", amount: 30, currency: "chaos" });
  });
});

describe("ninja prices", () => {
  it("reports the league's currency rates", async () => {
    const ninja = new NinjaPrices(client(), { exchangeTypes: ["Currency"], uniqueTypes: ["UniqueAccessory"] });
    const rates = await ninja.rates("Standard");
    expect(rates.divine).toBeCloseTo(380);
  });
});

describe("manual overrides", () => {
  const rare = (base: string, mod: string) => ({
    itemClass: "Sword",
    rarity: "Rare" as const,
    name: "Doom Edge",
    baseType: base,
    corrupted: false,
    unidentified: false,
    mirrored: false,
    properties: [],
    requirements: {},
    mods: [{ text: mod, source: "explicit" as const, values: [10] }],
    unparsed: [],
  });

  it("keys an override by the item's own mods, not just its base", () => {
    const a = overrideKey(rare("Expert Blade", "+10 to Strength"));
    const b = overrideKey(rare("Expert Blade", "+20 to Dexterity"));
    expect(a).not.toBe(b);
    expect(a).toBe(overrideKey(rare("Expert Blade", "+10 to Strength")));
    // A unique or currency is one thing wherever it drops.
    expect(overrideKey({ ...rare("X", "+1"), rarity: "Unique", name: "Blackheart" })).toBe("unique:blackheart");
  });

  it("applies an override only in the league it was set in", async () => {
    const item = rare("Expert Blade", "+10 to Strength");
    const prices = { [`Standard|${overrideKey(item)}`]: { amount: 7, currency: "exalted" } };
    const inStandard = await new ManualPrices(prices, "Standard").priceMany([{ id: "a", item, quantity: 1 }], "Standard");
    const inLeague = await new ManualPrices(prices, "Standard").priceMany([{ id: "a", item, quantity: 1 }], "Dawn of the Hunt");
    expect(inStandard.get("a")).toMatchObject({ amount: 7, source: "manual" });
    expect(inLeague.size).toBe(0);
  });
});

describe("trade lookups", () => {
  it("looks up uniques and rolled rares, and leaves plain bases alone", async () => {
    const item = (id: string, rarity: "Unique" | "Normal" | "Rare", mods: number) => ({
      id,
      quantity: 1,
      item: {
        itemClass: "Rings",
        rarity,
        name: id,
        baseType: "Iron Ring",
        corrupted: false,
        unidentified: false,
        mirrored: false,
        properties: [],
        requirements: {},
        mods: Array.from({ length: mods }, (_, i) => ({ text: `mod ${i}`, source: "explicit" as const, values: [i + 1] })),
        unparsed: [],
      },
    });
    const looked: string[] = [];
    const checker = {
      checkParsed: async (it: { name: string }) => {
        looked.push(it.name);
        return { summary: { suggested: { amount: 1, currency: "exalted", confidence: "high" } } };
      },
    } as unknown as PriceChecker;
    const trade = new TradePrices(checker);
    const priced = await trade.priceMany([item("Blackheart", "Unique", 2), item("Plain Base", "Normal", 0), item("Rare Ring", "Rare", 5)], "L");
    expect(looked).toEqual(["Blackheart", "Rare Ring"]);
    expect(priced.get("Blackheart")).toMatchObject({ amount: 1, source: "trade" });
  });
});
