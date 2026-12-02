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
const json = (body: unknown) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("/api/price-check", () => {
  it("prices rares through the trade search", async () => {
    const r = await app().request("/api/price-check", json({ text: fixture("rare-chest.txt") }));
    expect(r.status).toBe(200);
    const res = (await r.json()) as { summary: { suggested?: { amount: number }; listings: unknown[] } };
    expect(res.summary.suggested?.amount).toBeGreaterThan(0);
    expect(res.summary.listings.length).toBeGreaterThan(0);
  });

  it("prices currency from the exchange table, not the item search", async () => {
    const r = await app().request("/api/price-check", json({ text: fixture("currency.txt") }));
    expect(r.status).toBe(200);
    const res = (await r.json()) as { total: number; summary: { suggested?: { amount: number; currency: string }; listings: unknown[] }; searchUrl: string };
    // Mock poe.ninja: Exalted Orb = 1 exalted; the old item search returned waystone-priced noise.
    expect(res.summary.suggested).toMatchObject({ amount: 1, currency: "exalted" });
    expect(res.summary.listings).toEqual([]);
    expect(res.searchUrl).toContain("/trade2/search/poe2/");
  });
});
