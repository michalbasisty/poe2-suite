import {
  DAMAGE_TYPES,
  type DamageRange,
  type MinionDefence,
  type MinionOffence,
  type MinionReport,
  type MinionSkillReport,
  type RawMinionCalc,
} from "./types.ts";

type Out = Record<string, number | string | boolean>;

function num(out: Out | undefined, key: string, fallback = 0): number {
  const v = out?.[key];
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

/**
 * PoB stores dual-wield / per-hand numbers under MainHand/OffHand and fills the top level
 * only for some fields. Prefer the top level, then the main hand.
 */
function pick(calc: RawMinionCalc, key: string, fallback = 0): number {
  if (typeof calc.output[key] === "number") return num(calc.output, key, fallback);
  return num(calc.mainHand, key, fallback);
}

export function minionOffence(calc: RawMinionCalc): MinionOffence {
  const averageHit = pick(calc, "AverageHit");
  const damage: DamageRange[] = [];
  for (const type of DAMAGE_TYPES) {
    const min = pick(calc, `${type}Min`);
    const max = pick(calc, `${type}Max`);
    if (min <= 0 && max <= 0) continue;
    const average = pick(calc, `${type}HitAverage`, (min + max) / 2);
    damage.push({ type, min, max, average, percent: averageHit > 0 ? (average / averageHit) * 100 : 0 });
  }

  // PoB gives CritChance in percent and CritMultiplier as a factor (1.5 = +50%).
  const critChance = pick(calc, "CritChance");
  const critMultiplier = pick(calc, "CritMultiplier", 1);
  const critEffect = pick(calc, "CritEffect", 1 + (critChance / 100) * (critMultiplier - 1));

  const hitDps = pick(calc, "TotalDPS");
  const bleed = num(calc.output, "BleedDPS");
  const ignite = num(calc.output, "IgniteDPS");
  const poison = num(calc.output, "PoisonDPS");
  const other = num(calc.output, "TotalDot") + num(calc.output, "DecayDPS") + num(calc.output, "ImpaleDPS");
  const dotTotal = bleed + ignite + poison + other;

  // CombinedDPS already includes DoTs where PoB could combine them; use it when present.
  const combined = num(calc.output, "CombinedDPS");
  const dps = combined > 0 ? combined : hitDps + dotTotal;

  return {
    skill: calc.minionSkill,
    speed: pick(calc, "Speed"),
    averageHit,
    averageDamage: pick(calc, "AverageDamage"),
    hitChance: pick(calc, "HitChance", 100),
    critChance,
    critMultiplier,
    critEffect,
    damage,
    hitDps,
    dot: { bleed, ignite, poison, other, total: dotTotal },
    dps,
    accuracy: typeof calc.output.Accuracy === "number" ? calc.output.Accuracy : undefined,
    areaOfEffectMod: typeof calc.output.AreaOfEffectMod === "number" ? calc.output.AreaOfEffectMod : undefined,
  };
}

export function minionDefence(calc: RawMinionCalc): MinionDefence {
  const o = calc.output;
  return {
    life: num(o, "Life"),
    energyShield: num(o, "EnergyShield"),
    armour: num(o, "Armour"),
    evasion: num(o, "Evasion"),
    resists: {
      fire: num(o, "FireResist"),
      cold: num(o, "ColdResist"),
      lightning: num(o, "LightningResist"),
      chaos: num(o, "ChaosResist"),
    },
    blockChance: num(o, "BlockChance"),
    movementSpeedMod: num(o, "MovementSpeedMod", 1),
  };
}

export interface ReportOptions {
  /** Force how many of each minion are alive, keyed by minionId. */
  countOverride?: Record<string, number>;
}

function minionCount(calc: RawMinionCalc, opts: ReportOptions): Pick<MinionReport, "count" | "countSource"> {
  const override = opts.countOverride?.[calc.minionId];
  if (override !== undefined) return { count: override, countSource: "override" };
  if (calc.activeLimit && calc.activeLimit > 0) return { count: calc.activeLimit, countSource: "limit" };
  if (calc.skillCount && calc.skillCount > 1) return { count: calc.skillCount, countSource: "skillCount" };
  return { count: 1, countSource: "default" };
}

/**
 * Group the engine's per-pass results into one report per minion type, with every skill the
 * minion has and totals for the whole pack.
 */
export function buildMinionReports(calcs: RawMinionCalc[], opts: ReportOptions = {}): MinionReport[] {
  const byKey = new Map<string, MinionReport>();
  for (const calc of calcs) {
    const key = `${calc.groupIndex}:${calc.summonSkill}:${calc.minionId}`;
    let report = byKey.get(key);
    if (!report) {
      report = {
        minionId: calc.minionId,
        minionName: calc.minionName,
        summonSkill: calc.summonSkill,
        groupIndex: calc.groupIndex,
        gems: calc.gems,
        level: calc.level,
        ...minionCount(calc, opts),
        defence: minionDefence(calc),
        skills: [],
        warnings: [],
      };
      byKey.set(key, report);
    }
    const offence = minionOffence(calc);
    const skill: MinionSkillReport = {
      minionSkill: calc.minionSkill,
      minionSkillIndex: calc.minionSkillIndex,
      offence,
      count: report.count,
      totalDps: offence.dps * report.count,
    };
    report.skills.push(skill);
  }

  for (const report of byKey.values()) {
    report.skills.sort((a, b) => a.minionSkillIndex - b.minionSkillIndex);
    report.best = report.skills.reduce<MinionSkillReport | undefined>(
      (best, s) => (!best || s.totalDps > best.totalDps ? s : best),
      undefined,
    );
    if (report.defence.life <= 0) report.warnings.push("Engine returned no life for this minion.");
    if (report.skills.every((s) => s.offence.dps <= 0)) report.warnings.push("No damage calculated (support or utility minion?).");
    if (report.countSource === "default") report.warnings.push("Minion count unknown, assuming 1.");
    for (const s of report.skills) {
      if (s.offence.hitChance < 90 && s.offence.hitDps > 0) {
        report.warnings.push(`${s.minionSkill ?? "Skill"} hits only ${s.offence.hitChance.toFixed(0)}% of the time.`);
      }
    }
  }
  return [...byKey.values()];
}

/** Total DPS of the whole army: each minion type's best skill times its count. */
export function armyDps(reports: MinionReport[]): number {
  return reports.reduce((sum, r) => sum + (r.best?.totalDps ?? 0), 0);
}
