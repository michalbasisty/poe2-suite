import { describe, expect, it } from "vitest";
import type { BuildResult } from "@poe2/engine/build";
import { deltaRows, formatDelta } from "../src/tree/delta.ts";

/** Only the numbers the comparison reads; the rest of BuildResult is irrelevant to it. */
function result(patch: { dps?: number; life?: number; es?: number; armour?: number; evasion?: number; spirit?: number; fire?: number; cold?: number }): BuildResult {
  return {
    totalDps: patch.dps ?? 0,
    defence: {
      life: patch.life ?? 0,
      mana: 0,
      energyShield: patch.es ?? 0,
      spirit: patch.spirit ?? 0,
      armour: patch.armour ?? 0,
      evasion: patch.evasion ?? 0,
      block: 0,
      resists: { fire: patch.fire ?? 0, cold: patch.cold ?? 0, lightning: 0, chaos: 0 },
      maxResists: { fire: 0, cold: 0, lightning: 0, chaos: 0 },
      attributes: { str: 0, dex: 0, int: 0 },
      movementSpeed: 0,
    },
  } as BuildResult;
}

describe("passive node comparison", () => {
  it("reports only the numbers a node changes, DPS first with its percentage", () => {
    const rows = deltaRows(result({ dps: 1000, life: 1500 }), result({ dps: 1100, life: 1540 }));
    expect(rows.map((r) => r.label)).toEqual(["Total DPS", "Life"]);
    expect(rows[0]).toMatchObject({ before: 1000, after: 1100, percent: 10 });
    expect(rows[1]).toMatchObject({ before: 1500, after: 1540 });
  });

  it("leaves untouched numbers out, so a small node does not print a wall of zeros", () => {
    const rows = deltaRows(result({ dps: 500, life: 900, armour: 400 }), result({ dps: 500.4, life: 900.2, armour: 400 }));
    expect(rows).toEqual([]);
  });

  it("treats a removed node as a loss and resists in whole percent", () => {
    const rows = deltaRows(result({ life: 1200, fire: 20 }), result({ life: 1150, fire: 12 }));
    expect(rows.find((r) => r.label === "Life")).toMatchObject({ before: 1200, after: 1150 });
    expect(rows.find((r) => r.label === "Fire res")).toMatchObject({ before: 20, after: 12, suffix: "%" });
    expect(formatDelta(rows[0]!.after - rows[0]!.before)).toBe("-50");
  });

  it("prints signed numbers the tooltip can colour", () => {
    expect(formatDelta(1240)).toBe("+1,240");
    expect(formatDelta(-3)).toBe("-3");
    expect(formatDelta(12.54, 1)).toBe("+12.5");
  });
});
