import type { CharacterClass, GameData } from "@poe2/gamedata";
import { context, type ModContext, type Modifier, type ModStore } from "../mods.ts";
import { CHARACTER } from "./constants.ts";

/**
 * The character itself before tree and items: class attributes and base life/mana from game data,
 * plus what level and attributes grant. Everything is added as ordinary modifiers with source
 * "class:<name>" / "level" / "attributes", so breakdowns show it like any other source.
 */

const mod = (name: string, value: number, source: string, stat: string, extra: Partial<Modifier> = {}): Modifier => ({
  name,
  type: "BASE",
  value,
  keywords: [],
  target: "self",
  stat,
  source,
  ...extra,
});

export function findClass(gd: GameData, className: string): CharacterClass | undefined {
  return gd.classes.get(className) ?? [...gd.classes.values()].find((c) => c.name.toLowerCase() === className.toLowerCase());
}

/**
 * The tree start node of a class. The tree names its six starts after the PoE 1 classes; PoE 2
 * classes share a start with the PoE 1 class that has the same starting attributes
 * (Warrior with Marauder, Sorceress with Witch, ...), as the game data shows.
 */
export function classStartNode(gd: GameData, className: string): number | undefined {
  const cls = findClass(gd, className);
  if (!cls) return undefined;
  const rootByName = new Map<string, number>();
  for (const id of gd.tree.roots) {
    const n = gd.tree.nodes.get(id);
    if (n) rootByName.set(n.name.toUpperCase(), id);
  }
  const direct = rootByName.get(cls.name.toUpperCase());
  if (direct !== undefined) return direct;
  for (const other of gd.classes.values()) {
    if (other.str === cls.str && other.dex === cls.dex && other.int === cls.int) {
      const id = rootByName.get(other.name.toUpperCase());
      if (id !== undefined) return id;
    }
  }
  return undefined;
}

export function characterMods(cls: CharacterClass, level: number, questSpirit: number): Modifier[] {
  const src = `class:${cls.name}`;
  const k = CHARACTER;
  return [
    mod("Str", cls.str, src, "base_strength"),
    mod("Dex", cls.dex, src, "base_dexterity"),
    mod("Int", cls.int, src, "base_intelligence"),
    mod("Life", cls.life, src, "base_maximum_life"),
    mod("Mana", cls.mana, src, "base_maximum_mana"),
    mod("Life", k.lifePerLevel.value * level, "level", "life_per_level"),
    mod("Mana", k.manaPerLevel.value * level, "level", "mana_per_level"),
    mod("Accuracy", k.accuracyPerLevel.value * level, "level", "accuracy_rating_per_level"),
    mod("Evasion", k.baseEvasion.value, "character", "base_evasion_rating"),
    mod("Life", k.lifePerStrength.value, "attributes", "life_per_strength", { per: { stat: "Str", div: 1 } }),
    mod("Mana", k.manaPerIntelligence.value, "attributes", "mana_per_intelligence", { per: { stat: "Int", div: 1 } }),
    mod("Accuracy", k.accuracyPerDexterity.value, "attributes", "accuracy_per_dexterity", { per: { stat: "Dex", div: 1 } }),
    ...(questSpirit ? [mod("Spirit", questSpirit, "quests", "quest_spirit")] : []),
  ];
}

export interface Attributes {
  str: number;
  dex: number;
  int: number;
}

/** Strength = (flat Str + all attributes + hybrids) x (1 + increased) x more, rounded down. */
export function calcAttributes(store: ModStore, ctx: ModContext): Attributes {
  const one = (name: "Str" | "Dex" | "Int") => {
    const hybrids = { Str: ["StrDex", "StrInt"], Dex: ["StrDex", "DexInt"], Int: ["StrInt", "DexInt"] }[name];
    const flat = store.sum("BASE", [name, "AllAttributes", ...hybrids], ctx);
    const inc = store.sum("INC", [name, "AllAttributes"], ctx);
    return Math.max(0, Math.floor(flat * (1 + inc / 100) * store.more([name, "AllAttributes"], ctx)));
  };
  return { str: one("Str"), dex: one("Dex"), int: one("Int") };
}

/**
 * Numbers that "per" modifiers scale with. Attributes are computed without "per" modifiers first
 * (attributes per attribute are rare and would loop).
 */
export function characterValues(store: ModStore, level: number, counters: Record<string, number>, conditions: Iterable<string>): { attributes: Attributes; values: Map<string, number> } {
  const attributes = calcAttributes(store, context([], conditions, new Map()));
  const values = new Map<string, number>(Object.entries(counters));
  values.set("Str", attributes.str);
  values.set("Dex", attributes.dex);
  values.set("Int", attributes.int);
  values.set("Level", level);
  return { attributes, values };
}
