import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createMockFetch, TradeClient } from "@poe2/core";
import { createApp } from "../src/app.ts";
import { JsonStore } from "../src/store.ts";

const fixture = (n: string) => readFileSync(new URL(`../../../packages/core/test/fixtures/${n}`, import.meta.url), "utf8");

function app() {
  const client = new TradeClient({ userAgent: "t", fetch: createMockFetch(), limiter: { safetyMargin: 0, initialTier: { maxHits: 100, periodSec: 1, penaltySec: 0 } }, ninjaLimiter: { initialTier: { maxHits: 100, periodSec: 1, penaltySec: 0 } } });
  return createApp(client, { mock: true, directLookup: true, league: "Standard", store: new JsonStore(mkdtempSync(join(tmpdir(), "poe2-"))) });
}
const json = (body: unknown, method = "POST") => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("/api/stash", () => {
  it("imports, merges tabs, prices and records snapshots", async () => {
    const a = app();
    let r = await a.request("/api/stash/import", json({ json: JSON.parse(fixture("stash-tab.json")) }));
    expect(r.status).toBe(200);
    r = await a.request("/api/stash/import", json({ text: fixture("unique.txt") + "\n" + fixture("currency.txt"), tabName: "Loot" }));
    const s = (await r.json()) as { stash: { tabs: { name: string; items: number }[] } };
    expect(s.stash.tabs.map((t) => [t.name, t.items])).toEqual([
      ["Loot", 2],
      ["Dump", 5],
    ]);

    r = await a.request("/api/stash/value", json({ tradeLookups: 3 }));
    const v1 = (await r.json()) as { valuation: { total: number; unpriced: number }; change: unknown; sell: { note: string }[] };
    expect(v1.valuation.total).toBeGreaterThan(1000);
    expect(v1.change).toBeNull();
    expect(v1.sell.every((s) => s.note.startsWith("~price "))).toBe(true);

    await a.request("/api/stash/overrides", json({ key: "type:mysterious trinket", amount: 100, currency: "exalted" }, "PUT"));
    const v2 = (await (await a.request("/api/stash/value", json({ tradeLookups: 3 }))).json()) as { valuation: { unpriced: number }; change: { total: number } };
    expect(v2.valuation.unpriced).toBe(v1.valuation.unpriced - 1);
    expect(v2.change.total).toBeCloseTo(100, 0);

    const snaps = (await (await a.request("/api/stash/snapshots")).json()) as { snapshots: unknown[] };
    expect(snaps.snapshots).toHaveLength(2);
  });

  it("clears an override saved before leagues were separated, so the old price cannot come back", async () => {
    const store = new JsonStore(mkdtempSync(join(tmpdir(), "poe2-")));
    type Price = { amount: number; currency: string };
    await store.update<Record<string, Price>>("overrides", {}, () => ({ "type:mysterious trinket": { amount: 55, currency: "exalted" } }));
    const client = new TradeClient({ userAgent: "t", fetch: createMockFetch(), limiter: { safetyMargin: 0, initialTier: { maxHits: 100, periodSec: 1, penaltySec: 0 } }, ninjaLimiter: { initialTier: { maxHits: 100, periodSec: 1, penaltySec: 0 } } });
    const a = createApp(client, { mock: true, directLookup: true, league: "Standard", store });
    const r = await a.request("/api/stash/overrides", json({ key: "type:mysterious trinket" }, "PUT"));
    const body = (await r.json()) as { overrides: Record<string, unknown> };
    expect(Object.keys(body.overrides)).toEqual([]);
  });

  it("explains what to send when the import is empty", async () => {
    const r = await app().request("/api/stash/import", json({}));
    expect(r.status).toBe(400);
  });
});
