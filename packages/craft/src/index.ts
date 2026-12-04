/**
 * Crafting outcomes from game data, browser-safe (no node imports): the overlay and the planner can
 * both use it. Chances are weight shares among the mods that can roll, which is how the game picks
 * them up to its own hidden weighting â€” treat the numbers as guidance, not exact odds.
 */
import { toTemplate } from "@poe2/core";

export type CraftRarity = "Normal" | "Magic" | "Rare" | "Unique" | string;

export interface CraftBase {
  id: string;
  name: string;
  itemClass: string;
  tags: string[];
}

export interface CraftMod {
  id: string;
  /** Display text with roll ranges, e.g. "(20-30)% increased Movement Speed". */
  text: string;
  /** "prefix" | "suffix" | "corrupted" (Vaal implicits). */
  gen: string;
  group: string;
  level: number;
  stats: { id: string; min: number; max: number }[];
  /** Spawn tags in game order; "!tag" means weight 0. */
  spawn: { tag: string; weight: number }[];
}

export interface CraftData {
  version: string;
  bases: CraftBase[];
  mods: CraftMod[];
  essences?: CraftEssence[];
  omens?: CraftOmen[];
}

/** An Omen and the game text that names the currency it changes. */
export interface CraftOmen {
  name: string;
  description: string;
}

/** An essence and the modifier it guarantees for each item class. */
export interface CraftEssence {
  id: string;
  name: string;
  tier: number;
  perfect: boolean;
  /** The game's own use text for this essence. */
  description?: string;
  /** Rarities it applies to (Magic upgrades, Rare augments), from that text. */
  rarities?: string[];
  byClass: Record<string, { modId: string; text: string }>;
}

export interface CraftState {
  baseId: string;
  rarity: CraftRarity;
  ilvl: number;
  /** Mods currently on the item, with what we could resolve of their gen/group. */
  mods: { gen?: string; group?: string; text: string; matched?: boolean }[];
}

export interface ModChance {
  mod: CraftMod;
  /** Share of the eligible weight (percent). */
  chance: number;
  min: number;
  max: number;
}

export interface RemovalChance {
  text: string;
  chance: number;
}

export interface CraftOutcome {
  id: string;
  label: string;
  note?: string;
  /** Mods this currency can add, most likely first. */
  adds?: ModChance[];
  /** Affixes this currency can remove, with even odds unless the game says otherwise. */
  removes?: RemovalChance[];
  /** Essences that apply to this item, each guaranteeing one modifier. */
  essences?: { name: string; text: string; tier: number; perfect: boolean; description?: string }[];
  /** Omens whose own text names this currency. */
  omens?: CraftOmen[];
  /** True when the currency only rerolls numbers / rarity. */
  rerolls?: boolean;
}

const MAX_AFFIXES: Record<string, { prefix: number; suffix: number }> = {
  Normal: { prefix: 0, suffix: 0 },
  Magic: { prefix: 1, suffix: 1 },
  Rare: { prefix: 3, suffix: 3 },
  Unique: { prefix: 0, suffix: 0 },
};

export interface AffixState {
  prefixes: number;
  suffixes: number;
  maxPrefixes: number;
  maxSuffixes: number;
  openPrefixes: number;
  openSuffixes: number;
  /** Explicit lines matched to a game mod. */
  matched: number;
  /** Explicit mods we could not match to a game mod, so the counts may be off. */
  unmatched: number;
}

export function affixState(state: CraftState): AffixState {
  const max = MAX_AFFIXES[state.rarity] ?? { prefix: 0, suffix: 0 };
  let prefixes = 0;
  let suffixes = 0;
  let matched = 0;
  let unmatched = 0;
  for (const m of state.mods) {
    if (m.matched) matched++;
    else unmatched++;
    if (m.gen === "prefix") prefixes++;
    else if (m.gen === "suffix") suffixes++;
  }
  return {
    prefixes,
    suffixes,
    maxPrefixes: max.prefix,
    maxSuffixes: max.suffix,
    openPrefixes: Math.max(0, max.prefix - prefixes),
    openSuffixes: Math.max(0, max.suffix - suffixes),
    matched,
    unmatched,
  };
}

/** Strip "(20-30)" ranges and a leading sign so a mod's text compares with a copied line. */
export function modTemplate(text: string): string {
  return toTemplate(text.replace(/\((-?[\d.]+)\s*-\s*(-?[\d.]+)\)/g, "#")).replace(/^[+-]/, "");
}

export interface ModIndex {
  byTemplate: Map<string, CraftMod[]>;
}

/** Index the bundled mods by their normalised text, for matching copied item lines. */
export function modIndex(data: CraftData): ModIndex {
  const byTemplate = new Map<string, CraftMod[]>();
  for (const mod of data.mods) {
    const key = modTemplate(mod.text);
    const list = byTemplate.get(key) ?? [];
    list.push(mod);
    byTemplate.set(key, list);
  }
  return { byTemplate };
}

/**
 * Best game mod for a copied line: same normalised text, rollable at this item level. Prefers the
 * highest required level (the closest tier) and a kind we do not have yet.
 */
export function matchMod(index: ModIndex, line: string, ilvl: number): CraftMod | undefined {
  const key = modTemplate(line);
  const list = index.byTemplate.get(key);
  if (!list?.length) return undefined;
  // Identification, not availability: prefer a tier the item can have, else the closest text match.
  const fits = list.filter((m) => m.level <= ilvl);
  return [...(fits.length ? fits : list)].sort((a, b) => b.level - a.level)[0] ?? list[0];
}

function spawnWeight(spawn: { tag: string; weight: number }[], tags: Set<string>): number {
  for (const s of spawn) {
    const negative = s.tag.startsWith("!");
    const tag = negative ? s.tag.slice(1) : s.tag;
    if (tags.has(tag)) return negative ? 0 : s.weight;
  }
  return 0;
}

/**
 * Mods that can be added to this item right now for one generation ("prefix"/"suffix"), with their
 * share of the eligible weight. Mods from a family already on the item are left out (the game does
 * not roll two mods of the same group).
 */
export function availableMods(
  data: CraftData,
  base: CraftBase,
  state: CraftState,
  gen: "prefix" | "suffix" | "corrupted",
  opts: { ignoreTaken?: boolean } = {},
): ModChance[] {
  const tags = new Set(base.tags);
  const taken = opts.ignoreTaken ? new Set<string>() : new Set(state.mods.map((m) => m.group).filter(Boolean) as string[]);
  const pool: { mod: CraftMod; weight: number }[] = [];
  for (const mod of data.mods) {
    if (mod.gen !== gen || mod.level > state.ilvl || taken.has(mod.group)) continue;
    const weight = spawnWeight(mod.spawn, tags);
    if (weight > 0) pool.push({ mod, weight });
  }
  const total = pool.reduce((a, p) => a + p.weight, 0);
  if (!total) return [];
  return pool
    .map((p) => ({
      mod: p.mod,
      chance: (100 * p.weight) / total,
      min: p.mod.stats.reduce((a, s) => a + s.min, 0),
      max: p.mod.stats.reduce((a, s) => a + s.max, 0),
    }))
    .sort((a, b) => b.chance - a.chance);
}

/**
 * What a currency can add. The capacity is the item's **after** the currency: a Transmutation adds a
 * modifier to the Magic item it creates, and a Regal to the Rare item, so the empty slots of the
 * current rarity must not veto them (a Normal item has none, a full Magic item has none either).
 */
function addOutcome(data: CraftData, base: CraftBase, state: CraftState, resultRarity: "Normal" | "Magic" | "Rare" | "Unique", id: string, label: string, note?: string): CraftOutcome | undefined {
  const counts = affixState(state);
  const max = MAX_AFFIXES[resultRarity] ?? { prefix: 0, suffix: 0 };
  const openPrefixes = Math.max(0, max.prefix - counts.prefixes);
  const openSuffixes = Math.max(0, max.suffix - counts.suffixes);
  if (openPrefixes <= 0 && openSuffixes <= 0) return undefined;
  const prefixPool = openPrefixes > 0 ? availableMods(data, base, state, "prefix") : [];
  const suffixPool = openSuffixes > 0 ? availableMods(data, base, state, "suffix") : [];
  // Both slots open: the game picks prefix or suffix first, so each pool gets half.
  const factor = prefixPool.length && suffixPool.length ? 0.5 : 1;
  const adds = [...prefixPool, ...suffixPool].map((m) => ({ ...m, chance: m.chance * factor })).sort((a, b) => b.chance - a.chance);
  return { id, label, note: note ?? (factor === 0.5 ? "Adds one modifier; the side is picked first (50/50), then the affix." : "Adds one modifier from the open affix."), adds };
}

/** Currency name each omen mentions in its own text, to attach it to that currency's panel. */
const OMEN_CURRENCY: Record<string, RegExp> = {
  transmutation: /\bTransmutation\b/i,
  alchemy: /\bAlchemy\b/i,
  augmentation: /\bAugmentation\b/i,
  alteration: /\bAlteration\b/i,
  regal: /\bRegal\b/i,
  exalted: /\bExalted\b/i,
  chaos: /\bChaos Orb\b/i,
  annulment: /\bAnnulment\b/i,
  scouring: /\bScouring\b/i,
  divine: /\bDivine\b/i,
  vaal: /\bVaal\b/i,
};

/** Every currency that can change this item, with what it can produce. */
export function craftOutcomes(data: CraftData, base: CraftBase, state: CraftState): CraftOutcome[] {
  const s = affixState(state);
  const out: CraftOutcome[] = [];
  const seen = state.mods.filter((m) => m.matched);
  const removalPool = seen.length
    ? seen.map((m) => ({ text: m.text, chance: 100 / seen.length }))
    : undefined;

  if (state.rarity === "Normal") {
    const t = addOutcome(data, base, state, "Magic", "transmutation", "Orb of Transmutation", "Turns a Normal item Magic with one modifier.");
    if (t) out.push(t);
    out.push({
      id: "alchemy",
      label: "Orb of Alchemy",
      note: "Turns a Normal item Rare with four modifiers; the pool below can appear.",
      adds: [
        ...availableMods(data, base, state, "prefix").slice(0, 40),
        ...availableMods(data, base, state, "suffix").slice(0, 40),
      ],
    });
  }

  if (state.rarity === "Magic") {
    if (s.openPrefixes || s.openSuffixes) {
      const aug = addOutcome(data, base, state, "Magic", "augmentation", "Orb of Augmentation", "Adds one modifier; a Magic item holds at most one prefix and one suffix.");
      if (aug) out.push(aug);
    }
    out.push({
      id: "alteration",
      label: "Orb of Alteration",
      note: "Rerolls the Magic modifiers; the pool below is everything that can roll.",
      adds: [
        ...availableMods(data, base, state, "prefix").slice(0, 30),
        ...availableMods(data, base, state, "suffix").slice(0, 30),
      ],
    });
    const regal = addOutcome(data, base, state, "Rare", "regal", "Regal Orb", "Turns a Magic item Rare and adds one modifier.");
    if (regal) out.push(regal);
  }

  if (state.rarity === "Rare") {
    const exalt = addOutcome(data, base, state, "Rare", "exalted", "Exalted Orb");
    if (exalt) out.push(exalt);
    if (removalPool) {
      out.push({
        id: "chaos",
        label: "Chaos Orb",
        note: "Removes one modifier at random, then adds one (removal odds shown).",
        removes: removalPool,
        adds: [
          ...availableMods(data, base, state, "prefix").slice(0, 25),
          ...availableMods(data, base, state, "suffix").slice(0, 25),
        ],
      });
      out.push({ id: "annulment", label: "Orb of Annulment", note: "Removes one modifier at random.", removes: removalPool });
    }
  }

  if (state.rarity === "Magic" || state.rarity === "Rare") {
    out.push({ id: "scouring", label: "Orb of Scouring", note: "Returns the item to Normal.", rerolls: true });
  }
  // Vaal is not slot-based: it can add a corrupted implicit, reroll the item or change sockets.
  const corrupted = availableMods(data, base, state, "corrupted", { ignoreTaken: true });
  if (corrupted.length) {
    out.push({
      id: "vaal",
      label: "Vaal Orb",
      note: "Corruption may instead reroll the item or change its sockets. These corrupted implicits can appear.",
      adds: corrupted,
    });
  }
  out.push({ id: "divine", label: "Divine Orb", note: "Rerolls the numeric values of every modifier.", rerolls: true });
  // Essences: reroll the item and guarantee one modifier for this class.
  const essences = (data.essences ?? [])
    .map((e) => ({ e, effect: e.byClass[base.itemClass] }))
    .filter((x): x is { e: CraftEssence; effect: { modId: string; text: string } } => !!x.effect && !!x.e.rarities?.includes(state.rarity))
    .map((x) => ({ name: x.e.name, text: x.effect.text, tier: x.e.tier, perfect: x.e.perfect, description: x.e.description }))
    .sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name));
  if (essences.length) {
    const descriptions = new Set(essences.map((e) => e.description).filter(Boolean));
    const note = descriptions.size === 1 ? [...descriptions][0]! : "Guarantees one modifier; the game text differs per essence (hover a row).";
    out.push({ id: "essence", label: "Essence", note, essences });
  }
  const withOmens = out.map((o) => {
    const re = OMEN_CURRENCY[o.id];
    const omens = re ? (data.omens ?? []).filter((m) => re.test(m.description)) : [];
    return omens.length ? { ...o, omens } : o;
  });
  if (s.unmatched) {
    return withOmens.map((o) => ({ ...o, note: [o.note, `${s.unmatched} copied line(s) did not match, so the slots may be off`].filter(Boolean).join(" Â· ") }));
  }
  return withOmens;
}

export interface GroupedMod {
  group: string;
  /** Sum of the tiers' chances: the chance to roll any tier of this affix family. */
  chance: number;
  tiers: number;
  /** Highest tier that can roll (its text shows the roll range). */
  tier: CraftMod;
}

/** Collapse tier rows into one row per affix family, adding their chances. */
export function groupMods(adds: ModChance[]): GroupedMod[] {
  const groups = new Map<string, GroupedMod>();
  for (const a of adds) {
    const g = groups.get(a.mod.group);
    if (g) {
      g.chance += a.chance;
      g.tiers++;
      if (a.mod.level > g.tier.level) g.tier = a.mod;
    } else {
      groups.set(a.mod.group, { group: a.mod.group, chance: a.chance, tiers: 1, tier: a.mod });
    }
  }
  return [...groups.values()].sort((a, b) => b.chance - a.chance);
}

/**
 * Advanced copies (Ctrl+Alt+C) put "{ Prefix Modifier ... }" before each mod. Read those headers so
 * the affix side is exact instead of matched by text. Only Prefix/Suffix matter here; other headers
 * (implicit, rune, crafted...) reset the pending kind.
 */
export function advancedAffixes(text: string): Map<string, "prefix" | "suffix"> {
  const out = new Map<string, "prefix" | "suffix">();
  let pending: "prefix" | "suffix" | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const header = /^\{\s*(Prefix|Suffix)\s+Modifier/i.exec(line);
    if (header) {
      pending = header[1]!.toLowerCase() as "prefix" | "suffix";
      continue;
    }
    if (/^\{.*\}$/.test(line)) {
      pending = undefined;
      continue;
    }
    if (!pending || /^-{3,}$/.test(line)) continue;
    const key = modTemplate(line.replace(/\s*\((?:implicit|rune|crafted|fractured|desecrated|enchant)\)\s*$/i, ""));
    if (!out.has(key)) out.set(key, pending);
    pending = undefined;
  }
  return out;
}

/** Resolve a copied base name (optionally "Superior ...") to a bundled base. */
export function findBase(data: CraftData, name: string): CraftBase | undefined {
  const clean = name.replace(/^Superior\s+/i, "").trim().toLowerCase();
  const exact = data.bases.find((b) => b.name.toLowerCase() === clean);
  if (exact) return exact;
  return data.bases.find((b) => b.name.toLowerCase().includes(clean));
}

/** Build the crafting state from a parsed item (shape matches @poe2/core's ParsedItem). */
export function stateFromParsed(
  data: CraftData,
  parsed: { baseType?: string; itemLevel?: number; rarity?: string; mods?: { text: string; source?: string }[] },
  rawText?: string,
): CraftState | undefined {
  const base = parsed.baseType ? findBase(data, parsed.baseType) : undefined;
  if (!base) return undefined;
  const index = modIndex(data);
  const exact = rawText ? advancedAffixes(rawText) : undefined;
  const explicit = new Set(["explicit", "fractured", "crafted", "desecrated", "unknown"]);
  const mods = (parsed.mods ?? [])
    .filter((m) => explicit.has(m.source ?? "explicit"))
    .map((m) => {
      const found = matchMod(index, m.text, parsed.itemLevel ?? 1);
      const side = exact?.get(modTemplate(m.text)) ?? found?.gen;
      return { text: m.text, gen: side, group: found?.group, matched: !!found };
    });
  return { baseId: base.id, rarity: parsed.rarity ?? "Normal", ilvl: parsed.itemLevel ?? 1, mods };
}
