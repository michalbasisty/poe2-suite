import { Hono } from "hono";
import {
  diffSnapshots,
  fetchStashWithSession,
  itemKey,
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
    const prev = b.replace ? null : await store.get<Stash | null>("stash", null);
    const stash = merge(prev, next);
    await store.set("stash", stash);
    return c.json(summary(stash));
  });

  // EXPERIMENTAL: legacy website endpoint with POESESSID. May not serve PoE 2.
  app.post("/fetch", async (c) => {
    if (!deps.hasSession) return c.json({ error: "Set POESESSID in .env to fetch tabs from the website." }, 400);
    const b = await c.req.json<{ league?: string; accountName?: string; tabIndexes?: number[] }>();
    if (!b.accountName) return c.json({ error: "accountName is required (Name#1234)." }, 400);
    const league = b.league || deps.league;
    const next = await fetchStashWithSession(client, { league, accountName: b.accountName, tabIndexes: b.tabIndexes });
    const stash = merge(await store.get<Stash | null>("stash", null), next);
    await store.set("stash", stash);
    return c.json(summary(stash));
  });

  app.delete("/tabs/:id", async (c) => {
    const s = await store.get<Stash | null>("stash", null);
    if (!s) return c.json(summary(null));
    s.tabs = s.tabs.filter((t) => t.id !== c.req.param("id"));
    await store.set("stash", s);
    return c.json(summary(s));
  });

  app.delete("/", async (c) => {
    await store.set("stash", null);
    return c.json(summary(null));
  });

  app.get("/overrides", async (c) => c.json({ overrides: await store.get<Overrides>("overrides", {}) }));
  app.put("/overrides", async (c) => {
    const b = await c.req.json<{ key?: string; amount?: number; currency?: string }>();
    if (!b.key) return c.json({ error: "key is required" }, 400);
    const o = await store.get<Overrides>("overrides", {});
    if (b.amount && b.amount > 0 && b.currency) o[b.key] = { amount: b.amount, currency: b.currency };
    else delete o[b.key];
    await store.set("overrides", o);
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
    const sources: PriceSource[] = [new ManualPrices(await store.get<Overrides>("overrides", {})), ninja];
    const lookups = deps.directLookup ? (b.tradeLookups ?? 10) : 0;
    const trade = new TradePrices(checker, { maxLookups: lookups });
    if (lookups > 0) sources.push(trade);

    const v = await valueStash(stash, sources, { baseCurrency: base, rates });
    const snaps = await store.get<Snapshot[]>("snapshots", []);
    const snap = snapshotOf(v);
    const prev = [...snaps].reverse().find((s) => s.league === snap.league && s.baseCurrency === snap.baseCurrency);
    snaps.push(snap);
    await store.set("snapshots", snaps.slice(-500));

    return c.json({
      valuation: {
        ...v,
        items: v.items.map((i) => ({ ...i, key: itemKey(i.item) })),
      },
      sell: sellList(v, { minValue: b.minSell ?? 5, rates }).map((s) => ({ id: s.item.id, note: s.note, value: s.value })),
      change: prev ? diffSnapshots(prev, snap) : null,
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
