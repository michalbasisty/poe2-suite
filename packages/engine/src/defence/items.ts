import type { BaseItem, GameData, RuneEffect } from "@poe2/gamedata";
import type { BuildItem } from "../build.ts";
import { context, ModStore, type Modifier } from "../mods.ts";
import type { StatCollector } from "../sources.ts";

/**
 * One item's own defences, the way the item tooltip shows them:
 *   (base from the item base + local flat) x (1 + local increased + quality)
 * Local stats (Local* names) only change their own item. The tooltip numbers then go into the
 * character's store as flat Armour / Evasion / EnergyShield / BlockChance / Spirit.
 */

export interface ItemDefence {
  slot: string;
  armour: number;
  evasion: number;
  energyShield: number;
  /** Shield block chance as the tooltip shows it. */
  block: number;
  spirit: number;
  /** Movement speed from the base (body armour / shield penalties), in percent. */
  movementSpeed: number;
  quality: number;
}

const prop = (base: BaseItem | undefined, key: string): number => {
  const p = base?.properties[key];
  if (p === undefined) return 0;
  return typeof p === "number" ? p : p.max;
};

/** Stats of one build item: base implicits, mods with their rolls, and raw extra stats. */
export function buildItemStats(gd: GameData, item: BuildItem, opts: { bonded?: boolean } = {}): Record<string, number> {
  const stats: Record<string, number> = {};
  const base = gd.baseItems.get(item.baseId);
  const hasImplicitMods = item.mods.some((m) => m.kind === "implicit");
  const refs = [...(hasImplicitMods ? [] : (base?.implicits ?? []).map((id) => ({ id, values: undefined as number[] | undefined }))), ...item.mods];
  for (const ref of refs) {
    const mod = gd.mods.get(ref.id);
    if (!mod) continue;
    mod.stats.forEach((s, i) => {
      stats[s.id] = (stats[s.id] ?? 0) + (ref.values?.[i] ?? s.max);
    });
  }
  for (const [id, v] of Object.entries(item.extraStats ?? {})) stats[id] = (stats[id] ?? 0) + v;
  // Socketed runes / soul cores: what a rune grants depends on the item class. Copied text and PoB
  // also list each rune's line (as a "rune" mod, or as an unmapped raw stat), so only those lines are
  // skipped: a stat that merely coincides with an affix still stacks, and two runes stack twice.
  if (base && item.socketed?.length) {
    const fromText = new Set<string>(Object.keys(item.extraStats ?? {}));
    for (const ref of item.mods) {
      if (ref.kind !== "rune") continue;
      for (const s of gd.mods.get(ref.id)?.stats ?? []) fromText.add(s.id);
    }
    for (const runeId of item.socketed) {
      const effect = runeEffect(gd, runeId, base.itemClass);
      if (!effect) continue;
      for (const [id, v] of Object.entries(effect.stats)) {
        if (fromText.has(id)) continue;
        stats[id] = (stats[id] ?? 0) + v;
      }
      // Bonded lines are only active with the Shaman's "Wisdom of the Maji" (which the caller
      // checks); "Bonded" is not a two-rune rule.
      if (opts.bonded) for (const [id, v] of Object.entries(effect.bonded)) stats[id] = (stats[id] ?? 0) + v;
    }
  }
  return stats;
}

/** The effect a rune gives in an item of this class (its "All Equipment" stats as fallback). */
export function runeEffect(gd: GameData, runeId: string, itemClass: string): RuneEffect | undefined {
  const rune = gd.runes.get(runeId);
  return rune ? (rune.byClass[itemClass] ?? rune.any) : undefined;
}

export function itemDefence(gd: GameData, slot: string, item: BuildItem, mods: Modifier[]): ItemDefence {
  const base = gd.baseItems.get(item.baseId);
  const local = new ModStore().add(...mods.filter((m) => m.name.startsWith("Local")));
  const ctx = context([]);
  const quality = item.quality ?? 0;
  const inc = (...names: string[]) => local.sum("INC", [...names, "LocalDefences"], ctx);
  const isDefenceBase = ["armour", "evasion", "energy_shield"].some((k) => base?.properties[k] !== undefined);
  // Quality on armour pieces is increased defences; on other items it does other things.
  const q = isDefenceBase ? quality : 0;
  const calc = (key: string, flat: string, ...incNames: string[]) => {
    const total = prop(base, key) + local.sum("BASE", [flat], ctx);
    return Math.round(total * (1 + (inc(...incNames) + q) / 100));
  };
  const armour = calc("armour", "LocalArmour", "LocalArmour", "LocalArmourAndEvasion", "LocalArmourAndEnergyShield");
  const evasion = calc("evasion", "LocalEvasion", "LocalEvasion", "LocalArmourAndEvasion", "LocalEvasionAndEnergyShield");
  const energyShield = calc("energy_shield", "LocalEnergyShield", "LocalEnergyShield", "LocalArmourAndEnergyShield", "LocalEvasionAndEnergyShield");
  const blockBase = prop(base, "block") + local.sum("BASE", ["LocalBlockChance"], ctx);
  const block = blockBase * (1 + local.sum("INC", ["LocalBlockChance"], ctx) / 100);
  const spirit = Math.round((prop(base, "spirit") + local.sum("BASE", ["LocalSpirit"], ctx)) * (1 + local.sum("INC", ["LocalSpirit"], ctx) / 100));
  return { slot, armour, evasion, energyShield, block, spirit, movementSpeed: prop(base, "movement_speed") / 100, quality };
}

/** Interpret an item's stats, add its global stats and its tooltip defences to the character. */
export function addBuildItem(gd: GameData, collector: StatCollector, store: ModStore, slot: string, item: BuildItem, opts: { bonded?: boolean } = {}): ItemDefence {
  const source = `item:${slot}`;
  const mods = collector.add(source, buildItemStats(gd, item, opts));
  store.add(...mods.filter((m) => !m.name.startsWith("Local")));
  const def = itemDefence(gd, slot, item, mods);
  const flat = (name: string, value: number, type: "BASE" | "INC" = "BASE") => {
    if (value) store.add({ name, type, value, keywords: [], target: "self", stat: `item_${name.toLowerCase()}`, source });
  };
  flat("Armour", def.armour);
  flat("Evasion", def.evasion);
  flat("EnergyShield", def.energyShield);
  flat("ShieldBlock", def.block);
  flat("Spirit", def.spirit);
  flat("MovementSpeed", def.movementSpeed, "INC");
  return def;
}
