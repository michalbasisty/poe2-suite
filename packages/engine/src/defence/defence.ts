import type { MonsterLevelStats } from "@poe2/gamedata";
import type { DefenceResult, StatLine } from "../build.ts";
import { hitChance } from "../calc/hit.ts";
import { modValue, type ModContext, type ModStore } from "../mods.ts";
import { calcAttributes } from "./character.ts";
import { CHARACTER } from "./constants.ts";

/**
 * Character defences from a finished ModStore:
 *   pool   = flat x (1 + increased) x more            (life, mana, ES, armour, evasion, spirit)
 *   resist = sum of flat resists + penalty, capped at max (75 + max mods, never above 90)
 *   block  = (shield block + flat block) x (1 + increased block), capped at max block
 *   evade / deflect chance = 100 - the hit pipeline's hit chance for a monster's accuracy
 *   armour = armour / (armour + 10 x hit), capped with other reduction at 90%
 * Formula constants are in constants.ts with their source; unverified ones are reported.
 */

export interface DefenceOptions {
  /** Level table row of the enemy we measure evasion / armour against. */
  enemy?: MonsterLevelStats;
  /** Resist penalty after the campaign, as a negative number. */
  resistPenalty?: number;
  /** Spirit reserved by skills. */
  spiritReserved?: number;
  /** From GameConstants when the data folder has it (DefaultMaxEvadeChancePercent). */
  maxEvade?: number;
  /** From GameConstants when the data folder has it (BasePercentDamageDeflected). */
  deflectPrevented?: number;
  /** Chaos Inoculation allocated: maximum Life is 1 and chaos damage cannot touch the character. */
  chaosInoculation?: boolean;
  /** Iron Reflexes allocated: all evasion rating becomes armour. */
  ironReflexes?: boolean;
}

type Resists = { fire: number; cold: number; lightning: number; chaos: number };
const ELEMENTS = ["Fire", "Cold", "Lightning"] as const;

/** Each source's flat part, then the increased and more parts, for breakdown views. */
function line(store: ModStore, names: string[], incNames: string[], ctx: ModContext, value: number): StatLine {
  const bySource = new Map<string, number>();
  for (const m of store.matching("BASE", names, ctx)) bySource.set(m.source, (bySource.get(m.source) ?? 0) + modValue(m, ctx));
  const parts = [...bySource].map(([source, v]) => ({ source, value: v }));
  const inc = store.sum("INC", incNames, ctx);
  if (inc) parts.push({ source: "increased %", value: inc });
  const more = store.more(incNames, ctx);
  if (more !== 1) parts.push({ source: "more x", value: more });
  return { value, parts };
}

function pool(store: ModStore, ctx: ModContext, names: string[], incNames: string[] = names) {
  const flat = store.sum("BASE", names, ctx);
  const inc = store.sum("INC", incNames, ctx);
  const value = Math.max(0, flat * Math.max(0, 1 + inc / 100) * store.more(incNames, ctx));
  return { flat, inc, value };
}

export function armourReduction(armour: number, hit: number): number {
  if (armour <= 0 || hit <= 0) return 0;
  return (100 * armour) / (armour + CHARACTER.armourFactor.value * hit);
}

export function calcDefence(store: ModStore, ctx: ModContext, opts: DefenceOptions = {}): DefenceResult {
  const breakdown: Record<string, StatLine> = {};
  const attributes = calcAttributes(store, ctx);

  const lifePool = pool(store, ctx, ["Life"]);
  const lifeToEs = Math.min(100, store.sum("BASE", ["LifeToEnergyShield"], ctx));
  // "Maximum Life is 1" (Chaos Inoculation) sets the pool after every increase, per the game.
  const life = opts.chaosInoculation ? 1 : Math.floor(lifePool.value * (1 - lifeToEs / 100));
  breakdown.life = opts.chaosInoculation
    ? { value: 1, parts: [{ source: "Chaos Inoculation: maximum Life is 1", value: 1, kind: "override" }] }
    : line(store, ["Life"], ["Life"], ctx, life);
  const mana = Math.floor(pool(store, ctx, ["Mana"]).value);
  breakdown.mana = line(store, ["Mana"], ["Mana"], ctx, mana);

  const esInc = ["EnergyShield", "ArmourAndEnergyShield", "EvasionAndEnergyShield", "Defences"];
  const es = pool(store, ctx, ["EnergyShield"], esInc);
  const energyShield = Math.floor(es.value + (lifePool.value * lifeToEs) / 100);
  breakdown.energyShield = line(store, ["EnergyShield"], esInc, ctx, energyShield);

  const armInc = ["Armour", "ArmourAndEvasion", "ArmourAndEnergyShield", "Defences"];
  let armour = Math.floor(pool(store, ctx, ["Armour"], armInc).value);
  breakdown.armour = line(store, ["Armour"], armInc, ctx, armour);

  const evaInc = ["Evasion", "ArmourAndEvasion", "EvasionAndEnergyShield", "Defences"];
  let evasion = Math.floor(pool(store, ctx, ["Evasion"], evaInc).value);
  breakdown.evasion = line(store, ["Evasion"], evaInc, ctx, evasion);
  // Iron Reflexes: "Converts all Evasion Rating to Armour" — done after both are finished, so the
  // conversion does not feed the evasion increases a second time.
  if (opts.ironReflexes && evasion > 0) {
    const converted = evasion;
    armour += converted;
    evasion = 0;
    breakdown.armour = { ...breakdown.armour, value: armour, parts: [...(breakdown.armour.parts ?? []), { source: "Iron Reflexes: evasion converted", value: converted, kind: "conversion" }] };
    breakdown.evasion = { value: 0, parts: [{ source: "Iron Reflexes: evasion converted to armour", value: 0, kind: "conversion" }] };
  }

  const deflectFlat =
    store.sum("BASE", ["Deflection"], ctx) +
    (evasion * store.sum("BASE", ["DeflectionFromEvasion"], ctx)) / 100 +
    (armour * store.sum("BASE", ["DeflectionFromArmour"], ctx)) / 100;
  const deflection = Math.floor(deflectFlat * Math.max(0, 1 + store.sum("INC", ["Deflection"], ctx) / 100) * store.more(["Deflection"], ctx));
  breakdown.deflection = { value: deflection, parts: [{ source: "flat and % of evasion / armour", value: deflectFlat }] };

  const spirit = Math.floor(pool(store, ctx, ["Spirit"]).value);
  breakdown.spirit = line(store, ["Spirit"], ["Spirit"], ctx, spirit);

  // Runic Ward: a separate pool with its own recharge. The absorption order is not modelled yet, so the
  // number is reported and marked unverified like the other constants.
  const ward = Math.floor(pool(store, ctx, ["Ward"]).value);
  breakdown.ward = line(store, ["Ward"], ["Ward"], ctx, ward);

  const accuracy = Math.floor(pool(store, ctx, ["Accuracy"]).value);

  const blockMax = CHARACTER.maxBlock.value + store.sum("BASE", ["BlockChanceMax"], ctx);
  const blockFlat = store.sum("BASE", ["ShieldBlock", "BlockChance"], ctx);
  const block = Math.min(blockMax, blockFlat * Math.max(0, 1 + store.sum("INC", ["BlockChance"], ctx) / 100) * store.more(["BlockChance"], ctx));
  breakdown.block = line(store, ["ShieldBlock", "BlockChance"], ["BlockChance"], ctx, block);

  // Resistances.
  const penalty = opts.resistPenalty ?? CHARACTER.resistPenalty.value;
  const allMax = store.sum("BASE", ["AllResistMax"], ctx);
  const resistOf = (el: string, elemental: boolean) =>
    store.sum("BASE", [`${el}Resist`, "AllResist", ...(elemental ? ["ElementalResist"] : [])], ctx) + penalty;
  const maxOf = (el: string, elemental: boolean) =>
    Math.min(
      CHARACTER.resistHardCap.value,
      CHARACTER.maxResist.value + allMax + store.sum("BASE", [`${el}ResistMax`, ...(elemental ? ["ElementalResistMax"] : [])], ctx),
    );
  const uncapped: Resists = { fire: 0, cold: 0, lightning: 0, chaos: 0 };
  const maxResists: Resists = { fire: 0, cold: 0, lightning: 0, chaos: 0 };
  for (const el of [...ELEMENTS, "Chaos"] as const) {
    const key = el.toLowerCase() as keyof Resists;
    const elemental = el !== "Chaos";
    uncapped[key] = resistOf(el, elemental);
    maxResists[key] = maxOf(el, elemental);
    breakdown[`${key}Resist`] = line(store, [`${el}Resist`, "AllResist", ...(elemental ? ["ElementalResist"] : [])], [], ctx, uncapped[key]);
  }
  const resists: Resists = {
    fire: Math.min(uncapped.fire, maxResists.fire),
    cold: Math.min(uncapped.cold, maxResists.cold),
    lightning: Math.min(uncapped.lightning, maxResists.lightning),
    // Immunity, shown as the 100% the character sheet reads: chaos damage cannot bypass the pool.
    chaos: opts.chaosInoculation ? 100 : Math.min(uncapped.chaos, maxResists.chaos),
  };
  if (opts.chaosInoculation) breakdown.chaosResist = { value: 100, parts: [{ source: "Chaos Inoculation: immune to chaos damage", value: 100, kind: "override" }] };

  const movementSpeed = Math.max(0, 1 + store.sum("INC", ["MovementSpeed"], ctx) / 100) * store.more(["MovementSpeed"], ctx);

  // Mitigation against the configured enemy level.
  const enemy = opts.enemy;
  const evadeOf = (rating: number) =>
    enemy && rating > 0 ? Math.min(opts.maxEvade ?? CHARACTER.maxEvade.value, Math.max(0, 100 - hitChance(enemy.accuracy, rating))) : 0;
  const physicalReduction = Math.min(CHARACTER.maxPhysicalReduction.value, store.sum("BASE", ["PhysicalDamageReduction"], ctx));
  const hits = enemy ? [enemy.physicalDamage, enemy.physicalDamage * 5, enemy.physicalDamage * 20] : [100, 1000, 5000];
  const mitigation = {
    evadeChance: evadeOf(evasion),
    deflectChance: evadeOf(deflection),
    deflectPrevented: (opts.deflectPrevented ?? CHARACTER.deflectPrevented.value) + store.sum("BASE", ["DeflectedDamage"], ctx),
    blockChance: block,
    physicalReduction,
    armourVsElemental: {
      fire: store.sum("BASE", ["ArmourAppliesToElemental", "ArmourAppliesToFire"], ctx),
      cold: store.sum("BASE", ["ArmourAppliesToElemental", "ArmourAppliesToCold"], ctx),
      lightning: store.sum("BASE", ["ArmourAppliesToElemental", "ArmourAppliesToLightning"], ctx),
    },
    manaBeforeLife: store.sum("BASE", ["DamageTakenFromManaFirst"], ctx),
    armourVsHits: hits.map((hit) => ({
      hit: Math.round(hit),
      reduction: Math.min(CHARACTER.maxPhysicalReduction.value, armourReduction(armour, hit) + physicalReduction),
    })),
  };

  // Recovery per second. Flat life regen is already per second (the game's display unit).
  // "Recovery rate" scales every way of recovering that pool, regeneration included.
  const rate = (name: string) => Math.max(0, 1 + store.sum("INC", [name], ctx) / 100);
  const lifeRegen =
    (store.sum("BASE", ["LifeRegenFlat"], ctx) + (life * store.sum("BASE", ["LifeRegenPercent"], ctx)) / 100 / 60) * rate("LifeRegen") * rate("LifeRecoveryRate");
  const manaRegen =
    ((mana * CHARACTER.manaRegenPerMinute.value) / 100 / 60 + store.sum("BASE", ["ManaRegenFlat"], ctx)) * rate("ManaRegen") * rate("ManaRecovery");
  const energyShieldRecharge =
    ((energyShield * CHARACTER.energyShieldRechargePerMinute.value) / 100 / 60) * rate("EnergyShieldRecharge") * rate("EnergyShieldRecovery");

  return {
    life,
    mana,
    energyShield,
    spirit,
    spiritReserved: opts.spiritReserved ?? 0,
    /** Runic Ward pool. Its absorption order is not modelled yet; the number is reported, not applied. */
    ward,
    armour,
    evasion,
    deflection,
    block,
    /** The cap `block` is clamped to: 75% plus "additional maximum block". */
    maxBlock: blockMax,
    resists,
    uncappedResists: uncapped,
    maxResists,
    attributes,
    movementSpeed,
    accuracy,
    mitigation,
    recovery: { lifeRegen, manaRegen, energyShieldRecharge },
    breakdown,
  };
}
