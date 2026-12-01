import type { ParsedItem } from "../item/types.ts";
import type { StatIndex, StatMatch } from "./stats.ts";
import type { FilterGroup, StatFilter, TradeQuery } from "./types.ts";

/**
 * Item Class (from the copied text) -> trade site category option.
 * These follow the trade2 filter ids as of 0.3/0.4; check against
 * /api/trade2/data/filters if a class stops matching after a patch.
 */
export const ITEM_CLASS_CATEGORY: Record<string, string> = {
  "Body Armours": "armour.chest",
  Helmets: "armour.helmet",
  Gloves: "armour.gloves",
  Boots: "armour.boots",
  Shields: "armour.shield",
  Bucklers: "armour.buckler",
  Foci: "armour.focus",
  Quivers: "armour.quiver",
  Rings: "accessory.ring",
  Amulets: "accessory.amulet",
  Belts: "accessory.belt",
  Jewels: "jewel",
  Bows: "weapon.bow",
  Crossbows: "weapon.crossbow",
  Wands: "weapon.wand",
  Staves: "weapon.staff",
  Quarterstaves: "weapon.warstaff",
  Sceptres: "weapon.sceptre",
  "One Hand Maces": "weapon.onemace",
  "Two Hand Maces": "weapon.twomace",
  Spears: "weapon.spear",
  Flails: "weapon.flail",
  Claws: "weapon.claw",
  Daggers: "weapon.dagger",
  "One Hand Swords": "weapon.onesword",
  "Two Hand Swords": "weapon.twosword",
  "One Hand Axes": "weapon.oneaxe",
  "Two Hand Axes": "weapon.twoaxe",
  "Life Flasks": "flask.life",
  "Mana Flasks": "flask.mana",
  Charms: "azmeri.charm",
  Waystones: "map.waystone",
  Tablets: "map.tablet",
  Relics: "sanctum.relic",
};

const LOCAL_PREFIXES = ["weapon.", "armour."];

export interface QueryOptions {
  /** Fraction of each mod's value to use as the minimum. 0.85 = "at least 85% as good". */
  modRange?: number;
  /** Only search on these stat ids (others are added disabled). Undefined = all matched mods. */
  enabledStatIds?: string[];
  /** Filter on item level >= this item's level. Default false. */
  matchItemLevel?: boolean;
  /** Restrict rares to the same base type instead of the whole category. Default false. */
  matchBaseType?: boolean;
  status?: TradeQuery["query"]["status"]["option"];
}

export interface BuiltQuery {
  query: TradeQuery;
  matched: StatMatch[];
  unmatched: string[];
  strategy: "unique" | "by-type" | "by-mods";
  category?: string;
}

function roundDown(v: number): number {
  return Math.abs(v) >= 10 ? Math.floor(v) : Math.floor(v * 10) / 10;
}

export function buildQuery(item: ParsedItem, stats: StatIndex | undefined, opts: QueryOptions = {}): BuiltQuery {
  const modRange = opts.modRange ?? 0.85;
  const q: TradeQuery = {
    query: { status: { option: opts.status ?? "online" }, filters: {} },
    sort: { price: "asc" },
  };
  const filters = q.query.filters!;
  const misc: FilterGroup = { filters: {} };
  const category = ITEM_CLASS_CATEGORY[item.itemClass];

  if (item.corrupted) misc.filters.corrupted = { option: "true" };

  // Uniques: name + base is what sets the price; rolls matter but are a refinement.
  if (item.rarity === "Unique") {
    if (item.unidentified) q.query.type = item.baseType;
    else {
      q.query.name = item.name;
      q.query.type = item.baseType;
    }
    filters.type_filters = { filters: { rarity: { option: "unique" } } };
    if (Object.keys(misc.filters).length) filters.misc_filters = misc;
    return { query: q, matched: [], unmatched: [], strategy: "unique", category };
  }

  // Currency, gems, fragments, runes, soul cores, normal bases...: search by exact type.
  if (item.rarity !== "Rare" && item.rarity !== "Magic") {
    q.query.type = item.baseType || item.name;
    if (item.rarity === "Gem" && item.gemLevel) misc.filters.gem_level = { min: item.gemLevel };
    if (item.quality && item.rarity === "Gem") misc.filters.quality = { min: item.quality };
    if (Object.keys(misc.filters).length) filters.misc_filters = misc;
    return { query: q, matched: [], unmatched: [], strategy: "by-type", category };
  }

  // Rares and magic items: price by mods.
  const local = !!category && LOCAL_PREFIXES.some((p) => category.startsWith(p));
  const matched: StatMatch[] = [];
  const unmatched: string[] = [];
  for (const mod of item.mods) {
    const m = stats?.match(mod, local);
    if (m) matched.push(m);
    else unmatched.push(mod.text);
  }

  const statFilters: StatFilter[] = matched.map((m) => {
    const f: StatFilter = { id: m.statId };
    if (m.value !== undefined) {
      f.value = m.value >= 0 ? { min: roundDown(m.value * modRange) } : { max: Math.ceil(m.value * modRange) };
    }
    if (opts.enabledStatIds && !opts.enabledStatIds.includes(m.statId)) f.disabled = true;
    return f;
  });
  q.query.stats = [{ type: "and", filters: statFilters }];

  const typeFilters: FilterGroup = { filters: {} };
  if (category) typeFilters.filters.category = { option: category };
  typeFilters.filters.rarity = { option: "nonunique" };
  filters.type_filters = typeFilters;
  if (opts.matchBaseType || !category) q.query.type = item.baseType;
  if (opts.matchItemLevel && item.itemLevel) misc.filters.ilvl = { min: item.itemLevel };
  if (Object.keys(misc.filters).length) filters.misc_filters = misc;

  return { query: q, matched, unmatched, strategy: "by-mods", category };
}

/**
 * Link that opens this search on the official trade site, with no API call from our side.
 * The trade site reads the query from the `q` parameter.
 */
export function tradeSearchLink(league: string, query: TradeQuery, baseUrl = "https://www.pathofexile.com", realm = "poe2"): string {
  return `${baseUrl}/trade2/search/${realm}/${encodeURIComponent(league)}?q=${encodeURIComponent(JSON.stringify(query))}`;
}
