/** One minion skill as calculated by the engine bridge (bridge.lua `minions`). Raw PoB output. */
export interface RawMinionCalc {
  groupIndex: number;
  groupLabel?: string;
  gems: string[];
  /** The player skill that summons it, e.g. "Raise Zombie". */
  summonSkill: string;
  /** PoB minion id, e.g. "RaisedZombie". */
  minionId: string;
  minionName: string;
  /** The minion's own skill this pass used as main skill, e.g. "Minion Melee Step". */
  minionSkill?: string;
  minionSkillIndex: number;
  level?: number;
  /** How many of this minion can be active, from the minion's limit stat. */
  activeLimit?: number;
  activeLimitName?: string;
  /** PoB's skill count (the "count" box on the socket group). */
  skillCount?: number;
  /** env.minion.output, numbers/strings only. */
  output: Record<string, number | string | boolean>;
  mainHand?: Record<string, number | string | boolean>;
  offHand?: Record<string, number | string | boolean>;
}

export const DAMAGE_TYPES = ["Physical", "Lightning", "Cold", "Fire", "Chaos"] as const;
export type DamageType = (typeof DAMAGE_TYPES)[number];

export interface DamageRange {
  type: DamageType;
  min: number;
  max: number;
  average: number;
  /** Share of the average hit, 0..100. */
  percent: number;
}

export interface MinionOffence {
  skill?: string;
  /** Hits per second for one minion (attack or cast rate after all speed mods). */
  speed: number;
  /** Average hit, before crit and hit chance (PoB AverageHit). */
  averageHit: number;
  /** Average damage per use including crit and hit chance (PoB AverageDamage). */
  averageDamage: number;
  hitChance: number;
  critChance: number;
  critMultiplier: number;
  /** Damage multiplier from crits: 1 + chance * (multi - 1). */
  critEffect: number;
  damage: DamageRange[];
  hitDps: number;
  dot: { bleed: number; ignite: number; poison: number; other: number; total: number };
  /** Hit + DoT for one minion. */
  dps: number;
  accuracy?: number;
  areaOfEffectMod?: number;
}

export interface MinionDefence {
  life: number;
  energyShield: number;
  armour: number;
  evasion: number;
  resists: { fire: number; cold: number; lightning: number; chaos: number };
  blockChance: number;
  movementSpeedMod: number;
}

export interface MinionSkillReport {
  minionSkill?: string;
  minionSkillIndex: number;
  offence: MinionOffence;
  /** Number of minions assumed alive for totals. */
  count: number;
  /** offence.dps * count. */
  totalDps: number;
}

export interface MinionReport {
  minionId: string;
  minionName: string;
  summonSkill: string;
  groupIndex: number;
  gems: string[];
  level?: number;
  count: number;
  countSource: "limit" | "skillCount" | "override" | "default";
  defence: MinionDefence;
  skills: MinionSkillReport[];
  /** Best single minion skill by total DPS (what PoB would show if you picked it). */
  best?: MinionSkillReport;
  warnings: string[];
}
