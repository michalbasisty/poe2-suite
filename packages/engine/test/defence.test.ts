import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GameData, type MonsterVariety } from "@poe2/gamedata";
import {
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

  it("weapon set 2 items and flasks are left out", () => {
    const b = witch();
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
