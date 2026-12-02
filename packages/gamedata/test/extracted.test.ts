import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkAgainstSeed,
  diffGameData,
  diffToMarkdown,
  GameData,
  minionsFromTables,
  nextPatchCandidates,
  type DatTables,
} from "../src/index.ts";

// Rows in the shape pathofexile-dat's exporter writes (foreign keys are row indexes).
const tables: DatTables = {
  MonsterResistances: [{ _index: 0, Id: "None", Fire1: 0, Cold1: 0, Lightning1: 0, Chaos1: 0 }, { _index: 1, Id: "Fire", Fire1: 40, Cold1: 0, Lightning1: 0, Chaos1: 20 }],
  MonsterTypes: [{ _index: 0, Id: "Zombie", IsSummoned: true, DamageSpread: 30, MonsterResistances: 0 }, { _index: 1, Id: "Boss", IsSummoned: false, DamageSpread: 20, MonsterResistances: 1 }],
  GrantedEffects: [{ _index: 0, Id: "MinionMeleeStep" }, { _index: 1, Id: "BossSlam" }],
  MonsterVarieties: [
    { _index: 0, Id: "Metadata/Monsters/Zombies/RaisedZombie", Name: "Raised Zombie", MonsterType: 0, DamageMultiplier: 75, LifeMultiplier: 70, AttackSpeed: 1250, AttackCrit: 5, GrantedEffects: [0] },
    { _index: 1, Id: "Metadata/Monsters/Boss", Name: "Some Boss", MonsterType: 1, DamageMultiplier: 300, LifeMultiplier: 2000, AttackSpeed: 900, AttackCrit: 5, GrantedEffects: [1] },
  ],
  DisplayMinionMonsterType: [{ _index: 0, Id: 1, MonsterVarietiesKey: 0 }],
  GrantedEffectsPerLevel: [
    { _index: 0, GrantedEffect: 0, Level: 1, ActorLevel: 1 },
    { _index: 1, GrantedEffect: 0, Level: 3, ActorLevel: 9 },
    { _index: 2, GrantedEffect: 1, Level: 1, ActorLevel: 0, Cooldown: 3000 },
    { _index: 3, GrantedEffect: 1, Level: 2, ActorLevel: 0, Cooldown: 3000 },
  ],
};

const seed = [
  { id: "RaisedZombie", name: "Raised Zombie", lifeMultiplier: 0.7, damageMultiplier: 0.75, damageSpread: 0.3, attackTime: 1.25, critChance: 5, resists: { fire: 0, cold: 0, lightning: 0, chaos: 0 }, skills: [], source: "seed" },
];

describe("extraction from game tables", () => {
  it("builds minion types with game units converted", () => {
    const { varieties, displayTypes } = minionsFromTables(tables);
    expect(displayTypes).toEqual({ 1: "Metadata/Monsters/Zombies/RaisedZombie" });
    expect(varieties[0]).toMatchObject({
      name: "Raised Zombie",
      lifeMultiplier: 0.7,
      damageMultiplier: 0.75,
      damageSpread: 0.3,
      attackTime: 1.25,
      critChance: 5,
      skills: ["MinionMeleeStep"],
      source: "extracted",
    });
    expect(varieties[1]!.resists).toEqual({ fire: 40, cold: 0, lightning: 0, chaos: 20 });
    expect(minionsFromTables(tables, { onlyMinions: true }).varieties).toHaveLength(1);
    // Gem level -> minion level; gaps stay 0, skills without an actor level are left out.
    expect(minionsFromTables(tables).actorLevels).toEqual({ MinionMeleeStep: [1, 0, 9] });
    expect(minionsFromTables(tables, { actorLevelSkills: () => false }).actorLevels).toEqual({});
    // Cooldowns in seconds; one number when every level is the same.
    expect(minionsFromTables(tables).cooldowns).toEqual({ BossSlam: 3 });
  });

  it("checks extracted values against hand-checked ones", () => {
    const { varieties } = minionsFromTables(tables);
    expect(checkAgainstSeed(varieties, seed)).toEqual([]);
    expect(checkAgainstSeed(varieties, [{ ...seed[0]!, attackTime: 1.5 }])).toEqual(["Raised Zombie: attackTime extracted 1.25, expected 1.5"]);
    expect(checkAgainstSeed([], seed)).toEqual(["Raised Zombie: not found in extraction"]);
  });

  it("links a summoning skill to its minion through the game's display type", () => {
    const { varieties, displayTypes } = minionsFromTables(tables);
    const gd = GameData.fromDir(join(import.meta.dirname, "fixtures", "repoe-mini"), { monsterVarieties: varieties, displayMinionTypes: displayTypes });
    expect(gd.minionsForSkill("RaiseZombiePlayer").map((v) => v.name)).toEqual(["Raised Zombie"]);
    expect(gd.minionsForSkill("FireballPlayer")).toEqual([]);
  });

  it("proposes next patch versions to probe, including a 1.0 restart", () => {
    const c = nextPatchCandidates("0.5.5.10");
    expect(c[0]).toBe("0.5.5.11");
    expect(c).toContain("0.5.6.0");
    expect(c).toContain("0.6.0.0");
    expect(c).toContain("1.0.0.0");
  });
});

describe("patch diff", () => {
  const dir = join(import.meta.dirname, "fixtures", "repoe-mini");
  it("reports added, removed and changed data", () => {
    const a = GameData.fromDir(dir, { monsterVarieties: [seed[0]!] });
    const b = GameData.fromDir(dir, { monsterVarieties: [{ ...seed[0]!, damageMultiplier: 0.9 }] });
    // Simulate a patch: buff a notable, remove a mod, add a stat.
    const swarm = [...b.tree.nodes.values()].find((n) => n.name === "Deadly Swarm")!;
    swarm.stats = { ...swarm.stats, "minion_damage_+%": 20, "minion_brand_new_stat_+%": 5 };
    b.mods.delete("Strength1");

    const d = diffGameData(a, b);
    expect(d.changes).toContainEqual(expect.objectContaining({ kind: "minion", change: "changed", fields: { damageMultiplier: [0.75, 0.9] } }));
    const tree = d.changes.find((c) => c.kind === "tree")!;
    expect(tree.fields!["stat:minion_damage_+%"]).toEqual([15, 20]);
    expect(d.changes).toContainEqual(expect.objectContaining({ kind: "mod", id: "Strength1", change: "removed" }));
    expect(d.newStatIds).toEqual(["minion_brand_new_stat_+%"]);
    const md = diffToMarkdown(d);
    expect(md).toContain("minion: 0 added, 1 changed, 0 removed");
    expect(md).toContain("`minion_brand_new_stat_+%`");
  });

  it("finds nothing between identical versions", () => {
    expect(diffGameData(GameData.fromDir(dir), GameData.fromDir(dir)).changes).toEqual([]);
  });
});
