/**
 * Offline stand-in for www.pathofexile.com, for UI work and tests.
 * Results are generated, NOT real market data. The server labels them as mock.
 */
import type { Listing, StatsResponse } from "./types.ts";

export const MOCK_STATS: StatsResponse = {
  result: [
    {
      id: "explicit",
      label: "Explicit",
      entries: [
        { id: "explicit.stat_3299347043", text: "+# to maximum Life", type: "explicit" },
        { id: "explicit.stat_1050105434", text: "+# to maximum Mana", type: "explicit" },
        { id: "explicit.stat_3489782002", text: "+# to maximum Energy Shield", type: "explicit" },
        { id: "explicit.stat_4052037485", text: "+# to maximum Energy Shield (Local)", type: "explicit" },
        { id: "explicit.stat_3372524247", text: "+#% to Fire Resistance", type: "explicit" },
        { id: "explicit.stat_4220027924", text: "+#% to Cold Resistance", type: "explicit" },
        { id: "explicit.stat_1671376347", text: "+#% to Lightning Resistance", type: "explicit" },
        { id: "explicit.stat_2923486259", text: "+#% to Chaos Resistance", type: "explicit" },
        { id: "explicit.stat_2901986750", text: "+#% to all Elemental Resistances", type: "explicit" },
        { id: "explicit.stat_4015621042", text: "#% increased Energy Shield", type: "explicit" },
        { id: "explicit.stat_1999113824", text: "#% increased Evasion and Energy Shield", type: "explicit" },
        { id: "explicit.stat_2250533757", text: "#% increased Movement Speed", type: "explicit" },
        { id: "explicit.stat_3325883026", text: "+# Life Regeneration per second", type: "explicit" },
        { id: "explicit.stat_1940865751", text: "Adds # to # Physical Damage (Local)", type: "explicit" },
        { id: "explicit.stat_3032590688", text: "Adds # to # Physical Damage to Attacks", type: "explicit" },
        { id: "explicit.stat_709508406", text: "Adds # to # Fire Damage (Local)", type: "explicit" },
        { id: "explicit.stat_1509134228", text: "#% increased Physical Damage", type: "explicit" },
        { id: "explicit.stat_210067635", text: "#% increased Attack Speed (Local)", type: "explicit" },
        { id: "explicit.stat_681332047", text: "#% increased Attack Speed", type: "explicit" },
        { id: "explicit.stat_587431675", text: "#% increased Critical Hit Chance", type: "explicit" },
        { id: "explicit.stat_3917489142", text: "#% increased Rarity of Items found", type: "explicit" },
        { id: "explicit.stat_4080418644", text: "+# to Strength", type: "explicit" },
        { id: "explicit.stat_3261801346", text: "+# to Dexterity", type: "explicit" },
        { id: "explicit.stat_328541901", text: "+# to Intelligence", type: "explicit" },
        { id: "explicit.stat_9187492", text: "+# to Level of all Melee Skills", type: "explicit" },
        { id: "explicit.stat_124131830", text: "+# to Level of all Minion Skills", type: "explicit" },
        { id: "explicit.stat_1589917703", text: "Minions deal #% increased Damage", type: "explicit" },
        { id: "explicit.stat_770672621", text: "Minions have #% increased maximum Life", type: "explicit" },
        { id: "explicit.stat_2891184298", text: "#% increased Cast Speed", type: "explicit" },
      ],
    },
    {
      id: "implicit",
      label: "Implicit",
      entries: [
        { id: "implicit.stat_3299347043", text: "+# to maximum Life", type: "implicit" },
        { id: "implicit.stat_2250533757", text: "#% increased Movement Speed", type: "implicit" },
        { id: "implicit.stat_1050105434", text: "+# to maximum Mana", type: "implicit" },
      ],
    },
    {
      id: "rune",
      label: "Augment",
      entries: [
        { id: "rune.stat_3372524247", text: "+#% to Fire Resistance", type: "augment" },
        { id: "rune.stat_3299347043", text: "+# to maximum Life", type: "augment" },
      ],
    },
  ],
};

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

const RL_HEADERS = (policy: string, used: number) => ({
  "x-rate-limit-policy": policy,
  "x-rate-limit-rules": "Ip",
  "x-rate-limit-ip": "8:10:60,15:60:120,60:300:1800",
  "x-rate-limit-ip-state": `${used}:10:0,${used}:60:0,${used}:300:0`,
});

/** A `fetch` replacement that answers the trade2 endpoints with generated data. */
export function createMockFetch(): typeof fetch {
  const searches = new Map<string, { total: number; base: number; currency: string; stack: boolean }>();
  const calls: Record<string, number[]> = {};
  const json = (body: unknown, policy: string) => {
    const now = Date.now();
    const list = (calls[policy] = (calls[policy] ?? []).filter((t) => t > now - 10_000));
    list.push(now);
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json", ...RL_HEADERS(policy, list.length) },
    });
  };

  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const path = url.pathname;
    if (url.hostname === "poe.ninja") return mockNinja(url);
    if (path === "/api/trade2/data/leagues") {
      return json(
        {
          result: [
            { id: "Standard", realm: "poe2", text: "Standard" },
            { id: "Hardcore", realm: "poe2", text: "Hardcore" },
            { id: "Mock League", realm: "poe2", text: "Mock League" },
          ],
        },
        "trade-data",
      );
    }
    if (path === "/api/trade2/data/stats") return json(MOCK_STATS, "trade-data");
    if (path.startsWith("/api/trade2/search/")) {
      const body = String(init?.body ?? "{}");
      const h = hash(body);
      const r = rng(h);
      const q = JSON.parse(body).query ?? {};
      const stack = !q.stats && !q.name;
      const nStats = q.stats?.[0]?.filters?.filter((f: { disabled?: boolean }) => !f.disabled).length ?? 0;
      const total = Math.max(3, Math.floor(r() * 120) - nStats * 12 + 3);
      const base = q.name ? 20 + r() * 200 : stack ? 0.1 + r() * 3 : 1 + r() * 10 * Math.max(1, nStats);
      const id = h.toString(36);
      searches.set(id, { total, base, currency: base > 150 ? "divine" : "exalted", stack });
      const result = Array.from({ length: Math.min(total, 100) }, (_, i) => `${id}-${i}`);
      return json({ id, complexity: 10 + nStats, result, total }, "trade-search-request-limit");
    }
    if (path.startsWith("/api/trade2/fetch/")) {
      const ids = decodeURIComponent(path.split("/").pop() ?? "").split(",");
      const qid = url.searchParams.get("query") ?? "";
      const s = searches.get(qid) ?? { total: 0, base: 1, currency: "exalted", stack: false };
      const result: Listing[] = ids.map((lid) => {
        const idx = Number(lid.split("-").pop());
        const r = rng(hash(lid));
        let amount = s.base * (1 + idx * 0.08 + r() * 0.1);
        if (idx === 0 && r() < 0.5) amount = s.base * 0.2; // occasional price-fixer
        let currency = s.currency;
        if (currency === "divine") amount = Math.max(1, Math.round(amount / 150));
        else amount = Math.max(1, Math.round(amount));
        return {
          id: lid,
          listing: {
            indexed: new Date(Date.now() - idx * 3_600_000).toISOString(),
            account: { name: `MockSeller#${1000 + idx}` },
            price: { type: "~price", amount: s.stack ? amount * 10 : amount, currency },
          },
          item: { name: "", typeLine: "Mock item", baseType: "Mock item", stackSize: s.stack ? 10 : undefined },
        };
      });
      return json({ result }, "trade-fetch-request-limit");
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

const NINJA_EXCHANGE: Record<string, [string, number][]> = {
  Currency: [
    ["Divine Orb", 380],
    ["Exalted Orb", 1],
    ["Chaos Orb", 12],
    ["Orb of Alchemy", 0.4],
    ["Regal Orb", 0.6],
    ["Orb of Annulment", 9],
    ["Vaal Orb", 1.5],
  ],
  Runes: [
    ["Greater Iron Rune", 2],
    ["Soul Core of Tacati", 6],
  ],
};
const NINJA_UNIQUES: Record<string, [string, number][]> = {
  UniqueAccessory: [
    ["Blackheart", 3],
    ["Astramentis", 900],
  ],
  UniqueArmour: [["Kaom's Heart", 1400]],
};

function mockNinja(url: URL): Response {
  const type = url.searchParams.get("type") ?? "";
  let body: unknown = { lines: [] };
  if (url.pathname.includes("/exchange/")) {
    const rows = NINJA_EXCHANGE[type] ?? [];
    body = {
      core: { primary: "exalted", rates: { divine: 1 / 380, chaos: 1 / 12 } },
      items: rows.map(([name], i) => ({ id: `${type}-${i}`, name })),
      lines: rows.map(([, v], i) => ({ id: `${type}-${i}`, primaryValue: v })),
    };
  } else {
    body = { lines: (NINJA_UNIQUES[type] ?? []).map(([name, v]) => ({ name, exaltedValue: v, chaosValue: v * 12 })) };
  }
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}
