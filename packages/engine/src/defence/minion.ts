import type { GameData, MonsterVariety } from "@poe2/gamedata";
import type { ModContext, ModStore } from "../mods.ts";
import { CHARACTER } from "./constants.ts";

/**
 * A minion's defences: the monster level table (ally life, armour, evasion) x the variety's own
 * multipliers and resists, then the minion's modifiers (player "Minions have ..." + gem + supports).
 * Resists are capped at the same max as the player's unless a minion max-resist mod raises it.
 */

export interface MinionDefenceResult {
  life: number;
  energyShield: number;
  armour: number;
  evasion: number;
  resists: { fire: number; cold: number; lightning: number; chaos: number };
  maxResists: { fire: number; cold: number; lightning: number; chaos: number };
  movementSpeed: number;
}

export function minionDefence(gd: GameData, variety: MonsterVariety, level: number, store: ModStore, ctx: ModContext): MinionDefenceResult {
  const lvl = gd.monsterLevel(level);
  const scale = (names: string[], base: number, incNames = names) =>
    Math.floor((base + store.sum("BASE", names, ctx)) * Math.max(0, 1 + store.sum("INC", incNames, ctx) / 100) * store.more(incNames, ctx));

  const life = scale(["Life"], lvl.allyLife * variety.lifeMultiplier);
  const energyShield = scale(["EnergyShield"], 0, ["EnergyShield", "Defences"]);
  const armour = scale(["Armour"], lvl.armour, ["Armour", "ArmourAndEvasion", "Defences"]);
  const evasion = scale(["Evasion"], lvl.evasion, ["Evasion", "ArmourAndEvasion", "Defences"]);

  const allMax = store.sum("BASE", ["AllResistMax"], ctx);
  const one = (el: "Fire" | "Cold" | "Lightning" | "Chaos", base: number) => {
    const elemental = el !== "Chaos";
    const max = Math.min(
      CHARACTER.resistHardCap.value,
      CHARACTER.maxResist.value + allMax + store.sum("BASE", [`${el}ResistMax`, ...(elemental ? ["ElementalResistMax"] : [])], ctx),
    );
    const value = base + store.sum("BASE", [`${el}Resist`, "AllResist", ...(elemental ? ["ElementalResist"] : [])], ctx);
    return { value: Math.min(value, max), max };
  };
  const f = one("Fire", variety.resists.fire);
  const c = one("Cold", variety.resists.cold);
  const l = one("Lightning", variety.resists.lightning);
  const ch = one("Chaos", variety.resists.chaos);
  return {
    life,
    energyShield,
    armour,
    evasion,
    resists: { fire: f.value, cold: c.value, lightning: l.value, chaos: ch.value },
    maxResists: { fire: f.max, cold: c.max, lightning: l.max, chaos: ch.max },
    movementSpeed: Math.max(0, 1 + store.sum("INC", ["MovementSpeed"], ctx) / 100) * store.more(["MovementSpeed"], ctx),
  };
}
