import { describe, expect, it } from "vitest";
import type { SkillResult } from "../src/build.ts";
import { rotationOf } from "../src/calc/rotation.ts";

const skill = (group: number, name: string, hitDps: number, speed: number, dotDps = 0, dotDuration?: number): SkillResult => ({
  group,
  name,
  hitDps,
  dotDps,
  ...(dotDuration !== undefined ? { dotDuration } : {}),
  totalDps: hitDps + dotDps,
  averageHit: speed > 0 ? hitDps / speed : hitDps,
  critChance: 0,
  critMultiplier: 1,
  speed,
  hitChance: 100,
});

describe("rotation as a time budget", () => {
  it("charges every use its own time and reports the cycle's average", () => {
    const r = rotationOf({ skills: [skill(0, "Strike", 100, 2), skill(1, "Curse", 50, 1)] }, (g) => (g === 0 ? 2 : 1));
    expect(r.cycleTime).toBe(2);
    expect(r.slots.map((s) => s.starts)).toEqual([[0, 0.5], [1]]);
    expect(r.slots.map((s) => s.hitDamage)).toEqual([100, 50]);
    expect(r.cycleDamage).toBe(150);
    expect(r.dps).toBe(75);
    expect(r.slots.map((s) => s.share)).toEqual([100 / 150, 50 / 150]);
    // The sidebar's number counts both at full uptime, which no sequence can do.
    expect(r.unbudgetedDps).toBe(150);
  });

  it("runs a DoT from its first cast to the end of the cycle", () => {
    const r = rotationOf({ skills: [skill(0, "Ignite", 100, 2, 40)] }, () => 1);
    expect(r.cycleTime).toBe(0.5);
    // 0.5 s of hit plus 0.5 s of DoT.
    expect(r.slots[0]!.hitDamage).toBeCloseTo(50);
    expect(r.slots[0]!.dotDamage).toBeCloseTo(20);
    const later = rotationOf({ skills: [skill(0, "Open", 10, 1), skill(1, "Ignite", 100, 2, 40)] }, () => 1);
    // An unbounded burn applied at 1 s of a 1.5 s cycle runs through the cycle end into the next one,
    // so in a repeating rotation it covers the whole cycle; clipping it at 1.5 s would undercount it.
    expect(later.slots[1]!.dotDamage).toBeCloseTo(60);
  });

  it("counts the tail of a DoT that runs past the cycle end", () => {
    // Cast at 0, two ignites at 1 s and 2 s, cycle 3 s, a burn that lasts 2 s:
    // the one at 2 s burns to 3 s and carries 1 s into the next cycle, so the cycle is fully covered.
    const r = rotationOf({ skills: [skill(0, "Open", 10, 1), skill(1, "Ignite", 100, 1, 40, 2)] }, (g) => (g === 0 ? 1 : 2));
    expect(r.cycleTime).toBe(3);
    expect(r.slots[1]!.starts).toEqual([1, 2]);
    expect(r.slots[1]!.dotDamage).toBeCloseTo(120);
  });

  it("counts a short DoT once, at the time it burns", () => {
    // 0.2 s burn from casts 0.5 s apart: 0.4 s of burn, not the full cycle.
    const r = rotationOf({ skills: [skill(0, "Ignite", 100, 2, 40, 0.2)] }, () => 2);
    expect(r.slots[0]!.dotDamage).toBeCloseTo(16);
  });

  it("stops a DoT after its own duration instead of running it to the cycle's end", () => {
    // Two casts half a second apart, an ignite that lasts 0.2 s: 0.4 s of burning, not a full second.
    const r = rotationOf({ skills: [skill(0, "Ignite", 100, 2, 40, 0.2)] }, () => 2);
    expect(r.cycleTime).toBe(1);
    expect(r.slots[0]!.dotWindows).toEqual([[0, 0.2], [0.5, 0.7]]);
    expect(r.slots[0]!.dotDamage).toBeCloseTo(16);
    // With a duration longer than the gap the windows merge into one continuous burn.
    const continuous = rotationOf({ skills: [skill(0, "Ignite", 100, 2, 40, 0.5)] }, () => 2);
    expect(continuous.slots[0]!.dotWindows).toEqual([[0, 1]]);
    expect(continuous.slots[0]!.dotDamage).toBeCloseTo(40);
  });

  it("leaves a skill set to no uses out of the time and the damage", () => {
    const r = rotationOf({ skills: [skill(0, "Strike", 100, 1), skill(1, "Curse", 50, 1)] }, (g) => (g === 0 ? 1 : 0));
    expect(r.slots.map((s) => [s.name, s.uses])).toEqual([["Strike", 1], ["Curse", 0]]);
    expect(r.slots[1]!.totalDamage).toBe(0);
    expect(r.cycleTime).toBe(1);
    expect(r.dps).toBe(100);
    expect(r.unbudgetedDps).toBe(100);
  });

  it("reports minions apart from the cycle instead of billing them per summon", () => {
    const minion = { ...skill(1, "Raise Zombie", 200, 1), minions: [{ id: "z", name: "Zombie", count: 4, level: 20, life: 1, resists: { fire: 0, cold: 0, lightning: 0, chaos: 0 }, skills: [] }] };
    const r = rotationOf({ skills: [skill(0, "Strike", 100, 1), minion] }, () => 1);
    expect(r.slots.map((s) => s.name)).toEqual(["Strike"]);
    expect(r.passive.map((p) => p.name)).toEqual(["Raise Zombie"]);
    expect(r.passiveDps).toBe(200);
    expect(r.cycleTime).toBe(1);
  });

  it("reports an instant-only rotation instead of dividing by zero", () => {
    // A skill with no rate in the data has no DPS either; the panel warns instead of inventing time.
    const r = rotationOf({ skills: [skill(0, "Shout", 0, 0)] }, () => 1);
    expect(r.instant).toBe(true);
    expect(r.cycleTime).toBe(0);
    expect(r.dps).toBe(0);
  });
});
