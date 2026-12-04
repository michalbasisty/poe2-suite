import { Hono } from "hono";
import {
  diffSnapshots,
  fetchStashWithSession,
  overrideKey,
  ManualPrices,
  NinjaPrices,
  sellList,
  snapshotOf,
  stashFromItemTexts,
  stashFromJson,
  TradePrices,
  valueStash,
  type PriceChecker,
  type PriceSource,
  type Snapshot,
  type Stash,
  type TradeClient,
} from "@poe2/core";
import type { JsonStore } from "./store.ts";

type Overrides = Record<string, { amount: number; currency: string }>;

/** Merge newly imported tabs into the saved stash: same tab id replaces, new ids are added. */
function merge(prev: Stash | null, next: Stash): Stash {
  if (!prev || prev.league !== next.league) return next;
  const ids = new Set(next.tabs.map((t) => t.id));
  return { ...next, tabs: [...prev.tabs.filter((t) => !ids.has(t.id)), ...next.tabs].sort((a, b) => a.index - b.index) };
}

function summary(s: Stash | null) {
  if (!s) return { stash: null };
  return {
    stash: {
      league: s.league,
      importedAt: s.importedAt,
      source: s.source,
      tabs: s.tabs.map((t) => ({ id: t.id, name: t.name, index: t.index, type: t.type, items: t.items.length })),
    },
  };
}

export function stashRoutes(deps: {
  client: TradeClient;
  checker: PriceChecker;
  store: JsonStore;
  league: string;
  directLookup: boolean;
  hasSession: boolean;
}) {
  const { client, checker, store } = deps;
  const ninja = new NinjaPrices(client);
  const app = new Hono();

  app.get("/", async (c) => c.json(summary(await store.get<Stash | null>("stash", null))));

  app.post("/import", async (c) => {
    const b = await c.req.json<{ league?: string; text?: string; json?: unknown; tabName?: string; replace?: boolean }>();
    const league = b.league || deps.league;
    let next: Stash;
    if (b.text?.trim()) next = stashFromItemTexts(b.text, league, b.tabName || "Pasted items");
    else if (b.json) next = stashFromJson(b.json as Parameters<typeof stashFromJson>[0], league, b.tabName || "Imported");
    else return c.json({ error: "Send `text` (pasted items) or `json` (stash tab JSON)." }, 400);
    if (!next.tabs.some((t) => t.items.length)) return c.json({ error: "No items found in what you sent." }, 400);
    const stash = await store.update<Stash | null>("stash", null, (prev) => merge(b.replace ? null : prev, next));
    return c.json(summary(stash));
  });

  // EXPERIMENTAL: legacy website endpoint with POESESSID. May not serve PoE 2.
  app.post("/fetch", async (c) => {
    if (!deps.hasSession) return c.json({ error: "Set POESESSID in .env to fetch tabs from the website." }, 400);
    const b = await c.req.json<{ league?: string; accountName?: string; tabIndexes?: number[] }>();
    if (!b.accountName) return c.json({ error: "accountName is required (Name#1234)." }, 400);
    const league = b.league || deps.league;
    const next = await fetchStashWithSession(client, { league, accountName: b.accountName, tabIndexes: b.tabIndexes });
    const stash = await store.update<Stash | null>("stash", null, (prev) => merge(prev, next));
    return c.json(summary(stash));
  });

  app.delete("/tabs/:id", async (c) => {
    const stash = await store.update<Stash | null>("stash", null, (s) => (s ? { ...s, tabs: s.tabs.filter((t) => t.id !== c.req.param("id")) } : s));
    return c.json(summary(stash));
  });

  app.delete("/", async (c) => {
    await store.set("stash", null);
    return c.json(summary(null));
  });

  app.get("/overrides", async (c) => c.json({ overrides: await store.get<Overrides>("overrides", {}) }));
  /**
   * Set or clear the price of one exact item. Stored as "<league>|<overrideKey>" so a price set in
   * one league does not follow the same item into the next, and two rares on one base don't share it.
   */
  app.put("/overrides", async (c) => {
    const b = await c.req.json<{ key?: string; amount?: number; currency?: string; league?: string }>();
    if (!b.key) return c.json({ error: "key is required" }, 400);
    const key = b.key;
    const stash = await store.get<Stash | null>("stash", null);
    const league = b.league || stash?.league || deps.league;
    const k = `${league}|${key}`;
    const o = await store.update<Overrides>("overrides", {}, (cur) => {
      const next = { ...cur };
      if (b.amount && b.amount > 0 && b.currency) next[k] = { amount: b.amount, currency: b.currency };
      else {
        // An override saved before leagues were separated is read as a fallback, so clearing has to
        // drop the unprefixed key too or the old price comes back.
        delete next[k];
        delete next[key];
      }
      return next;
    });
    return c.json({ overrides: o });
  });

  app.post("/value", async (c) => {
    const b = await c.req.json<{ baseCurrency?: string; tradeLookups?: number; minSell?: number; rates?: Record<string, number> }>().catch(() => ({}) as Record<string, never>);
    const stash = await store.get<Stash | null>("stash", null);
    if (!stash) return c.json({ error: "Import a stash tab first." }, 400);
    const base = b.baseCurrency || "exalted";

    const ninjaRates = await ninja.rates(stash.league).catch(() => ({}));
    // ninja rates are in its primary currency; re-express them in our base currency.
    const rates: Record<string, number> = { ...ninjaRates, ...(b.rates ?? {}) };
    const sources: PriceSource[] = [new ManualPrices(await store.get<Overrides>("overrides", {}), stash.league), ninja];
    const lookups = deps.directLookup ? (b.tradeLookups ?? 10) : 0;
    const trade = new TradePrices(checker, { maxLookups: lookups });
    if (lookups > 0) sources.push(trade);

    const v = await valueStash(stash, sources, { baseCurrency: base, rates });
    const snap = snapshotOf(v);
    const prev = await store.update<Snapshot[]>("snapshots", [], (snaps) => {
      snaps.push(snap);
      return snaps.slice(-500);
    });
    const before = [...prev].reverse().slice(1).find((s) => s.league === snap.league && s.baseCurrency === snap.baseCurrency);

    // Why an item has no price: the sources know, and for the rest the reason is structural.
    const reasonFor = (i: (typeof v.items)[number]): string | undefined => {
      if (i.value !== undefined) return undefined;
      const fromTrade = trade.reasons.get(i.id);
      if (fromTrade) return fromTrade;
      if (i.price) return `price is in a currency with no exchange rate`;
      const lookupable = i.item.rarity === "Rare" || i.item.rarity === "Unique";
      if (lookupable) {
        if (!deps.directLookup) return "trade lookups are off (POE2_DIRECT_LOOKUP=0)";
        if (lookups === 0) return "trade lookups set to 0 for this run";
        return `over the ${lookups}-lookup limit for this run`;
      }
      return "no price table knows this item";
    };

    return c.json({
      valuation: {
        ...v,
        items: v.items.map((i) => ({ ...i, key: overrideKey(i.item), reason: reasonFor(i) })),
      },
      sell: sellList(v, { minValue: b.minSell ?? 5, rates }).map((s) => ({ id: s.item.id, note: s.note, value: s.value })),
      change: before ? diffSnapshots(before, snap) : null,
      warnings: [
        ...[...ninja.errors.keys()].length ? [`poe.ninja: ${ninja.errors.size} price table(s) failed to load`] : [],
        ...(trade.stoppedEarly ? [`Trade lookups stopped early: ${trade.stoppedEarly}`] : []),
        ...(!deps.directLookup ? ["Trade lookups are off (POE2_DIRECT_LOOKUP=0); rares are not priced."] : []),
      ],
    });
  });

  app.get("/snapshots", async (c) => {
    const snaps = await store.get<Snapshot[]>("snapshots", []);
    return c.json({ snapshots: snaps.slice(-100) });
  });

  return app;
}
