import { context, type ModStore } from "../mods.ts";
import { applyConversion, type ConversionLine, type Ranges } from "./conversion.ts";

/**
 * The core hit pipeline, shared by the player and every minion:
 *
 *   per damage type: (base + added) x (1 + increased) x more x (1 - enemy resist)
 *   average hit x crit effect x hit chance x uses per second = hit DPS
 *
 * Every factor is returned so a UI can show exactly where a number comes from.
 * Not yet modelled (see the plan): conversion / gain-as, armour vs physical, ailments, ...
 */

export const DAMAGE_TYPES = ["Physical", "Fire", "Cold", "Lightning", "Chaos"] as const;
export type DamageType = (typeof DAMAGE_TYPES)[number];
const ELEMENTAL = new Set<DamageType>(["Fire", "Cold", "Lightning"]);

/** PoE 2 base critical damage bonus: +100%. */
export const BASE_CRIT_BONUS = 100;

export interface HitSkill {
  name: string;
  /** Skill types from game data (Attack, Spell, Melee, Projectile, Area, ...). */
  keywords: string[];
  /** Base damage per type before any modifiers (weapon or skill base damage). */
  base: Partial<Record<DamageType, { min: number; max: number }>>;
  /** Base uses per second (1 / attack or cast time). */
  baseRate: number;
  /** Base critical hit chance in percent. */
  baseCrit: number;
  /** Damage effectiveness for flat added damage, 1 = 100%. */
  addedEffectiveness?: number;
}

export interface Enemy {
  resists: Partial<Record<DamageType, number>>;
  evasion: number;
}

export const DEFAULT_ENEMY: Enemy = { resists: {}, evasion: 0 };

export interface TypeBreakdown {
  type: DamageType;
  baseMin: number;
  baseMax: number;
  addedMin: number;
  addedMax: number;
  /** Net change from conversion / gain as extra (negative when converted away). */
  convertedMin: number;
  convertedMax: number;
  increased: number;
  more: number;
  penetration: number;
  /** Enemy resistance after penetration. */
  resist: number;
  min: number;
  max: number;
  average: number;
}

export interface HitResult {
  skill: string;
  types: TypeBreakdown[];
  conversion: ConversionLine[];
  averageHit: number;
  crit: { chance: number; baseChance: number; increased: number; more: number; bonus: number; multiplier: number; effect: number };
  speed: { base: number; increased: number; more: number; rate: number };
  hitChance: number;
  accuracy: number;
  /** Average damage per use including crits and misses. */
  averageDamage: number;
  dps: number;
}

/**
 * Accuracy vs evasion. These are the PoE 1 constants (scale x acc / (acc + (eva x factor)^exp)),
 * NOT yet confirmed for PoE 2: verifying them in game is part of milestone 2. With 0 enemy
 * evasion (the default) every attack hits.
 */
export const HIT_FORMULA = { scale: 1.25, evasionFactor: 0.2, exponent: 0.9, min: 5, max: 100, verified: false };

export function hitChance(accuracy: number, evasion: number): number {
  if (evasion <= 0) return 100;
  const f = HIT_FORMULA;
  if (accuracy <= 0) return f.min;
  const chance = (f.scale * accuracy * 100) / (accuracy + Math.pow(evasion * f.evasionFactor, f.exponent));
  return Math.min(f.max, Math.max(f.min, chance));
}

export function calcHit(store: ModStore, skill: HitSkill, opts: { conditions?: Iterable<string>; enemy?: Enemy } = {}): HitResult {
  const kw = new Set(["Hit", ...skill.keywords]);
  const ctx = context(kw, opts.conditions);
  const enemy = opts.enemy ?? DEFAULT_ENEMY;
  const eff = skill.addedEffectiveness ?? 1;

  const types: TypeBreakdown[] = [];
  const dealsNo = (type: DamageType) =>
    (ELEMENTAL.has(type) && store.flag("DealNoElemental", ctx)) || store.flag(`DealNo${type}`, ctx);

  // 1. Base + flat added, per type.
  const pre = {} as Ranges;
  const added = {} as Ranges;
  for (const type of DAMAGE_TYPES) {
    const base = skill.base[type] ?? { min: 0, max: 0 };
    added[type] = { min: store.sum("BASE", [`${type}Min`], ctx) * eff, max: store.sum("BASE", [`${type}Max`], ctx) * eff };
    pre[type] = { min: base.min + added[type].min, max: base.max + added[type].max };
  }
  // 2. Conversion and gain as extra.
  const { ranges, lines: conversion } = applyConversion(store, pre, ctx);

  // 3. Modifiers of the final type, then enemy resistance minus penetration.
  for (const type of DAMAGE_TYPES) {
    const r = ranges[type];
    if (dealsNo(type) || r.min + r.max <= 0) continue;
    const base = skill.base[type] ?? { min: 0, max: 0 };
    const names = ["Damage", `${type}Damage`, ...(ELEMENTAL.has(type) ? ["ElementalDamage"] : [])];
    const increased = store.sum("INC", names, ctx);
    const more = store.more(names, ctx);
    const penetration = store.sum("BASE", [`${type}Penetration`, ...(ELEMENTAL.has(type) ? ["ElementalPenetration"] : [])], ctx);
    const resist = (enemy.resists[type] ?? 0) - penetration;
    const factor = Math.max(0, 1 + increased / 100) * more * (1 - resist / 100);
    const min = r.min * factor;
    const max = r.max * factor;
    types.push({
      type,
      baseMin: base.min,
      baseMax: base.max,
      addedMin: added[type].min,
      addedMax: added[type].max,
      convertedMin: r.min - pre[type].min,
      convertedMax: r.max - pre[type].max,
      increased,
      more,
      penetration,
      resist,
      min,
      max,
      average: (min + max) / 2,
    });
  }
  const averageHit = types.reduce((s, t) => s + t.average, 0);

  const baseChance = skill.baseCrit + store.sum("BASE", ["CritChanceBase"], ctx);
  const critInc = store.sum("INC", ["CritChance"], ctx);
  const critMore = store.more(["CritChance"], ctx);
  const chance = Math.min(100, Math.max(0, baseChance * (1 + critInc / 100) * critMore));
  // Critical damage bonus: base +100%, plus flat bonus, scaled by "increased Critical Damage Bonus".
  const bonus = (BASE_CRIT_BONUS + store.sum("BASE", ["CritBonus"], ctx)) * (1 + store.sum("INC", ["CritBonus"], ctx) / 100) * store.more(["CritBonus"], ctx);
  const multiplier = 1 + bonus / 100;
  const effect = 1 + (chance / 100) * (multiplier - 1);

  const speedInc = store.sum("INC", ["Speed"], ctx);
  const speedMore = store.more(["Speed"], ctx);
  const rate = skill.baseRate * Math.max(0, 1 + speedInc / 100) * speedMore;

  const accuracyBase = store.sum("BASE", ["Accuracy"], ctx);
  const accuracy = accuracyBase * (1 + store.sum("INC", ["Accuracy"], ctx) / 100) * store.more(["Accuracy"], ctx);
  const hit = kw.has("Attack") ? hitChance(accuracy, enemy.evasion) : 100;

  const averageDamage = averageHit * effect * (hit / 100);
  return {
    skill: skill.name,
    types,
    conversion,
    averageHit,
    crit: { chance, baseChance, increased: critInc, more: critMore, bonus, multiplier, effect },
    speed: { base: skill.baseRate, increased: speedInc, more: speedMore, rate },
    hitChance: hit,
    accuracy,
    averageDamage,
    dps: averageDamage * rate,
  };
}
