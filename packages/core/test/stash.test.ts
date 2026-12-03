import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createMockFetch,
  diffSnapshots,
  ManualPrices,
  NinjaPrices,
  overrideKey,
  parsedItemFromApi,
  parseNinjaOverview,
  PriceChecker,
  sellList,
  snapshotOf,
  splitItemTexts,
  stashFromItemTexts,
  stashFromJson,
  TradeClient,
  TradePrices,
  valueStash,
  type PriceSource,
  type StashItem,
} from "../src/index.ts";

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");
const client = () =>
  new TradeClient({ userAgent: "test", fetch: createMockFetch(), limiter: { safetyMargin: 0, initialTier: { maxHits: 100, periodSec: 1, penaltySec: 0 } }, ninjaLimiter: { initialTier: { maxHits: 100, periodSec: 1, penaltySec: 0 } } });

describe("stash import", () => {
  it("splits pasted item texts", () => {
    const text = [fx("rare-chest.txt"), fx("unique.txt"), fx("currency.txt")].join("\n\n");
    expect(splitItemTexts(text)).toHaveLength(3);
    const s = stashFromItemTexts(text, "Standard");
    expect(s.tabs[0]!.items.map((i) => i.quantity)).toEqual([1, 1, 7]);
  });

  it("reads a character-window stash tab response", () => {
    const s = stashFromJson(JSON.parse(fx("stash-tab.json")), "Standard");
    expect(s.tabs).toHaveLength(1);
    expect(s.tabs[0]).toMatchObject({ name: "Dump", index: 1 });
    expect(s.tabs[0]!.items).toHaveLength(5);
  });

  it("converts GGG item JSON into the shared ParsedItem shape", () => {
    const raw = JSON.parse(fx("stash-tab.json")).items[3];
    const it = parsedItemFromApi(raw);
    expect(it).toMatchObject({ rarity: "Rare", name: "Doom Shell", baseType: "Expert Hexer's Robe", itemClass: "Body Armours", itemLevel: 79, quality: 20 });
    expect(it.requirements).toEqual({ Level: 65, Int: 121 });
    expect(it.mods[0]).toEqual({ text: "+12% to Fire Resistance", source: "rune", values: [12] });
    expect(it.mods.map((m) => m.text)).toContain("+98 to maximum Energy Shield");
  });
});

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
    const inStandard = await new ManualPrices(prices, "Standard").priceMany([{ id: "a", tabId: "t", item, quantity: 1 }], "Standard");
    const inLeague = await new ManualPrices(prices, "Standard").priceMany([{ id: "a", tabId: "t", item, quantity: 1 }], "Dawn of the Hunt");
    expect(inStandard.get("a")).toMatchObject({ amount: 7, source: "manual" });
    expect(inLeague.size).toBe(0);
  });
});

describe("valueStash", () => {
  it("prices with manual > ninja > trade, converts and totals", async () => {
    const c = client();
    const ninja = new NinjaPrices(c, { exchangeTypes: ["Currency"], uniqueTypes: ["UniqueAccessory"] });
    const rates = await ninja.rates("Standard");
    const stash = stashFromJson(JSON.parse(fx("stash-tab.json")), "Standard");
    const manual = new ManualPrices({ "unique:blackheart": { amount: 5, currency: "exalted" } });
    const trade = new TradePrices(new PriceChecker(c), { maxLookups: 5 });
    const v = await valueStash(stash, [manual, ninja, trade], { baseCurrency: "exalted", rates });

    const byId = Object.fromEntries(v.items.map((i) => [i.id, i]));
    expect(byId.it1!.value).toBeCloseTo(3 * 380); // 3 divines
    expect(byId.it2!.value).toBeCloseTo(47);
    expect(byId.it3!.price).toMatchObject({ source: "manual", amount: 5 }); // override beats ninja's 3
    expect(byId.it4!.price?.source).toBe("trade");
    expect(byId.it5!.value).toBeUndefined();
    expect(v.unpriced).toBe(1);
    expect(v.total).toBeCloseTo(v.tabs[0]!.value);
    expect(v.items[0]!.id).toBe("it1"); // sorted by value
  });

  it("builds a sell list with readable price notes", async () => {
    const one = (id: string, amount: number, currency: string): [StashItem, PriceSource] => {
      const item: StashItem = { id, tabId: "t", quantity: 1, item: { itemClass: "", rarity: "Rare", name: id, baseType: "x", corrupted: false, unidentified: false, mirrored: false, properties: [], requirements: {}, mods: [], unparsed: [] } };
      return [item, { name: "fixed", priceMany: async (items) => new Map(items.filter((i) => i.id === id).map((i) => [i.id, { amount, currency, source: "fixed", confidence: "high", at: "" }])) }];
    };
    const [a, pa] = one("a", 800, "exalted");
    const [b, pb] = one("b", 20, "exalted");
    const [c] = one("c", 0, "exalted");
    const v = await valueStash({ league: "L", tabs: [{ id: "t", name: "T", index: 0, items: [a, b, c] }], importedAt: "", source: "item-text" }, [pa, pb], {
      rates: { divine: 400 },
    });
    const list = sellList(v, { minValue: 10, rates: { divine: 400 } });
    expect(list.map((l) => l.note)).toEqual(["~price 1.9 divine", "~price 19 exalted"]);
  });

  it("sends uniques to trade lookups, since poe.ninja has no PoE 2 unique prices", async () => {
    const item = (id: string, rarity: "Unique" | "Normal" | "Rare", mods: number): StashItem => ({
      id,
      tabId: "t",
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
        mods: Array.from({ length: mods }, (_, i) => ({ text: `mod ${i}`, source: "explicit", values: [i + 1] })),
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

  it("diffs snapshots", () => {    const d = diffSnapshots(
      { at: "1", league: "L", baseCurrency: "exalted", total: 100, tabs: [{ tabId: "a", name: "A", value: 100 }] },
      { at: "2", league: "L", baseCurrency: "exalted", total: 150, tabs: [{ tabId: "a", name: "A", value: 120 }, { tabId: "b", name: "B", value: 30 }] },
    );
    expect(d.total).toBe(50);
    expect(d.tabs).toEqual([
      { tabId: "a", name: "A", change: 20 },
      { tabId: "b", name: "B", change: 30 },
    ]);
  });

  it("snapshotOf keeps totals", async () => {
    const v = await valueStash({ league: "L", tabs: [], importedAt: "", source: "item-text" }, []);
    expect(snapshotOf(v)).toMatchObject({ total: 0, league: "L" });
  });
});
