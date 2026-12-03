import { context, type ModStore } from "../mods.ts";
import type { HitResult } from "./hit.ts";

/**
 * Damaging ailments from a hit: ignite (fire), bleeding (physical), poison (physical + chaos).
 *
 * The values below match the game's GameConstants table on 0.5.5.10 and are the fallback;
 * `ailmentRulesFrom(gd.constants)` reads the live numbers (magnitude per minute / 60, durations).
 * In PoE 2 the chance to ignite also depends on the hit vs the enemy's ailment threshold; until
 * that is modelled the chance comes from modifiers or the build config.
 */
export const AILMENT_RULES = {
  ignite: { fromTypes: ["Fire"], percentPerSecond: 20, duration: 4, stacks: false },
  bleed: { fromTypes: ["Physical"], percentPerSecond: 15, duration: 5, stacks: false },
  poison: { fromTypes: ["Physical", "Chaos"], percentPerSecond: 20, duration: 2, stacks: true },
  verified: false,
} as const;

export type AilmentRules = Record<"ignite" | "bleed" | "poison", { fromTypes: string[]; percentPerSecond: number; duration: number; stacks: boolean }>;

/**
 * The same rules built from the game's GameConstants table (the values above are the fallback when
 * an older data folder has no constants). Percent-per-minute / 60 gives the percent per second.
 */
export function ailmentRulesFrom(constants: Map<string, number>): AilmentRules {
  const c = (id: string, fallback: number) => constants.get(id) ?? fallback;
  return {
    ignite: { fromTypes: ["Fire"], percentPerSecond: c("IgniteHitDamagePercentPerMinute", 1200) / 60, duration: c("BaseIgniteDuration", 4), stacks: false },
    bleed: { fromTypes: ["Physical"], percentPerSecond: c("BleedingHitDamagePercentPerMinute", 900) / 60, duration: c("BaseBleedingDuration", 5), stacks: false },
    poison: { fromTypes: ["Physical", "Chaos"], percentPerSecond: c("PoisonHitDamagePercentPerMinute", 1200) / 60, duration: c("BasePoisonDuration", 2), stacks: true },
  };
}

export type Ailment = "ignite" | "bleed" | "poison";

export interface AilmentResult {
  ailment: Ailment;
  chance: number;
  /** Damage per second of one instance. */
  perSecond: number;
  /** Average stacks (poison) or 1 / chance-weighted uptime (ignite, bleed). */
  instances: number;
  dps: number;
  /** How long one application stays, in seconds (after duration modifiers). */
  duration: number;
}

const CHANCE_STAT: Record<Ailment, string> = { ignite: "IgniteChance", bleed: "BleedChance", poison: "PoisonChance" };
const DAMAGE_STAT: Record<Ailment, string> = { ignite: "IgniteDamage", bleed: "BleedDamage", poison: "PoisonDamage" };

export function calcAilments(
  store: ModStore,
  hit: HitResult,
  keywords: string[],
  opts: { conditions?: Iterable<string>; chanceOverride?: Partial<Record<Ailment, number>>; rules?: AilmentRules } = {},
): AilmentResult[] {
  const ctx = context(["DamageOverTime", "Ailment", ...keywords], opts.conditions);
  const out: AilmentResult[] = [];
  for (const ailment of ["ignite", "bleed", "poison"] as Ailment[]) {
    const rule = (opts.rules ?? AILMENT_RULES)[ailment];
    const chance = Math.min(100, opts.chanceOverride?.[ailment] ?? store.sum("BASE", [CHANCE_STAT[ailment]], ctx) * (1 + store.sum("INC", [CHANCE_STAT[ailment]], ctx) / 100));
    if (chance <= 0) continue;
    // Based on the hit's damage of the source types, before enemy resistance (re-applied below).
    const source = hit.types
      .filter((t) => (rule.fromTypes as readonly string[]).includes(t.type))
      .reduce((s, t) => s + t.average / Math.max(0.01, 1 - t.resist / 100), 0);
    const names = ["Damage", DAMAGE_STAT[ailment]];
    const scale = (1 + (store.sum("INC", names, ctx) - 0) / 100) * store.more(names, ctx);
    const perSecond = ((source * rule.percentPerSecond) / 100) * Math.max(0, scale);
    const duration = rule.duration * (1 + store.sum("INC", ["AilmentDuration", `${DAMAGE_STAT[ailment]}Duration`], ctx) / 100);
    const instances = rule.stacks ? hit.speed.rate * (chance / 100) * duration : Math.min(1, hit.speed.rate * (chance / 100) * duration);
    out.push({ ailment, chance, perSecond, instances, dps: perSecond * instances, duration });
  }
  return out;
}
