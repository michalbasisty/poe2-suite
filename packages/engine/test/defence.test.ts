import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GameData, type MonsterVariety } from "@poe2/gamedata";
import {
  activeTreeNodes,
  ailmentRulesFrom,
  armourReduction,
  ATTRIBUTE_CHOICE,
  calcBuild,
  CHARACTER,
  classStartNode,
  context,
  emptyBuild,
  interpretStat,
  minionDefence,
  ModStore,
  type Build,
  type Modifier,
} from "../src/index.ts";

const fixture = join(import.meta.dirname, "../../gamedata/test/fixtures/repoe-mini");
const varieties = JSON.parse(readFileSync(join(import.meta.dirname, "../../gamedata/seed/monster-varieties.json"), "utf8")) as MonsterVariety[];
const gd = GameData.fromDir(fixture, { monsterVarieties: varieties, displayMinionTypes: { 1: "RaisedZombie", 2: "RaisedSkeletonWarriors" } });
const tr = { translations: gd.translations };
const mod = (p: Partial<Modifier> & Pick<Modifier, "name" | "type" | "value">): Modifier => ({ keywords: [], target: "self", stat: "test", source: "test", ...p });
const MANTLE = "Metadata/Items/Armours/BodyArmours/BodyDemigods1";
const K = CHARACTER;

function witch(level = 1): Build {
  const b = emptyBuild(gd.version, "Witch");
  b.level = level;
  return b;
}

describe("per-N modifiers", () => {
  it("scales by whole multiples of the value", () => {
    const s = new ModStore().add(mod({ name: "BlockChance", type: "BASE", value: 1, per: { stat: "Str", div: 50 } }));
    expect(s.sum("BASE", ["BlockChance"], context([], [], new Map([["Str", 149]])))).toBe(2);
    expect(s.sum("BASE", ["BlockChance"], context([]))).toBe(0);
    expect(s.resolved(new Map([["Str", 100]])).sum("BASE", ["BlockChance"], context([]))).toBe(2);
  });

  it("reads per-attribute and odd-shaped defence stat ids", () => {
    expect(interpretStat("block_chance_%_per_50_strength", 1, tr).mods[0]).toMatchObject({ name: "BlockChance", type: "BASE", per: { stat: "Str", div: 50 } });
    expect(interpretStat("X_life_per_4_dexterity", 1, tr).mods[0]).toMatchObject({ name: "Life", per: { stat: "Dex", div: 4 } });
    expect(interpretStat("base_deflection_rating_%_of_evasion_rating", 20, tr).mods[0]).toMatchObject({ name: "DeflectionFromEvasion", value: 20 });
    expect(interpretStat("strength_+%", 5, tr).mods[0]).toMatchObject({ name: "Str", type: "INC" });
    expect(interpretStat("local_block_chance_+%", 30, tr).mods[0]).toMatchObject({ name: "LocalBlockChance", type: "INC" });
    expect(interpretStat("minion_maximum_life_+%", 30, tr).mods[0]).toMatchObject({ name: "Life", type: "INC", target: "minion" });
  });
});

describe("character", () => {
  it("finds tree starts, sharing PoE 1 starts by attributes", () => {
    expect(classStartNode(gd, "Witch")).toBe(54447);
    expect(classStartNode(gd, "Sorceress")).toBe(54447);
  });

  it("counts a skill that deals its damage over time", () => {
    // The fixture spell states 6000 chaos damage per minute, i.e. 100 per second, and says spell
    // damage applies to it.
    const b = emptyBuild(gd.version, "Witch");
    b.tree = { ...b.tree, nodes: [54447] };
    b.skills = [{ active: { skillId: "TestDotSpell", level: 1 }, supports: [] }];
    b.mainSkill = 0;
    const r = calcBuild(gd, b, { quiet: true });
    expect(r.main?.dotDps).toBeCloseTo(100, 0);
    expect(r.totalDps).toBeCloseTo(100, 0);
  });

  it("applies a rune's effect by item class, and its Bonded line only with the Shaman notable", () => {
    const rune = "Metadata/Items/SoulCores/RuneFireTest";
    const armour = (nodes: number[], socketed: string[]) => {
      const b = emptyBuild(gd.version, "Witch");
      b.tree = { ...b.tree, nodes };
      b.items = { "Body Armour": { baseId: "Metadata/Items/Armours/BodyArmours/BodyDemigods1", rarity: "Rare", name: "Test", mods: [], socketed } };
      return calcBuild(gd, b, { quiet: true });
    };
    const none = armour([54447, 44871], []);
    const socketed = armour([54447, 44871], [rune]);
    expect(socketed.defence.resists.fire).toBe(none.defence.resists.fire + 10);
    // "Wisdom of the Maji" adds the Bonded line: +20 life, +20 mana, same resistance.
    const bonded = armour([54447, 44871, 42253], [rune]);
    expect(bonded.defence.resists.fire).toBe(socketed.defence.resists.fire);
    expect(bonded.defence.life).toBe(socketed.defence.life + 20);
    expect(bonded.defence.mana).toBe(socketed.defence.mana + 20);
  });

  it("applies Iron Reflexes: all evasion rating becomes armour", () => {
    const armour = "Metadata/Items/Armours/BodyArmours/BodyDemigods1";
    const build = (nodes: number[]) => {
      const b = emptyBuild(gd.version, "Witch");
      b.tree = { ...b.tree, nodes };
      b.items = { "Body Armour": { baseId: armour, rarity: "Rare", name: "Test", mods: [], extraStats: { base_evasion_rating: 500 } } };
      return calcBuild(gd, b, { quiet: true });
    };
    const plain = build([54447, 44871]);
    expect(plain.defence.evasion).toBeGreaterThan(0);
    const ir = build([54447, 44871, 28492]);
    expect(ir.defence.evasion).toBe(0);
    expect(ir.defence.armour).toBe(plain.defence.armour + plain.defence.evasion);
    expect(ir.defence.breakdown?.armour?.parts?.some((p) => /Iron Reflexes/.test(p.source))).toBe(true);
  });

  it("applies Chaos Inoculation: maximum Life is 1 and chaos cannot touch it", () => {
    const b = emptyBuild(gd.version, "Witch");
    b.tree = { ...b.tree, nodes: [54447, 56349] };
    const r = calcBuild(gd, b, { quiet: true });
    expect(r.defence.life).toBe(1);
    expect(r.defence.resists.chaos).toBe(100);
    expect(r.defence.breakdown?.life?.parts?.[0]?.source).toContain("Chaos Inoculation");
    // Without it the same build is an ordinary life build with no chaos resistance.
    const plain = calcBuild(gd, { ...b, tree: { ...b.tree, nodes: [54447] } }, { quiet: true });
    expect(plain.defence.life).toBeGreaterThan(1);
    expect(plain.defence.resists.chaos).toBeLessThan(100);
  });

  it("applies the class's own version of a shared node in the full calculation", () => {
    // Node 4739 is the Intelligence start for both classes: Spell Damage for Sorceress,
    // Spell and Minion Damage for Witch. The minion is where that difference is a number.
    const minionDps = (className: string) => {
      const b = emptyBuild(gd.version, className);
      b.tree = { ...b.tree, nodes: [4739] };
      b.skills = [{ active: { skillId: "RaiseZombiePlayer", level: 1 }, supports: [] }];
      return calcBuild(gd, b, { quiet: true }).main?.minions?.[0]?.skills?.[0]?.totalDps ?? 0;
    };
    const witch = minionDps("Witch");
    const sorceress = minionDps("Sorceress");
    expect(witch).toBeGreaterThan(sorceress);
    expect(witch / sorceress).toBeCloseTo(1.1, 1); // 10% increased minion damage
  });

  it("level 1 Witch: class data + level + attributes", () => {
    const d = calcBuild(gd, witch(), { quiet: true }).defence;
    expect(d.attributes).toEqual({ str: 7, dex: 7, int: 15 });
    expect(d.life).toBe(16 + K.lifePerLevel.value + 7 * K.lifePerStrength.value);
    expect(d.mana).toBe(30 + K.manaPerLevel.value + 15 * K.manaPerIntelligence.value);
    expect(d.evasion).toBe(K.baseEvasion.value);
    expect(d.spirit).toBe(K.questSpirit.value);
    expect(d.resists).toEqual({ fire: 0, cold: 0, lightning: 0, chaos: 0 });
    expect(d.maxResists.fire).toBe(75);
    expect(d.breakdown!.life!.parts!.map((p) => p.source)).toEqual(["class:Witch", "level", "attributes"]);
  });

  it("attribute nodes add +5 to the chosen attribute", () => {
    const b = witch();
    const node = [...gd.tree.nodes.values()].find((n) => "display_passive_attribute_text" in n.stats)!;
    b.tree.nodes = [node.id];
    b.tree.choices = { [node.id]: ATTRIBUTE_CHOICE.Str };
    const r = calcBuild(gd, b, { quiet: true });
    expect(r.defence.attributes.str).toBe(12);
    b.tree.choices = {};
    expect(calcBuild(gd, b, { quiet: true }).warnings.some((w) => w.includes("no Str/Dex/Int choice"))).toBe(true);
  });
});

describe("items", () => {
  it("item defences: base x (1 + local increased + quality), then global", () => {
    const b = witch(60);
    b.items["Body Armour"] = { baseId: MANTLE, rarity: "Rare", quality: 20, mods: [{ id: "Strength1", values: [7] }] };
    const d = calcBuild(gd, b, { quiet: true }).defence;
    expect(d.armour).toBe(Math.round(216 * 1.2));
    expect(d.energyShield).toBe(Math.round(74 * 1.2));
    expect(d.evasion).toBe(K.baseEvasion.value + Math.round(187 * 1.2));
    expect(d.attributes.str).toBe(14);
    // Implicit +25% all elemental resistances (max roll).
    expect(d.resists).toEqual({ fire: 25, cold: 25, lightning: 25, chaos: 0 });
  });

  it("explicit implicit rolls replace the base's default implicit", () => {
    const b = witch();
    b.items["Body Armour"] = { baseId: MANTLE, rarity: "Rare", mods: [{ id: "AllResistancesDemigodsImplicit", values: [15], kind: "implicit" }] };
    expect(calcBuild(gd, b, { quiet: true }).defence.resists.fire).toBe(15);
  });

  it("counts only the active weapon set's nodes, and a node in both sets once", () => {
    const b = witch();
    b.tree.nodes = [11, 22];
    expect(activeTreeNodes(b)).toEqual([11, 22]);
    b.tree.weaponSet1 = [22];
    b.tree.weaponSet2 = [33];
    expect(activeTreeNodes(b)).toEqual([11, 22]); // set 1 active: set 2's 33 is out, 22 is already there once
    b.config.counters.weaponSet = 2;
    expect(activeTreeNodes(b)).toEqual([11, 33]); // set 2 active: set 1's 22 is out
  });

  it("weapon set 2 items and flasks are left out", () => {    const b = witch();
    b.items["Weapon 2"] = { baseId: MANTLE, rarity: "Normal", mods: [] };
    b.items["Flask 1"] = { baseId: MANTLE, rarity: "Normal", mods: [] };
    const r = calcBuild(gd, b, { quiet: true });
    expect(r.defence.armour).toBe(0);
    expect(r.warnings.some((w) => w.includes("Flasks"))).toBe(true);
  });
});

describe("caps and mitigation", () => {
  it("caps resists at max, keeps the uncapped number, max at most 90", () => {
    const b = witch();
    b.items["Body Armour"] = { baseId: MANTLE, rarity: "Rare", mods: [], extraStats: { "base_fire_damage_resistance_%": 100, "base_maximum_fire_damage_resistance_%": 30, "base_chaos_damage_resistance_%": -20 } };
    const d = calcBuild(gd, b, { quiet: true }).defence;
    expect(d.maxResists.fire).toBe(90);
    expect(d.resists.fire).toBe(90);
    expect(d.uncappedResists!.fire).toBe(125);
    expect(d.resists.cold).toBe(25);
    expect(d.resists.chaos).toBe(-20);
  });

  it("applies the resist penalty counter", () => {
    const b = witch();
    b.config.counters.resistPenalty = -30;
    expect(calcBuild(gd, b, { quiet: true }).defence.resists.fire).toBe(-30);
  });

  it("armour: armour / (armour + 10 x hit)", () => {
    expect(armourReduction(1000, 100)).toBeCloseTo(50);
    expect(armourReduction(0, 100)).toBe(0);
    const b = witch();
    b.items["Body Armour"] = { baseId: MANTLE, rarity: "Rare", mods: [] };
    const m = calcBuild(gd, b, { quiet: true }).defence.mitigation!;
    expect(m.armourVsHits[0]!.hit).toBe(364); // level 83 monster hit from the level table
    expect(m.armourVsHits[0]!.reduction).toBeCloseTo((100 * 216) / (216 + 3640));
  });

  it("block from shield + flat, increased, capped at max block", () => {
    const b = witch();
    b.items["Body Armour"] = { baseId: MANTLE, rarity: "Rare", mods: [], extraStats: { "additional_block_%": 50, "block_chance_+%": 100 } };
    expect(calcBuild(gd, b, { quiet: true }).defence.block).toBe(K.maxBlock.value);
  });

  it("deflection from % of evasion", () => {
    const b = witch();
    b.items["Body Armour"] = { baseId: MANTLE, rarity: "Rare", mods: [], extraStats: { "base_deflection_rating_%_of_evasion_rating": 50 } };
    const d = calcBuild(gd, b, { quiet: true }).defence;
    expect(d.deflection).toBe(Math.floor(d.evasion * 0.5));
  });

  it("per-Strength stats use final Strength", () => {
    const b = witch();
    b.items["Body Armour"] = { baseId: MANTLE, rarity: "Rare", mods: [], extraStats: { "X_to_armour_per_2_strength": 3 } };
    expect(calcBuild(gd, b, { quiet: true }).defence.armour).toBe(216 + 3 * 3);
  });
});

describe("skills in calcBuild", () => {
  it("spirit reserved by persistent minions, minion defences, spell DPS", () => {
    const b = witch(70);
    b.skills = [
      { active: { skillId: "SummonSkeletalWarriorsPlayer", level: 1 }, supports: [], minionLevel: 40 },
      { active: { skillId: "FireballPlayer", level: 10 }, supports: [] },
    ];
    b.mainSkill = 1;
    const r = calcBuild(gd, b, { quiet: true });
    expect(r.defence.spiritReserved).toBe(60);
    const fb = r.skills.find((s) => s.name === "Fireball")!;
    expect(fb.averageHit).toBe(73.5);
    expect(r.main).toBe(fb);
    expect(r.totalDps).toBe(fb.totalDps);
  });

  it("minion defences: level table x variety, minion mods, capped resists", () => {
    const v = gd.monsterVarieties.get("RaisedZombie")!;
    const s = new ModStore().add(
      mod({ name: "Life", type: "INC", value: 50 }),
      mod({ name: "ElementalResist", type: "BASE", value: 100 }),
      mod({ name: "ChaosResist", type: "BASE", value: 20 }),
    );
    const d = minionDefence(gd, v, 40, s, context([]));
    const lvl = gd.monsterLevel(40);
    expect(d.life).toBe(Math.floor(lvl.allyLife * 0.7 * 1.5));
    expect(d.armour).toBe(Math.floor(lvl.armour));
    expect(d.resists).toEqual({ fire: 75, cold: 75, lightning: 75, chaos: 20 });
  });
});

// Full game data from `pnpm --filter @poe2/gamedata fetch`, when present (skipped in CI without it).
const cacheRoot = join(import.meta.dirname, "../../../.cache/gamedata");
const cacheDir = existsSync(cacheRoot) ? readdirSync(cacheRoot).sort().map((d) => join(cacheRoot, d)).pop() : undefined;

describe.skipIf(!cacheDir)("calcBuild on full game data", () => {
  it("level 90 Warrior with a mace, armour and shield", () => {
    const full = GameData.fromDir(cacheDir!);
    const pick = (cls: string, f: (p: Record<string, unknown>) => boolean) =>
      [...full.baseItems.values()].filter((b) => b.itemClass === cls && b.releaseState === "released" && f(b.properties)).sort((a, b) => b.dropLevel - a.dropLevel)[0]!;
    const b = emptyBuild(full.version, "Warrior");
    b.level = 90;
    const mace = pick("One Hand Mace", () => true);
    const body = pick("Body Armour", (p) => !!p.armour && !p.evasion && !p.energy_shield);
    const shield = pick("Shield", (p) => !!p.armour && !p.evasion && !p.energy_shield);
    b.items["Weapon 1"] = { baseId: mace.id, rarity: "Normal", mods: [] };
    b.items["Body Armour"] = { baseId: body.id, rarity: "Normal", quality: 20, mods: [] };
    b.items["Offhand 1"] = { baseId: shield.id, rarity: "Normal", mods: [] };
    const skill = [...full.skills.values()].find((s) => s.id.endsWith("Player") && s.types.includes("Attack") && s.types.includes("Melee") && s.statSets[0]?.levels.has(10))!;
    b.skills = [{ active: { skillId: skill.id, level: 10 }, supports: [] }];
    const r = calcBuild(full, b, { quiet: true });
    const p = (x: { armour?: unknown; block?: unknown; movement_speed?: unknown }, k: "armour") => (x[k] as { max: number }).max;
    expect(r.defence.armour).toBe(Math.round(p(body.properties, "armour") * 1.2) + p(shield.properties, "armour"));
    expect(r.defence.block).toBe(shield.properties.block);
    expect(r.defence.life).toBe(16 + 12 * 90 + 2 * 15);
    expect(r.defence.movementSpeed).toBeLessThan(1);
    expect(r.treeIssues).toEqual({ orphans: [], missing: [] });
    expect(r.main?.hitDps ?? 0).toBeGreaterThan(0);
  });

  it("reads deflect and max evade from GameConstants", () => {
    const full = GameData.fromDir(cacheDir!);
    expect(full.constants.get("BasePercentDamageDeflected")).toBe(40);
    expect(full.constants.get("DefaultMaxEvadeChancePercent")).toBe(95);
    const b = emptyBuild(full.version, "Witch");
    b.level = 90;
    const r = calcBuild(full, b, { quiet: true });
    expect(r.defence.mitigation!.deflectPrevented).toBe(40);
  });

  it("derives the ailment rules from the same constants", () => {
    const full = GameData.fromDir(cacheDir!);
    const rules = ailmentRulesFrom(full.constants);
    expect(rules.ignite).toMatchObject({ percentPerSecond: 20, duration: 4 });
    expect(rules.bleed).toMatchObject({ percentPerSecond: 15, duration: 5 });
    expect(rules.poison).toMatchObject({ percentPerSecond: 20, duration: 2, stacks: true });
  });

  it("applies a socketed rune by item class, exactly once", () => {
    const full = GameData.fromDir(cacheDir!);
    const body = [...full.baseItems.values()].find((b) => b.itemClass === "Body Armour" && b.releaseState === "released" && b.properties.armour && !b.properties.evasion)!;
    const rune = [...full.runes.values()].find((r) => {
      const e = r.byClass["Body Armour"];
      return e && Object.keys(e.stats).some((s) => s.startsWith("base_fire_damage_resistance"));
    })!;
    expect(rune).toBeTruthy();
    const effect = rune.byClass["Body Armour"]!;
    const fire = Object.entries(effect.stats).find(([id]) => id.startsWith("base_fire_damage_resistance"))!;

    const b = emptyBuild(full.version, "Witch");
    b.level = 90;
    b.items["Body Armour"] = { baseId: body.id, rarity: "Normal", mods: [], socketed: [rune.id] };
    const r = calcBuild(full, b, { quiet: true });
    expect(r.defence.uncappedResists!.fire).toBe(fire[1]);
    // The same stat already on the item (copied text lists the rune's mod too): not added twice.
    b.items["Body Armour"] = { ...b.items["Body Armour"]!, extraStats: { [fire[0]]: fire[1] } };
    expect(calcBuild(full, b, { quiet: true }).defence.uncappedResists!.fire).toBe(fire[1]);
  });
});
