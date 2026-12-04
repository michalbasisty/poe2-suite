import type { BuildResult, SkillResult } from "../build.ts";

/**
 * A rotation as a time budget: each skill is used a number of times per cycle, each use takes
 * 1 / speed seconds (the engine's own rate), and the cycle repeats. This turns the sidebar's
 * "every skill at 100% uptime" numbers into "what one sequence of buttons actually averages".
 *
 * Assumptions, deliberately few and stated in the UI:
 *   - no cooldowns and no resource (mana/spirit) limits,
 *   - a DoT runs for its own duration after each cast (game constants via the calc), or to the end of
 *     the cycle when the build's result carries no duration,
 *   - the enemy stands still inside the damage.
 */
export interface RotationSlot {
  /** Index into Build.skills. */
  group: number;
  name: string;
  uses: number;
  /** Seconds one use takes: 0 when the engine has no rate for the skill (instant). */
  useTime: number;
  /** Start time of each use inside the cycle, in seconds. */
  starts: number[];
  hitDamage: number;
  dotDamage: number;
  /** Where the DoT is running, in seconds: [from, to] per application, merged. */
  dotWindows: [number, number][];
  totalDamage: number;
  /** Share of the cycle's damage, 0..1. */
  share: number;
}

export interface Rotation {
  slots: RotationSlot[];
  /** Seconds for one full cycle. */
  cycleTime: number;
  cycleDamage: number;
  /** Cycle damage per second; what the rotation averages. */
  dps: number;
  /** What the sidebar sums for the scheduled skills (each at 100% uptime), for comparison. */
  unbudgetedDps: number;
  /**
   * Minion skills: summoning them costs a moment, but their damage is their minions attacking, which
   * does not fit a cycle. Reported apart so it is not multiplied by the number of summons.
   */
  passive: { group: number; name: string; dps: number }[];
  passiveDps: number;
  /** True when no scheduled skill costs time, so nothing can be scheduled. */
  instant: boolean;
}

/** Per-use damage of a skill: its DPS times the time one use takes (the DPS already includes hit chance). */
function perUse(skill: SkillResult, useTime: number): number {
  return skill.hitDps * useTime;
}

export function rotationOf(result: Pick<BuildResult, "skills">, uses: (group: number) => number): Rotation {
  const timed = result.skills.filter((s) => !s.minions?.length);
  const passive = result.skills
    .filter((s) => s.minions?.length)
    .map((s) => ({ group: s.group, name: s.name, dps: s.totalDps }));
  const slots: RotationSlot[] = [];
  let cursor = 0;
  for (const skill of timed) {
    const count = Math.max(0, Math.floor(uses(skill.group)));
    const useTime = skill.speed > 0 ? 1 / skill.speed : 0;
    const starts: number[] = [];
    for (let i = 0; i < count; i++) {
      starts.push(cursor);
      cursor += useTime;
    }
    slots.push({ group: skill.group, name: skill.name, uses: count, useTime, starts, hitDamage: 0, dotDamage: 0, dotWindows: [], totalDamage: 0, share: 0 });
  }
  const cycleTime = cursor;
  const byGroup = new Map(timed.map((s) => [s.group, s]));
  for (const slot of slots) {
    const skill = byGroup.get(slot.group)!;
    slot.hitDamage = slot.uses * perUse(skill, slot.useTime);
    // A DoT is refreshed by every use and runs for its own duration (the game's constant, modified by
    // the build); without that number it is assumed to last from the first cast to the end.
    slot.dotWindows = dotWindows(slot.starts, skill.dotDuration ?? Infinity, cycleTime);
    slot.dotDamage = skill.dotDps * dotUptime(slot.starts, skill.dotDuration ?? Infinity, cycleTime);
    slot.totalDamage = slot.hitDamage + slot.dotDamage;
  }
  const cycleDamage = slots.reduce((sum, s) => sum + s.totalDamage, 0);
  for (const slot of slots) slot.share = cycleDamage > 0 ? slot.totalDamage / cycleDamage : 0;
  const unbudgetedDps = slots.reduce((sum, s) => sum + (s.uses ? (byGroup.get(s.group)?.totalDps ?? 0) : 0), 0);
  const instant = slots.some((s) => s.uses > 0) && cycleTime === 0;
  return {
    slots,
    cycleTime,
    cycleDamage,
    dps: rate(cycleDamage, cycleTime),
    unbudgetedDps,
    passive,
    passiveDps: passive.reduce((sum, p) => sum + p.dps, 0),
    instant,
  };
}

function rate(damage: number, time: number): number {
  // Without a time cost there is no meaningful rate: report the damage as the cycle's whole output.
  return time > 0 ? damage / time : damage;
}

/** Where the DoT runs inside this cycle: each application lasts `duration`, applications merge. */
function dotWindows(starts: number[], duration: number, limit: number): [number, number][] {
  if (!starts.length) return [];
  const spans: [number, number][] = starts
    .map((s) => [s, Math.min(limit, s + duration)] as [number, number])
    .filter(([from, to]) => to > from);
  const merged: [number, number][] = [];
  for (const [from, to] of spans) {
    const last = merged[merged.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  return merged;
}

/**
 * Seconds of burn inside one cycle of a *repeating* rotation. An application near the end runs past
 * the cycle's end into the next one, and the previous cycle's tail burns into this one, so the tail is
 * counted at the start instead of being thrown away (which made the DPS depend on where the cycle
 * happened to begin).
 */
function dotUptime(starts: number[], duration: number, cycleTime: number): number {
  if (!starts.length || cycleTime <= 0) return 0;
  if (!Number.isFinite(duration) || duration >= cycleTime) return cycleTime;
  const spans: [number, number][] = [];
  for (const s of starts) {
    const end = s + duration;
    spans.push([s, Math.min(end, cycleTime)]);
    if (end > cycleTime) spans.push([0, end - cycleTime]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  let [from, to] = spans[0]!;
  let uptime = 0;
  for (const [a, b] of spans.slice(1)) {
    if (a <= to) to = Math.max(to, b);
    else {
      uptime += to - from;
      [from, to] = [a, b];
    }
  }
  return uptime + (to - from);
}
