#!/usr/bin/env -S npx tsx
// Usage: pnpm price [--league "Name"] [--mock] < item.txt
//        (or paste the item, then Ctrl+D)
import { createMockFetch, PriceChecker, TradeClient } from "@poe2/core";

const args = process.argv.slice(2);
const flag = (n: string) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const mock = args.includes("--mock") || process.env.POE2_MOCK === "1";
const league = flag("--league") ?? process.env.POE2_LEAGUE ?? "Standard";

const chunks: Buffer[] = [];
for await (const c of process.stdin) chunks.push(c as Buffer);
const text = Buffer.concat(chunks).toString("utf8");

const client = new TradeClient({
  userAgent: process.env.POE2_USER_AGENT ?? "poe2-suite/0.1 (local prototype)",
  poesessid: process.env.POESESSID || undefined,
  fetch: mock ? createMockFetch() : undefined,
});
const r = await new PriceChecker(client).check({ text, league });

const it = r.item;
console.log(`${it.name ? it.name + " " : ""}${it.baseType}  [${it.rarity}${it.corrupted ? ", corrupted" : ""}]${mock ? "  (MOCK DATA)" : ""}`);
console.log(`Strategy: ${r.strategy}   Listings: ${r.total}   ${r.searchUrl}`);
for (const m of r.matchedMods) console.log(`  ✓ ${m.text}  →  ${m.statId} ${m.min !== undefined ? "min " + m.min : ""}${m.max !== undefined ? "max " + m.max : ""}`);
for (const m of r.unmatchedMods) console.log(`  ✗ ${m}  (no trade stat found, not searched)`);
for (const c of r.summary.byCurrency) console.log(`  ${c.currency}: ${c.count} listed, min ${c.min}, median ${c.median}`);
const s = r.summary.suggested;
console.log(s ? `Suggested: ~${s.amount.toFixed(1)} ${s.currency} (${s.confidence} confidence)` : "No priced listings found.");
