import { describe, expect, it } from "vitest";
import {
  applyHandler,
  buildFromDump,
  buildMods,
  buildEssences,
  buildGameConstants,
  buildNodeVariants,
  buildPassiveTrees,
  buildRunes,
  decodeStatDescFile,
  GameData,
  linkMinionSkills,
  nameTokens,
  normaliseTranslations,
  parsePsg,
  parseStatDescriptions,
  rangeDescriber,
  statTranslationPath,
  Translations,
  type Dump,
  type Tables,
} from "../src/index.ts";

const CSD = `description
	1 base_maximum_life
	2
		1|# "{0:+d} to maximum [Life|Life]"
		#|-1 "{0} to maximum Life" negate 1
	lang "French"
	1
		# "{0} à la Vie maximale"

description
	2 local_minimum_added_fire_damage local_maximum_added_fire_damage
	1
		# # "Adds {0} to {1} [Fire] Damage"

description
	1 life_regeneration_rate_per_minute_%
	2
		# gem_quality "Regenerate {0}%"
		1|# "Regenerate {0}% of maximum Life per second" per_minute_to_per_second_2dp_if_required 1 reminderstring ReminderTextLifeRegen

no_description level

description
	1 base_maximum_life
	1
		# "{0:+d} to maximum Life (later wins)"
`;

describe("class variants of tree nodes", () => {
  const stats = (...ids: string[]) => ids.map((Id, _index) => ({ _index, Id }));
  const t: Tables = {
    Stats: stats("spell_damage_+%", "minion_damage_+%"),
    PassiveSkills: [
      { _index: 0, Id: "spells18", PassiveSkillGraphId: 4739, Name: "Spell Damage", Stats: [0], Stat1Value: 10 },
      { _index: 1, Id: "spell_and_minion_damage1", PassiveSkillGraphId: 17306, Name: "Spell and Minion Damage", Stats: [0, 1], Stat1Value: 10, Stat2Value: 10 },
      { _index: 2, Id: "rupture_the_soul", PassiveSkillGraphId: 23352, Name: "Rupture the Soul", Stats: [1], Stat1Value: 33 },
      { _index: 3, Id: "rupture_the_flesh", PassiveSkillGraphId: 390, Name: "Rupture the Flesh", Stats: [1], Stat1Value: 35 },
    ],
    Characters: [
      { _index: 0, Name: "Witch" },
      { _index: 1, Name: "Sorceress" },
    ],
    ClassPassiveSkillOverrides: [{ _index: 0, CharacterToOverrideFor: 0, SkillToOverride: 0, Override: 1 }],
    Ascendancy: [{ _index: 0, Id: "Witch3b", Name: "Abyssal Lich" }],
    AscendancyPassiveSkillOverrides: [{ _index: 0, AscendancyToOverrideFor: 0, SkillToOverride: 2, Override: 3 }],
  };

  it("maps an override row to the class and the node it replaces", () => {
    const v = buildNodeVariants(t, new Set([4739, 23352]));
    expect(v.class).toEqual({
      Witch: {
        4739: {
          id: "spell_and_minion_damage1",
          name: "Spell and Minion Damage",
          stats: { "spell_damage_+%": 10, "minion_damage_+%": 10 },
          icon: undefined,
          kind: "normal",
          granted_skill: undefined,
        },
      },
    });
    expect(v.ascendancy).toEqual({
      Witch3b: { 23352: { id: "rupture_the_flesh", name: "Rupture the Flesh", stats: { "minion_damage_+%": 35 }, icon: undefined, kind: "normal", granted_skill: undefined } },
      // Builds written by the importer carry the display name, not the row id.
      "Abyssal Lich": { 23352: { id: "rupture_the_flesh", name: "Rupture the Flesh", stats: { "minion_damage_+%": 35 }, icon: undefined, kind: "normal", granted_skill: undefined } },
    });
  });

  it("carries what the swap changes besides the text: notable-ness and a granted skill", () => {
    const withFlags: Tables = {
      ...t,
      PassiveSkills: t.PassiveSkills!.map((r) =>
        r._index === 1 ? { ...r, IsNotable: true, IsKeystone: false, GrantedSkill: 0 } : r,
      ),
      SkillGems: [{ _index: 0, BaseItemType: 0 }],
      BaseItemTypes: [{ _index: 0, Id: "Metadata/Items/Gems/SkillGemRaiseZombie" }],
    };
    const v = buildNodeVariants(withFlags, new Set([4739]));
    expect(v.class.Witch?.[4739]).toMatchObject({ kind: "notable", granted_skill: "Metadata/Items/Gems/SkillGemRaiseZombie" });
  });

  it("ignores a swap whose source node is not on the graph", () => {
    expect(buildNodeVariants(t, new Set([23352])).class).toEqual({});
    expect(buildNodeVariants(t, new Set()).ascendancy).toEqual({});
  });
});

describe("passive tree extraction", () => {
  /** Minimal writer for the client's psg layout (see src/psg.ts): enough for one group of nodes. */
  const psg = (roots: number[], groups: { x: number; y: number; hashes: { hash: number; links: number[] }[] }[]): Uint8Array => {
    const bytes: number[] = [];
    const u8 = (n: number) => bytes.push(n & 0xff);
    const u32 = (n: number) => bytes.push(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);
    const f32 = (n: number) => {
      const b = new Uint8Array(4);
      new DataView(b.buffer).setFloat32(0, n, true);
      bytes.push(...b);
    };
    u8(3);
    u8(0);
    u8(1);
    u8(12); // one orbit, twelve slots
    u32(roots.length);
    for (const r of roots) {
      u32(r);
      u32(0);
    }
    u32(groups.length);
    for (const g of groups) {
      f32(g.x);
      f32(g.y);
      u32(0);
      u32(0);
      u8(0);
      u32(g.hashes.length);
      for (const n of g.hashes) {
        u32(n.hash);
        u32(0);
        u32(0);
        u32(n.links.length);
        for (const l of n.links) {
          u32(l);
          u32(0);
        }
      }
    }
    return new Uint8Array(bytes);
  };

  const dump = (): Dump => ({
    patch: "test",
    tables: {
      Stats: [
        { _index: 0, Id: "spell_damage_+%" },
        { _index: 1, Id: "minion_damage_+%" },
        { _index: 2, Id: "base_maximum_energy_shield" },
      ],
      PassiveSkills: [
        { _index: 0, Id: "spells18", PassiveSkillGraphId: 4739, Name: "Spell Damage", Stats: [0], Stat1Value: 10 },
        { _index: 1, Id: "spell_and_minion_damage1", PassiveSkillGraphId: 17306, Name: "Spell and Minion Damage", Stats: [0, 1], Stat1Value: 10, Stat2Value: 10, IsNotable: true, GrantedSkill: 0 },
        { _index: 2, Id: "energy_shield", PassiveSkillGraphId: 44871, Name: "Energy Shield", Stats: [2], Stat1Value: 10 },
        { _index: 3, Id: "witch_start", PassiveSkillGraphId: 54447, Name: "WITCH", Stats: [] },
        // A swap for a node that is not on the graph (the client has rows like this).
        { _index: 4, Id: "off_graph", PassiveSkillGraphId: 55194, Name: "Armour and Energy Shield", Stats: [2], Stat1Value: 5 },
        { _index: 5, Id: "off_graph_swap", PassiveSkillGraphId: 60001, Name: "Something Else", Stats: [2], Stat1Value: 7 },
      ],
      SkillGems: [{ _index: 0, BaseItemType: 0 }],
      BaseItemTypes: [{ _index: 0, Id: "Metadata/Items/Gems/SkillGemRaiseZombie" }],
      Characters: [
        { _index: 0, Name: "Witch" },
        { _index: 1, Name: "Druid" },
      ],
      ClassPassiveSkillOverrides: [
        { _index: 0, CharacterToOverrideFor: 0, SkillToOverride: 0, Override: 1 },
        { _index: 1, CharacterToOverrideFor: 1, SkillToOverride: 4, Override: 5 },
      ],
      Ascendancy: [],
      AscendancyPassiveSkillOverrides: [],
      PassiveSkillTrees: [{ _index: 0, Id: "Default", PassiveSkillGraph: "Metadata/PassiveSkillGraph" }],
    },
    files: new Map([
      [
        "Metadata/PassiveSkillGraph.psg",
        psg([54447], [{ x: 0, y: 0, hashes: [{ hash: 54447, links: [4739] }, { hash: 4739, links: [54447, 44871] }, { hash: 44871, links: [4739] }] }]),
      ],
    ]),
    enums: {},
  });

  it("writes the class's version into the tree and leaves the replacement off the graph", () => {
    const tree = buildPassiveTrees(dump()).get("Default") as { passives: Record<number, unknown>; class_variants: Record<string, Record<number, { name: string; stats: Record<string, number> }>> };
    expect(tree.passives[4739]).toBeDefined();
    expect(tree.passives[17306]).toBeUndefined();
    expect(tree.class_variants.Witch?.[4739]).toMatchObject({
      name: "Spell and Minion Damage",
      stats: { "spell_damage_+%": 10, "minion_damage_+%": 10 },
      kind: "notable",
      granted_skill: "Metadata/Items/Gems/SkillGemRaiseZombie",
    });
    expect(tree.class_variants.Sorceress).toBeUndefined();
  });

  it("ignores a swap whose source node is not on the graph", () => {
    const tree = buildPassiveTrees(dump()).get("Default") as { class_variants: Record<string, Record<number, unknown>> };
    expect(tree.class_variants.Druid).toBeUndefined();
  });
});

describe("stat description files", () => {
  it("parses conditions, placeholders, handlers and languages", () => {
    const f = parseStatDescriptions(CSD);
    expect(f.hidden).toEqual(["level"]);
    // The later description of base_maximum_life replaces the first one.
    expect(f.entries.map((e) => e.ids.join(","))).toEqual([
      "local_minimum_added_fire_damage,local_maximum_added_fire_damage",
      "life_regeneration_rate_per_minute_%",
      "base_maximum_life",
    ]);
    expect(f.entries[2]!.English).toEqual([{ condition: [{}], format: ["+#"], index_handlers: [[]], string: "{0} to maximum Life (later wins)" }]);
    const regen = f.entries[1]!.English;
    // gem_quality lines are left out when unrestricted ones exist.
    expect(regen).toHaveLength(1);
    expect(regen[0]).toMatchObject({ condition: [{ min: 1 }], index_handlers: [["per_minute_to_per_second_2dp_if_required"]], reminder_text: "ReminderTextLifeRegen" });
  });

  it("reads the first description with its negate handler", () => {
    const f = parseStatDescriptions(CSD.split("no_description")[0]!);
    const life = f.entries.find((e) => e.ids[0] === "base_maximum_life")!;
    expect(life.English[1]).toEqual({ condition: [{ max: -1 }], format: ["#"], index_handlers: [["negate"]], string: "{0} to maximum Life" });
    const tr = new Translations(normaliseTranslations(f.entries as never[]));
    expect(tr.describe({ base_maximum_life: 30 })).toEqual(["+30 to maximum Life"]);
    expect(tr.describe({ base_maximum_life: -10 })).toEqual(["10 to maximum Life"]);
  });

  it("decodes UTF-16 files with a BOM", () => {
    const text = "description\n\t1 a\n";
    const bin = new Uint8Array([0xff, 0xfe, ...Buffer.from(text, "utf16le")]);
    expect(decodeStatDescFile(bin)).toBe(text);
  });

  it("names output files like RePoE", () => {
    expect(statTranslationPath("data/statdescriptions/stat_descriptions.csd")).toBe("stat_translations/stat_descriptions.min.json");
    expect(statTranslationPath("data/statdescriptions/specific_skill_stat_descriptions/fireball.csd")).toBe(
      "stat_translations/specific_skill_stat_descriptions/fireball.min.json",
    );
  });

  it("applies value handlers, including rounding variants", () => {
    expect(applyHandler("per_minute_to_per_second_2dp_if_required", 90)).toBe(1.5);
    expect(applyHandler("milliseconds_to_seconds_2dp", 1234)).toBe(1.23);
    expect(applyHandler("divide_by_one_hundred_and_negate", 50)).toBe(-0.5);
    expect(applyHandler("passive_hash", 7)).toBe(7);
  });

  it("writes mod text with ranges", () => {
    const describe = rangeDescriber(parseStatDescriptions(CSD).entries);
    expect(describe([{ id: "base_maximum_life", min: 10, max: 20 }])).toBe("+(10-20) to maximum Life (later wins)");
    expect(
      describe([
        { id: "local_minimum_added_fire_damage", min: 2, max: 3 },
        { id: "local_maximum_added_fire_damage", min: 5, max: 7 },
      ]),
    ).toBe("Adds (2-3) to (5-7) [Fire] Damage");
    expect(describe([{ id: "life_regeneration_rate_per_minute_%", min: 90, max: 150 }])).toBe("Regenerate (1.5-2.5)% of maximum Life per second");
  });
});

function psgBytes(): Uint8Array {
  const parts: number[] = [];
  const u8 = (v: number) => parts.push(v & 0xff);
  const u32 = (v: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v >>> 0);
    parts.push(...b);
  };
  const i32 = (v: number) => {
    const b = Buffer.alloc(4);
    b.writeInt32LE(v);
    parts.push(...b);
  };
  const f32 = (v: number) => {
    const b = Buffer.alloc(4);
    b.writeFloatLE(v);
    parts.push(...b);
  };
  u8(3), u8(0); // version
  u8(2), u8(1), u8(12); // two orbits
  u32(1), u32(100), u32(0); // one root
  u32(1); // one group
  f32(-50), f32(25), u32(0), u32(0), u8(0), u32(2);
  u32(100), u32(0), u32(0), u32(1), u32(200), i32(-3);
  u32(200), u32(1), u32(3), u32(0);
  return new Uint8Array(parts);
}

describe("passive skill graph", () => {
  it("reads groups, nodes and connections", () => {
    const psg = parsePsg(psgBytes());
    expect(psg.skillsPerOrbit).toEqual([1, 12]);
    expect(psg.roots).toEqual([100]);
    expect(psg.groups).toEqual([
      {
        x: -50,
        y: 25,
        flag: 0,
        nodes: [
          { hash: 100, radius: 0, position: 0, connections: [200], splines: [-3] },
          { hash: 200, radius: 1, position: 3, connections: [], splines: [] },
        ],
      },
    ]);
  });

  it("rejects a file with bytes left over", () => {
    expect(() => parsePsg(new Uint8Array([...psgBytes(), 0]))).toThrow(/left over/);
  });
});

/** A tiny dump: two stats, one mod, one base, one tree, one class, one zombie skill. */
function miniDump(): Dump {
  const files = new Map<string, Uint8Array>([
    ["metadata/passiveskillgraph.psg", psgBytes()],
    ["data/statdescriptions/stat_descriptions.csd", new Uint8Array(Buffer.from(CSD))],
    ["metadata/items/item.it", new Uint8Array(Buffer.from('version 3\nBase\n{\n\ttag = "default"\n}\n'))],
    ["metadata/items/rings/abstractring.it", new Uint8Array(Buffer.from('version 3\nextends "Metadata/Items/Item"\nBase\n{\n\ttag = "ring"\n}\n'))],
  ]);
  return {
    patch: "9.9.9.9",
    files,
    enums: {},
    tables: {
      Stats: [{ _index: 0, Id: "base_maximum_life" }, { _index: 1, Id: "display_minion_monster_type" }],
      Tags: [{ _index: 0, Id: "ring" }, { _index: 1, Id: "default" }],
      ModType: [{ _index: 0, Name: "IncreasedLife" }],
      ModFamily: [{ _index: 0, Id: "IncreasedLife" }],
      Mods: [
        { _index: 0, Id: "IncreasedLife1", Name: "Hale", Domain: 1, GenerationType: 1, Level: 1, ModType: 0, Families: [0], Stat1: 0, Stat1Value: [10, 19], SpawnWeight_Tags: [0, 1], SpawnWeight_Values: [1000, 0] },
      ],
      ItemClasses: [{ _index: 0, Id: "Ring" }],
      BaseItemTypes: [{ _index: 0, Id: "Metadata/Items/Rings/Ring1", Name: "Iron Ring", ItemClass: 0, Width: 1, Height: 1, DropLevel: 1, Implicit_Mods: [0], Tags: [0], InheritsFrom: "Metadata/Items/Rings/AbstractRing" }],
      PassiveSkillTrees: [{ _index: 0, Id: "Default", PassiveSkillGraph: "Metadata/PassiveSkillGraph" }],
      PassiveSkills: [
        { _index: 0, Id: "start", PassiveSkillGraphId: 100, Name: "Start", Stats: [] },
        { _index: 1, Id: "life", PassiveSkillGraphId: 200, Name: "Life", Stats: [0], Stat1Value: 8, IsNotable: true },
      ],
      PassiveJewelSlots: [{ _index: 0, Slot: 1 }],
      Characters: [{ _index: 0, Id: "Metadata/Characters/Int/IntFour", Name: "Witch", BaseMaxLife: 15, BaseMaxMana: 35, BaseStrength: 7, BaseDexterity: 7, BaseIntelligence: 15, WeaponSpeed: 833, MinDamage: 2, MaxDamage: 6, MaxAttackDistance: 4 }],
      DefaultMonsterStats: [{ _index: 0, DisplayLevel: "1", MonsterLife: 15, AllyLife: 51, Damage: 9.16, MinionDamage: 3.11, Accuracy: 32, Armour: 3, Evasion: 24 }],
      ActiveSkillType: [{ _index: 0, Id: "CreatesMinion" }],
      ActiveSkills: [{ _index: 0, Id: "raise_zombie", DisplayedName: "Raise Zombie", ActiveSkillTypes: [0] }],
      GrantedEffects: [{ _index: 0, Id: "RaiseZombiePlayer", ActiveSkill: 0, CastTime: 1000, StatSet: 0 }, { _index: 1, Id: "MinionMeleeStep" }],
      GrantedEffectStatSets: [{ _index: 0, Id: "RaiseZombiePlayer", ConstantStats: [1], ConstantStatsValues: [1] }],
      GrantedEffectStatSetsPerLevel: [
        { _index: 0, StatSet: 0, GemLevel: 1, FloatStats: [0], BaseResolvedValues: [10] },
        { _index: 1, StatSet: 0, GemLevel: 2, FloatStats: [0], BaseResolvedValues: [20] },
      ],
      SkillGems: [{ _index: 0, BaseItemType: 1, GemEffects: [0], GemType: 0, GemColour: 3 }],
      GemEffects: [{ _index: 0, Id: "RaiseZombie", GrantedEffect: 0, AdditionalGrantedEffects: [], GemTags: [] }],
      MonsterTypes: [{ _index: 0, Id: "Zombie", IsSummoned: true, DamageSpread: 30, MonsterResistances: null }],
      MonsterVarieties: [
        { _index: 0, Id: "Metadata/Monsters/Zombies/PlayerSummoned/PlayerSummonedZombie_", Name: "Raised Zombie", MonsterType: 0, LifeMultiplier: 70, DamageMultiplier: 75, AttackSpeed: 1250, AttackCrit: 0.05, GrantedEffects: [1] },
      ],
      MinionGemLevelScaling: [{ _index: 0, GemLevel: 1, MinionLevel: 2 }, { _index: 1, GemLevel: 2, MinionLevel: 4 }],
      PlayerMinionIntrinsicStats: [{ _index: 0, Stat: 0, Value: 5 }],
    },
  };
}

describe("own extraction from a dump", () => {
  const built = buildFromDump(miniDump());
  const write = (file: string) => built.files.get(file) as any;

  it("builds mods with enum names, families, weights and text", () => {
    expect(write("mods.min.json").IncreasedLife1).toMatchObject({
      domain: "item",
      generation_type: "prefix",
      groups: ["IncreasedLife"],
      type: "IncreasedLife",
      stats: [{ id: "base_maximum_life", min: 10, max: 19 }],
      spawn_weights: [{ tag: "ring", weight: 1000 }, { tag: "default", weight: 0 }],
      text: "+(10-19) to maximum Life (later wins)",
    });
  });

  it("builds base items with inherited template tags", () => {
    expect(write("base_items.min.json")["Metadata/Items/Rings/Ring1"]).toMatchObject({ name: "Iron Ring", item_class: "Ring", implicits: ["IncreasedLife1"], tags: ["ring", "default"] });
  });

  it("builds the tree, skills, classes and minions that GameData reads", () => {
    const gd = new GameData({
      version: "9.9.9.9",
      baseItems: write("base_items.min.json"),
      mods: write("mods.min.json"),
      skills: write("skills.min.json"),
      gems: write("skill_gems.min.json"),
      characters: write("characters.min.json"),
      monsterLevels: write("default_monster_stats.min.json"),
      uniques: write("uniques.min.json"),
      tree: write("passive_skill_trees/Default.min.json"),
      translations: [write("stat_translations/stat_descriptions.min.json")],
      monsterVarieties: write("extracted/minions.json").varieties,
      skillMinions: write("extracted/minions.json").skillMinions,
      minionLevels: write("extracted/minions.json").minionLevels,
      minionIntrinsicStats: write("extracted/minions.json").intrinsicStats,
    });
    const life = gd.tree.nodes.get(200)!;
    expect(life).toMatchObject({ name: "Life", kind: "notable", stats: { base_maximum_life: 8 }, links: [100] });
    expect(gd.tree.roots).toEqual([100]);
    expect(gd.tree.jewelSlots).toEqual([200]);
    const zombie = gd.skills.get("RaiseZombiePlayer")!;
    expect(zombie.castTime).toBe(1);
    expect(zombie.statSets[0]!.levels.get(2)!.stats).toEqual({ base_maximum_life: 20, display_minion_monster_type: 1 });
    expect(gd.classes.get("Witch")!.int).toBe(15);
    expect(gd.monsterLevel(1).allyLife).toBe(51);
    expect(gd.minionsForSkill("RaiseZombiePlayer").map((v) => [v.name, v.critChance])).toEqual([["Raised Zombie", 5]]);
    expect(gd.minionLevel(2)).toBe(4);
    expect(gd.minionLevel(9)).toBe(4);
    expect(gd.minionIntrinsicStats).toEqual({ base_maximum_life: 5 });
  });

  it("reports what it built", () => {
    expect(built.report.counts).toMatchObject({ mods: 1, baseItems: 1, skills: 2, passives: 2, linkedMinionSkills: 1 });
  });
});

describe("buildRunes (SoulCoreStats by item class)", () => {
  it("maps each category to its item classes and lets the most specific one win", () => {
    const tables = {
      ItemClasses: [{ _index: 0, Id: "Body Armour" }, { _index: 1, Id: "Gloves" }, { _index: 2, Id: "Wand" }],
      Stats: [{ _index: 0, Id: "base_maximum_life" }, { _index: 1, Id: "base_fire_damage_resistance_%" }, { _index: 2, Id: "base_ignite_effect_+%" }],
      BaseItemTypes: [{ _index: 0, Id: "Metadata/Items/SoulCores/RuneFire", Name: "Desert Rune" }],
      SoulCores: [{ _index: 0, BaseItemType: 0 }],
      SoulCoreStatCategories: [
        { _index: 0, Id: "All", TargetItemClasses: [] },
        { _index: 1, Id: "Martial Weapon", TargetItemClasses: [] },
        { _index: 4, Id: "Armour", TargetItemClasses: [] },
        { _index: 5, Id: "Body Armour", TargetItemClasses: [0] },
        { _index: 20, Id: "Wand", TargetItemClasses: [2] },
      ],
      SoulCoreStats: [
        { _index: 0, SoulCore: 0, StatCategory: 4, Stats: [1], StatsValues: [14], BondedStats: [0], BondedStatsValues: [20] },
        { _index: 1, SoulCore: 0, StatCategory: 5, Stats: [0], StatsValues: [50], BondedStats: [0], BondedStatsValues: [10] },
        { _index: 2, SoulCore: 0, StatCategory: 20, Stats: [2], StatsValues: [8], BondedStats: [], BondedStatsValues: [] },
      ],
    } as never;
    const rune = buildRunes(tables).runes["Metadata/Items/SoulCores/RuneFire"]!;
    expect(rune.name).toBe("Desert Rune");
    // "Body Armour" is more specific than "Armour": the body armour block wins there.
    expect(rune.byClass["Body Armour"]).toMatchObject({ stats: { base_maximum_life: 50 } });
    expect(rune.byClass["Gloves"]).toMatchObject({ stats: { "base_fire_damage_resistance_%": 14 } });
    expect(rune.byClass["Wand"]).toMatchObject({ stats: { "base_ignite_effect_+%": 8 } });
  });
});

describe("buildGameConstants", () => {
  it("divides each constant by its divisor and trims ids", () => {
    const tables = {
      GameConstants: [
        { Id: "BasePercentDamageDeflected", Value: 40, Divisor: 1 },
        { Id: "SkillDamageBaseEffectiveness", Value: 3885209, Divisor: 1000000 },
        { Id: "LineageSupportGemGoldPrice ", Value: 9091, Divisor: 1 },
      ],
    } as never;
    expect(buildGameConstants(tables)).toEqual({
      BasePercentDamageDeflected: 40,
      SkillDamageBaseEffectiveness: 3.885209,
      LineageSupportGemGoldPrice: 9091,
    });
  });
});

describe("buildEssences", () => {
  it("maps each essence to the modifier it guarantees per item class", () => {
    const tables = {
      ItemClasses: [{ _index: 0, Id: "Body Armour" }, { _index: 1, Id: "Ring" }],
      BaseItemTypes: [{ _index: 0, Id: "Metadata/Items/Currency/CurrencyEssenceLife", Name: "Essence of the Body" }],
      Mods: [{ _index: 0, Id: "Life5" }],
      Essences: [{ _index: 0, BaseItemType: 0, Tier: 1, Perfect: false }],
      EssenceTargetItemCategories: [{ _index: 0, Id: "BodyArmour", ItemClasses: [0], Text: "Body Armour" }],
      EssenceMods: [{ _index: 0, Essence: 0, TargetItemCategory: 0, Mod: 0, Text: "" }],
    } as never;
    const { essences } = buildEssences(tables, { Life5: { text: "+(80-99) to maximum [Life|Life]" } });
    expect(essences["Metadata/Items/Currency/CurrencyEssenceLife"]).toMatchObject({
      name: "Essence of the Body",
      tier: 1,
      perfect: false,
      byClass: { "Body Armour": { modId: "Life5", text: "+(80-99) to maximum Life" } },
    });
  });
});

describe("minion links", () => {
  it("splits names into comparable words", () => {
    expect([...nameTokens("SummonSkeletalArsonistsPlayer")]).toEqual(["skelet", "arsoni"]);
    expect([...nameTokens("Metadata/Monsters/Skeletons/PlayerSummoned/SkeletonArsonistPlayerSummoned")]).toContain("arsoni");
  });

  it("prefers the hand-checked list and drops monsters that are gone", () => {
    const t = miniDump().tables as never;
    expect(linkMinionSkills(t).guessed).toEqual({ RaiseZombiePlayer: ["Metadata/Monsters/Zombies/PlayerSummoned/PlayerSummonedZombie_"] });
    const gone = linkMinionSkills(t, { links: { RaiseZombiePlayer: ["Metadata/Monsters/Gone"] } });
    expect(gone.links).toEqual({});
    expect(gone.unmatched).toEqual(["RaiseZombiePlayer"]);
  });
});

describe("mods without descriptions", () => {
  it("leaves text empty", () => {
    expect((buildMods(miniDump()) as any).IncreasedLife1.text).toBe("");
  });
});
