import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  armyDps,
  buildMinionReports,
  compareVersions,
  decodeBuildCode,
  encodeBuildCode,
  loadPatchDir,
  patchHealth,
  PatchError,
  PobEngine,
  selectPatches,
  summarizeBuildXml,
  validatePatch,
  type RawMinionCalc,
} from "../src/index.ts";

const fx = (name: string) => join(import.meta.dirname, "fixtures", name);
const xml = readFileSync(fx("minion-build.xml"), "utf8");
const raw = JSON.parse(readFileSync(fx("minions-raw.json"), "utf8")) as RawMinionCalc[];

describe("build codes", () => {
  it("round-trips XML through a PoB-style code", () => {
    const code = encodeBuildCode(xml);
    expect(code).not.toMatch(/[+/]/);
    expect(decodeBuildCode(code)).toBe(xml);
    expect(decodeBuildCode(code.slice(0, 40) + "\n  " + code.slice(40))).toBe(xml);
  });

  it("rejects junk", () => {
    expect(() => decodeBuildCode("not-a-build")).toThrow();
    expect(() => decodeBuildCode(encodeBuildCode("<hello/>"))).toThrow(/not a Path of Building/);
  });
});

describe("summarizeBuildXml", () => {
  it("reads class, level, socket groups and saved stats", () => {
    const s = summarizeBuildXml(xml);
    expect(s).toMatchObject({ className: "Witch", ascendancy: "Infernalist", level: 85, mainSocketGroup: 1 });
    expect(s.savedStats.Life).toBe(3120);
    expect(s.savedMinionStats.TotalDPS).toBeCloseTo(18450.5);
    expect(s.socketGroups).toHaveLength(2);
    expect(s.socketGroups[0]).toMatchObject({ label: "Army", minion: true, includeInFullDPS: true });
    expect(s.socketGroups[0]!.gems[0]).toMatchObject({ nameSpec: "Raise Zombie", skillMinion: "RaisedZombie", level: 20 });
    expect(s.socketGroups[1]).toMatchObject({ enabled: false, minion: false });
  });

  it("throws on non-PoB XML", () => {
    expect(() => summarizeBuildXml("<foo/>")).toThrow();
  });
});

describe("minion reports", () => {
  const reports = buildMinionReports(raw);
  const zombie = reports.find((r) => r.minionId === "RaisedZombie")!;

  it("groups every minion skill under its minion", () => {
    expect(reports).toHaveLength(2);
    expect(zombie.skills.map((s) => s.minionSkill)).toEqual(["Minion Melee Step", "Zombie Slam"]);
    expect(zombie.count).toBe(6);
    expect(zombie.countSource).toBe("limit");
  });

  it("breaks hits down by damage type with crit and speed", () => {
    const melee = zombie.skills[0]!.offence;
    expect(melee.damage.map((d) => d.type)).toEqual(["Physical", "Fire"]);
    expect(melee.damage[0]).toMatchObject({ min: 600, max: 1000, average: 800, percent: 80 });
    expect(melee.critChance).toBe(10);
    expect(melee.critEffect).toBeCloseTo(1.1);
    expect(melee.speed).toBe(1.6);
    expect(melee.dot.bleed).toBe(120);
    expect(melee.dps).toBe(1616); // CombinedDPS wins when present
    expect(zombie.skills[0]!.totalDps).toBe(1616 * 6);
  });

  it("falls back to main-hand numbers and hit + DoT", () => {
    const slam = zombie.skills[1]!.offence;
    expect(slam.averageHit).toBe(4000);
    expect(slam.damage[0]).toMatchObject({ type: "Physical", average: 4000 });
    expect(slam.dps).toBe(2000);
  });

  it("picks the best skill and totals the army", () => {
    expect(zombie.best?.minionSkill).toBe("Zombie Slam");
    expect(armyDps(reports)).toBe(12000);
  });

  it("reads defences", () => {
    expect(zombie.defence).toMatchObject({ life: 6200, armour: 1800, resists: { fire: 40, chaos: 20 }, movementSpeedMod: 1.1 });
  });

  it("warns about missing data and low hit chance", () => {
    const reaver = reports.find((r) => r.minionId === "SummonedReaver")!;
    expect(reaver.warnings.join(" ")).toMatch(/no life/);
    expect(reaver.warnings.join(" ")).toMatch(/count unknown/);
    expect(zombie.warnings.join(" ")).toMatch(/85%/);
  });

  it("honours a count override", () => {
    const [z] = buildMinionReports(raw.slice(0, 1), { countOverride: { RaisedZombie: 2 } });
    expect(z).toMatchObject({ count: 2, countSource: "override" });
    expect(z!.skills[0]!.totalDps).toBe(3232);
  });
});

describe("patch layer", () => {
  it("compares versions numerically", () => {
    expect(compareVersions("0.4.10", "0.4.2")).toBeGreaterThan(0);
    expect(compareVersions("0.4", "0.4.0")).toBe(0);
  });

  it("loads, filters and orders patches", () => {
    const all = loadPatchDir(fx("patches"));
    expect(all).toHaveLength(3);
    expect(selectPatches(all).map((p) => p.id)).toEqual(["0.4.0-zombie-damage", "9.9.0-future"]);
    expect(selectPatches(all, { gameVersion: "0.4.1" }).map((p) => p.id)).toEqual(["0.4.0-zombie-damage"]);
  });

  it("rejects bad patches", () => {
    expect(() => validatePatch({ id: "x", gameVersion: "0.4", title: "t", changes: [{ op: "set", root: "items", id: "a", path: ["b"], value: 1 }] })).toThrow(PatchError);
    expect(() => validatePatch({ id: "x", gameVersion: "soon", title: "t", changes: [] })).toThrow(/gameVersion/);
    expect(() => validatePatch({ id: "x", gameVersion: "0.4", title: "t", changes: [{ op: "mod", line: " " }] })).toThrow(/line/);
    const dup = { id: "x", gameVersion: "0.4", title: "t", changes: [] };
    expect(() => selectPatches([dup, dup])).toThrow(/duplicate/);
  });

  it("sorts bridge reports into what needs attention", () => {
    const h = patchHealth([
      { patch: "a", op: "set", status: "applied" },
      { patch: "a", op: "set", status: "upstream", before: 0.9 },
      { patch: "b", op: "set", status: "conflict", message: "expected 0.75, PoB has 0.8" },
      { patch: "b", op: "mod", status: "error", message: "PoB cannot parse" },
    ]);
    expect(h.applied).toBe(1);
    expect(h.upstream).toHaveLength(1);
    expect(h.conflicts).toHaveLength(1);
    expect(h.broken).toHaveLength(1);
  });
});

describe("PobEngine protocol", () => {
  function fakePob(): string {
    const dir = mkdtempSync(join(tmpdir(), "pob-"));
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src", "HeadlessWrapper.lua"), "");
    return dir;
  }

  it("talks line JSON and ignores PoB's own output", async () => {
    const logs: string[] = [];
    const engine = new PobEngine({ pobPath: fakePob(), luajit: process.execPath, bridgeScript: fx("fake-bridge.mjs"), onLog: (l) => logs.push(l) });
    try {
      expect(await engine.ping()).toEqual({ ok: true });
      expect(await engine.call("echo", { a: 1 })).toEqual({ a: 1 });
      expect(await engine.minions()).toEqual([]);
      await expect(engine.call("nope")).rejects.toThrow(/unknown method/);
      expect(logs).toContain("PoB says hello on stdout");
    } finally {
      engine.stop();
    }
  });

  it("times out a stuck request", async () => {
    const engine = new PobEngine({ pobPath: fakePob(), luajit: process.execPath, bridgeScript: fx("fake-bridge.mjs"), timeoutMs: 300 });
    try {
      await expect(engine.call("hang")).rejects.toThrow(/timed out/);
    } finally {
      engine.stop();
    }
  });

  it("fails clearly without a PoB checkout", async () => {
    const engine = new PobEngine({ pobPath: tmpdir() });
    await expect(engine.ping()).rejects.toThrow(/No PoB checkout/);
  });
});
