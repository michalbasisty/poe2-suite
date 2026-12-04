import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GameData, type MonsterVariety } from "@poe2/gamedata";
import {
  addTree,
  passiveFor,
  attackHit,
  calcAilments,
  calcBuild,
  calcMinionGem,
  classStartNode,
  emptyBuild,
  interpretStats,
  modReads,
  resetModReads,
  skillStatMods,
  weaponFromItem,
  calcHit,
  calcMinion,
  checkTree,
  context,
  coverage,
  interpretStat,
  isUnmodelled,
  itemStats,
  ModStore,
  spellHit,
  splitStatId,
  StatCollector,
  type Modifier,
} from "../src/index.ts";

const gd = GameData.fromDir(join(import.meta.dirname, "../../gamedata/test/fixtures/repoe-mini"), {
  monsterVarieties: JSON.parse(readFileSync(join(import.meta.dirname, "../../gamedata/seed/monster-varieties.json"), "utf8")) as MonsterVariety[],
});
const tr = { translations: gd.translations };
const mod = (p: Partial<Modifier> & Pick<Modifier, "name" | "type" | "value">): Modifier => ({ keywords: [], target: "self", stat: "test", source: "test", ...p });

describe("supports", () => {
  it("records which modifier names a calculation asked for", () => {
    // This is how a stat that is interpreted but never read reaches the "not calculated" list instead of
    // doing nothing in silence.
    resetModReads();
    const s = new ModStore().add(mod({ name: "Life", type: "BASE", value: 5 }));
    s.sum("BASE", ["Life"], context([]));
    expect(modReads.has("Life")).toBe(true);
    expect(modReads.has("Mana")).toBe(false);
  });

  it("refuses a support the skill's types do not carry, and says so", () => {
    const plain = emptyBuild(gd.version, "Witch");
    plain.level = 90;
    plain.tree = { ...plain.tree, nodes: [54447] };
    plain.skills = [{ active: { skillId: "FireballPlayer", level: 20 }, supports: [] }];
    plain.mainSkill = 0;
    const without = calcBuild(gd, plain, { quiet: true });

    // Brutality is an attack support; a spell cannot be linked to it. It used to apply anyway, cutting
    // the spell's damage by the support's "less" multipliers.
    const withSupport = {
      ...plain,
      skills: [{ active: { skillId: "FireballPlayer", level: 20 }, supports: [{ skillId: "SupportBrutalityPlayer", level: 20 }] }],
    };
    const refused = calcBuild(gd, withSupport, { quiet: true });
    expect(refused.totalDps).toBeCloseTo(without.totalDps ?? 0, 6);
    expect(refused.warnings.join(" ")).toMatch(/SupportBrutalityPlayer|Brutality/);
  });
});

describe("stat interpreter", () => {
  it("reports a keystone the engine does not act on instead of silently ignoring it", () => {
    // Only keystones with real behaviour are named; the rest must fall through to the "not calculated"
    // list, which is what the character sheet would otherwise hide.
    expect(isUnmodelled(interpretStat("keystone_iron_will", 1))).toBe(true);
    expect(interpretStat("keystone_iron_will", 1).mods[0]?.name).toBe("UnmodelledKeystoneIronWill");
    expect(isUnmodelled(interpretStat("keystone_chaos_inoculation", 1))).toBe(false);
    expect(isUnmodelled(interpretStat("keystone_iron_reflexes", 1))).toBe(false);
  });

  it("reads ids with a mid-name % and per-type gem levels", () => {
    expect(interpretStat("base_deflection_rating_%_of_evasion_rating", 8).mods[0]).toMatchObject({ name: "DeflectionFromEvasion", type: "BASE", value: 8 });
    expect(interpretStat("base_deflection_rating_%_of_evasion_rating", 8).status).toBe("ok");
    expect(interpretStat("cold_spell_skill_gem_level_+", 1).mods[0]).toMatchObject({ name: "GemLevel", keywords: ["Cold", "Spell"] });
    expect(interpretStat("i_am_boss_of_tier", 1).status).toBe("ignored");
  });

  it("gives 'allies in presence' stats to minions, needing presence", () => {
    expect(interpretStat("allies_in_presence_attack_speed_+%", 10).mods[0]).toMatchObject({ name: "Speed", type: "INC", target: "minion", condition: "InPresence" });
    expect(interpretStat("allies_in_presence_attack_minimum_added_fire_damage", 5).mods[0]).toMatchObject({ name: "FireMin", target: "minion", condition: "InPresence" });
    expect(interpretStat("non_skill_base_physical_damage_%_to_convert_to_fire", 25).mods[0]).toMatchObject({ name: "ConvertPhysicalToFire", value: 25 });
  });

  it("splits target, stem, marker and condition", () => {
    expect(splitStatId("minion_damage_+%_if_enemy_hit_recently")).toMatchObject({ target: "minion", stem: "damage", condition: "if_enemy_hit_recently" });
    expect(splitStatId("active_skill_attack_speed_+%_final")).toMatchObject({ target: "self", stem: "active_skill_attack_speed" });
  });

  it("uses the game's wording over the id suffix", () => {
    // Ends in "_+" (looks flat) but the game says "increased Critical Damage Bonus".
    expect(interpretStat("base_critical_strike_multiplier_+", 20, tr).mods[0]).toMatchObject({ name: "CritBonus", type: "INC", value: 20 });
    expect(interpretStat("active_skill_attack_speed_+%_final", 15, tr).mods[0]).toMatchObject({ name: "Speed", type: "MORE", keywords: ["Attack"] });
  });

  it("targets minions and keeps conditions", () => {
    expect(interpretStat("minion_damage_+%", 15, tr)).toMatchObject({ status: "ok", mods: [{ name: "Damage", type: "INC", target: "minion" }] });
    const c = interpretStat("minion_damage_+%_while_you_have_at_least_two_different_active_offerings", 50, tr);
    expect(c.status).toBe("conditional");
    expect(c.mods[0]!.condition).toBe("while_you_have_at_least_two_different_active_offerings");
  });

  it("reads flat added damage and units", () => {
    expect(interpretStat("attack_minimum_added_physical_damage", 3, tr).mods[0]).toMatchObject({ name: "PhysicalMin", type: "BASE", keywords: ["Attack"] });
    expect(interpretStat("additional_base_critical_strike_chance", 150, tr).mods[0]).toMatchObject({ name: "CritChanceBase", value: 1.5 });
  });

  it("names every stat, and reports the ones no calculation uses", () => {
    const generated = interpretStat("some_new_mechanic_+%", 10, tr);
    expect(generated.status).toBe("ok");
    expect(isUnmodelled(generated)).toBe(true);
    expect(generated.mods[0]!.name).toMatch(/^UnmodelledSomeNewMechanic/);
    expect(interpretStat("map_monsters_damage_+%", 10, tr).status).toBe("ignored");
    const c = coverage(new Map([["minion_damage_+%", 3], ["some_new_mechanic_+%", 1], ["map_x", 5]]), tr);
    // Every non-ignored stat is covered now; the generated one is counted as unmodelled.
    expect(c).toMatchObject({ total: 3, ok: 2, unknown: 0, ignored: 1, unmodelled: 1, uses: 4, usesCovered: 4 });
  });
});

describe("ModStore", () => {
  it("filters by keywords and conditions, adds increases, multiplies more", () => {
    const s = new ModStore().add(
      mod({ name: "Damage", type: "INC", value: 20 }),
      mod({ name: "Damage", type: "INC", value: 30, keywords: ["Spell"] }),
      mod({ name: "Damage", type: "INC", value: 100, condition: "low_life" }),
      mod({ name: "Damage", type: "MORE", value: 20 }),
      mod({ name: "Damage", type: "MORE", value: -10 }),
    );
    expect(s.sum("INC", ["Damage"], context(["Attack"]))).toBe(20);
    expect(s.sum("INC", ["Damage"], context(["Spell"]))).toBe(50);
    expect(s.sum("INC", ["Damage"], context(["Spell"], ["low_life"]))).toBe(150);
    expect(s.more(["Damage"], context([]))).toBeCloseTo(1.08);
  });
});

describe("hit pipeline", () => {
  it("Fireball level 10 with no gear matches the gem numbers", () => {
    const fb = spellHit(gd, "FireballPlayer", 10);
    expect(fb.base).toEqual({ Fire: { min: 59, max: 88 } });
    const r = calcHit(new ModStore(), fb);
    expect(r.averageHit).toBe(73.5);
    expect(r.crit).toMatchObject({ chance: 7, multiplier: 2, effect: 1.07 });
    expect(r.speed.rate).toBeCloseTo(1 / 1.2);
    expect(r.dps).toBeCloseTo((73.5 * 1.07) / 1.2);
  });

  it("applies increased, more, elemental, crit and resist", () => {
    const fb = spellHit(gd, "FireballPlayer", 10);
    const s = new ModStore().add(
      mod({ name: "Damage", type: "INC", value: 50, keywords: ["Spell"] }),
      mod({ name: "ElementalDamage", type: "INC", value: 50 }),
      mod({ name: "Damage", type: "MORE", value: 20 }),
      mod({ name: "Damage", type: "INC", value: 999, keywords: ["Attack"] }),
      mod({ name: "CritChance", type: "INC", value: 100 }),
      mod({ name: "CritBonus", type: "INC", value: 50 }),
    );
    const r = calcHit(s, fb, { enemy: { resists: { Fire: 25 }, evasion: 0 } });
    expect(r.types[0]).toMatchObject({ type: "Fire", increased: 100, more: 1.2, resist: 25 });
    expect(r.averageHit).toBeCloseTo(73.5 * 2 * 1.2 * 0.75);
    expect(r.crit.chance).toBe(14);
    expect(r.crit.multiplier).toBe(2.5);
  });
});

describe("minions", () => {
  it("builds a minion from the level table and the player's minion mods", () => {
    const col = new StatCollector(gd);
    const player = new ModStore();
    const swarm = [...gd.tree.nodes.values()].find((n) => n.name === "Deadly Swarm")!;
    addTree(col, gd, { start: 54447, nodes: [swarm.id] }, player);
    const variety = gd.monsterVarieties.get("RaisedZombie")!;
    const z = calcMinion(gd, { variety, level: 40, player, count: 10 });
    const lvl = gd.monsterLevel(40);
    expect(z.defence.life).toBeCloseTo(lvl.allyLife * 0.7);
    const hit = z.skills[0]!.hit;
    const base = lvl.physicalDamage * 0.75;
    expect(hit.types[0]).toMatchObject({ type: "Physical", increased: 15 });
    expect(hit.averageHit).toBeCloseTo(base * 1.15);
    expect(hit.crit.chance).toBeCloseTo(6); // 5% base, 20% increased
    expect(hit.speed.rate).toBeCloseTo(0.8);
    expect(z.skills[0]!.totalDps).toBeCloseTo(z.skills[0]!.dps * 10);
    expect(z.best).toBe(z.skills[0]);
  });

  it("ignores player-only mods and lists what it couldn't use", () => {
    const player = new ModStore().add(mod({ name: "Damage", type: "INC", value: 100 }));
    const z = calcMinion(gd, { variety: gd.monsterVarieties.get("RaisedSkeletonWarriors")!, level: 20, player, count: 2 });
    expect(z.skills[0]!.hit.types[0]!.increased).toBe(0);
  });
});

describe("class variants of a tree node", () => {
  /** The same node id and links for both classes; only the payload differs. */
  const witchAndSorceress = (className: string) => {
    const col = new StatCollector(gd);
    const player = new ModStore();
    addTree(col, gd, { start: 54447, nodes: [4739], className }, player);
    const z = calcMinion(gd, { variety: gd.monsterVarieties.get("RaisedZombie")!, level: 40, player, count: 1 });
    return { source: col.reports[0]!.source, increased: z.skills[0]!.hit.types[0]!.increased };
  };

  it("gives Witch minion damage where Sorceress gets only spell damage", () => {
    expect(witchAndSorceress("Witch")).toEqual({ source: "tree:Spell and Minion Damage", increased: 10 });
    expect(witchAndSorceress("Sorceress")).toEqual({ source: "tree:Spell Damage", increased: 0 });
  });

  it("applies what a variant changes besides the text: the node's kind and a granted skill", () => {
    const node = gd.tree.nodes.get(4739)!;
    const view = passiveFor({ ...node, variants: { Witch: { name: "Raw Power", stats: { "minion_damage_+%": 10 }, kind: "notable", grantedSkill: "Metadata/Items/Gems/SkillGemRaiseZombie" } } }, "Witch");
    expect(view).toMatchObject({ id: 4739, name: "Raw Power", kind: "notable", grantedSkill: "Metadata/Items/Gems/SkillGemRaiseZombie" });
    expect(node.kind).toBe("normal"); // the shared node itself is untouched
  });

  it("keeps a class without a variant on the node's own text", () => {
    const col = new StatCollector(gd);
    addTree(col, gd, { start: 54447, nodes: [4739] }, new ModStore());
    expect(col.reports[0]!.source).toBe("tree:Spell Damage");
  });

  it("uses the ascendancy's version of an ascendancy node, by row id or display name", () => {
    const source = (ascendancy: string) => {
      const col = new StatCollector(gd);
      addTree(col, gd, { start: 23710, nodes: [23352], ascendancy }, new ModStore());
      return col.reports[0]!.source;
    };
    // The client keys the swap by the Ascendancy row (Witch3b) and GGG/PoB imports carry the display
    // name, so both resolve. The tree group id (Witch3, which is what the planner stores) does not:
    // Abyssal Lich has no start node of its own and cannot be picked yet, so its swap stays inactive.
    expect(source("Witch3b")).toBe("tree:Rupture the Flesh");
    expect(source("Abyssal Lich")).toBe("tree:Rupture the Flesh");
    expect(source("Witch3")).toBe("tree:Rupture the Soul");
  });
});

describe("tree and items", () => {
  it("checks that allocated nodes connect to the start", () => {
    const start = gd.tree.nodes.get(54447)!;
    const n1 = start.links[0]!;
    const n2 = gd.tree.nodes.get(n1)!.links.find((x) => x !== 54447)!;
    expect(checkTree(gd, { start: 54447, nodes: [n1, n2] }).connected).toBe(true);
    expect(checkTree(gd, { start: 54447, nodes: [n2] })).toMatchObject({ connected: false, orphans: [n2] });
    expect(checkTree(gd, { start: 54447, nodes: [123456789] }).missing).toEqual([123456789]);
  });

  it("sums item mods with chosen rolls and base implicits", () => {
    const base = [...gd.baseItems.values()].find((b) => b.name === "Golden Mantle")!;
    const stats = itemStats(gd, { slot: "Body Armour", baseId: base.id, mods: [{ id: "Strength1", values: [7] }, { id: "MinionDamageJewel" }] });
    expect(stats).toMatchObject({ additional_strength: 7, "minion_damage_+%": 16 });
    expect(Object.keys(stats).length).toBeGreaterThan(2); // implicit resists
  });
});

describe("minion gems with supports", () => {
  const withTypes = GameData.fromDir(join(import.meta.dirname, "../../gamedata/test/fixtures/repoe-mini"), {
    monsterVarieties: JSON.parse(readFileSync(join(import.meta.dirname, "../../gamedata/seed/monster-varieties.json"), "utf8")) as MonsterVariety[],
    displayMinionTypes: { 1: "RaisedZombie", 2: "RaisedSkeletonWarriors" },
  });

  it("reads support stats like support_brutality_physical_damage_+%_final", () => {
    expect(interpretStat("support_brutality_physical_damage_+%_final", 25, { translations: withTypes.translations }).mods[0]).toMatchObject({
      name: "PhysicalDamage",
      type: "MORE",
      value: 25,
    });
  });

  it("Raise Zombie 20 + Brutality: 10 zombies, 25% more physical", () => {
    const col = new StatCollector(withTypes);
    const plain = calcMinionGem(withTypes, col, new ModStore(), { skillId: "RaiseZombiePlayer", level: 20, minionLevel: 40 });
    const brutal = calcMinionGem(withTypes, col, new ModStore(), {
      skillId: "RaiseZombiePlayer",
      level: 20,
      minionLevel: 40,
      supports: [{ skillId: "SupportBrutalityPlayer" }],
    });
    expect(plain.limit).toBe(10);
    expect(plain.minions[0]!.count).toBe(10);
    const a = plain.minions[0]!.skills[0]!.hit;
    const b = brutal.minions[0]!.skills[0]!.hit;
    expect(b.types[0]!.more).toBeCloseTo(1.25);
    expect(b.averageHit).toBeCloseTo(a.averageHit * 1.25);
    // Empowered zombies: the gem's own "[Empowered] Zombies deal X% more damage with Hits".
    const empowered = calcMinionGem(withTypes, col, new ModStore(), { skillId: "RaiseZombiePlayer", level: 20, minionLevel: 40, conditions: ["Empowered"] });
    expect(plain.notCalculated.map((n) => n.stat)).not.toContain("power_charged_zombie_hit_damage_+%_final");
    const more = interpretStat("power_charged_zombie_hit_damage_+%_final", 195, { translations: withTypes.translations }).mods[0]!;
    expect(more).toMatchObject({ name: "Damage", type: "MORE", target: "minion", condition: "Empowered", keywords: ["Hit"] });
    expect(empowered.minions[0]!.skills[0]!.hit.averageHit).toBeGreaterThan(a.averageHit * 2);
  });

  it("takes the minion level from the game's table for the gem level", () => {
    const leveled = GameData.fromDir(join(import.meta.dirname, "../../gamedata/test/fixtures/repoe-mini"), {
      monsterVarieties: JSON.parse(readFileSync(join(import.meta.dirname, "../../gamedata/seed/monster-varieties.json"), "utf8")) as MonsterVariety[],
      displayMinionTypes: { 1: "RaisedZombie" },
      actorLevels: { RaiseZombiePlayer: [1, 3, 6.5] },
    });
    const col = new StatCollector(leveled);
    const at = (input: Partial<Parameters<typeof calcMinionGem>[3]>) =>
      calcMinionGem(leveled, col, new ModStore(), { skillId: "RaiseZombiePlayer", level: 3, ...input });
    expect(at({})).toMatchObject({ minionLevel: 6, minionLevelSource: "game" });
    expect(at({ level: 30 })).toMatchObject({ minionLevel: 6, minionLevelSource: "game" });
    expect(at({ minionLevel: 50 })).toMatchObject({ minionLevel: 50, minionLevelSource: "input" });
    // Without extracted data the level is a guess, and the result says so.
    const plain = calcMinionGem(withTypes, col, new ModStore(), { skillId: "RaiseZombiePlayer", level: 3, playerLevel: 70 });
    expect(plain).toMatchObject({ minionLevel: 70, minionLevelSource: "assumed" });
    expect(at({}).minions[0]!.defence.life).toBeLessThan(at({ minionLevel: 50 }).minions[0]!.defence.life);
  });

  it("command skills: Command stats, cooldown cap, own-damage skill marked unverified", () => {
    const brute = { ...withTypes.monsterVarieties.get("RaisedZombie")!, id: "Brute", name: "Brute", attackTime: 1, skills: ["BoneshatterBruteMinion", "ShatteringRoarSkeletalBruteMinion"] };
    const gdc = GameData.fromDir(join(import.meta.dirname, "../../gamedata/test/fixtures/repoe-mini"), {
      monsterVarieties: [brute],
      cooldowns: { BoneshatterBruteMinion: 4 },
    });
    const player = new ModStore().add(...interpretStat("minion_cooldown_speed_+%", 100).mods, ...interpretStat("minion_commanded_skill_damage_+%", 50).mods);
    const r = calcMinion(gdc, { variety: brute, level: 20, player, count: 1 });
    const [slam, roar] = r.skills;
    expect(slam!.cooldown).toBeCloseTo(2);
    expect(slam!.dps).toBeCloseTo(slam!.hit.averageHit / 2);
    expect(roar!.command).toBe(true);
    // The roar carries its own cold numbers (14-21 at its top row), not the minion's plain hit:
    // with the 50% command bonus that is (14+21)/2 * 1.5.
    expect(roar!.hit.averageHit).toBeCloseTo(((14 + 21) / 2) * 1.5);
    // Computed, but flagged: it does not displace the slam whose damage we scale like the game does.
    expect(roar!.note).toBeTruthy();
    expect(r.best?.skill).toBe(slam!.skill);
  });

  it("counts a utility skill as no damage and never reports an infinite rate", () => {
    // A minion whose kit is a bubble (no damage), a triggered wave (no cast or attack time) and a
    // spell with its own numbers. None of them may borrow the minion's plain hit or divide by zero.
    const trickster = {
      ...withTypes.monsterVarieties.get("RaisedZombie")!,
      id: "Trickster",
      name: "Trickster",
      attackTime: 0,
      skills: ["NoDamageMinionSkill", "NoTimeMinionSkill", "ShatteringRoarSkeletalBruteMinion"],
    };
    const gdc = GameData.fromDir(join(import.meta.dirname, "../../gamedata/test/fixtures/repoe-mini"), { monsterVarieties: [trickster] });
    const r = calcMinion(gdc, { variety: trickster, level: 20, player: new ModStore(), count: 1 });
    const [bubble, wave, roar] = r.skills;
    expect(r.skills.every((s) => Number.isFinite(s.dps) && Number.isFinite(s.totalDps))).toBe(true);
    expect(bubble!.notChecked).toMatch(/deals no damage/);
    expect(wave!.notChecked).toMatch(/no cast or attack time/);
    expect(bubble!.dps).toBe(0);
    expect(wave!.dps).toBe(0);
    // The roar's own cold numbers still give the minion a DPS, and it is the best of what is left.
    expect(roar!.dps).toBeGreaterThan(0);
    expect(r.best?.skill).toBe(roar!.skill);
  });

  it("deal-no-damage flags remove those damage types", () => {
    const s = new ModStore().add(mod({ name: "DealNoElemental", type: "FLAG", value: 1 }));
    const r = calcHit(s, { name: "t", keywords: [], base: { Fire: { min: 10, max: 10 }, Physical: { min: 5, max: 5 } }, baseRate: 1, baseCrit: 0 });
    expect(r.types.map((t) => t.type)).toEqual(["Physical"]);
  });
});

describe("attacks, weapons, conversion, penetration", () => {
  const MACE = "Metadata/Items/Weapons/TwoHandWeapons/TwoHandMaces/FourTwoHandMace1";
  const BOW = "Metadata/Items/Weapons/TwoHandWeapons/Bows/FourBow1";

  it("applies local weapon mods and quality to the weapon only", () => {
    const w = weaponFromItem(gd, {
      baseId: MACE,
      rarity: "Rare",
      quality: 20,
      mods: [
        { id: "LocalIncreasedPhysicalDamagePercent1", values: [40] },
        { id: "LocalAddedPhysicalDamage1", values: [2, 5] },
        { id: "LocalIncreasedAttackSpeed1", values: [5] },
        { id: "Strength1", values: [8] },
      ],
    });
    // (13 + 2) x 1.6 = 24, (18 + 5) x 1.6 = 36.8 -> 37
    expect(w.damage.Physical).toEqual({ min: 24, max: 37 });
    expect(w.attackTime).toBeCloseTo(0.909 / 1.05);
    expect(w.critChance).toBe(5);
    expect(w.globalMods.map((m) => m.name)).toEqual(["Str"]);
  });

  it("Boneshatter 20 uses the gem's 312% attack damage", () => {
    const w = weaponFromItem(gd, { baseId: MACE, rarity: "Normal", mods: [] });
    const hit = attackHit(gd, "BoneshatterPlayer", 20, w);
    expect(hit.base.Physical).toEqual({ min: 13 * 3.12, max: 18 * 3.12 });
    expect(hit.keywords).toContain("Melee");
    expect(hit.keywords).toContain("TwoHandMace");
    const r = calcHit(new ModStore(), hit);
    expect(r.averageHit).toBeCloseTo(15.5 * 3.12);
    expect(r.speed.rate).toBeCloseTo(1 / 0.909);
    // Weapon-scoped stats reach it through the weapon family keywords.
    expect(hit.keywords).toEqual(expect.arrayContaining(["Mace", "TwoHanded"]));
    const maceMod = interpretStat("mace_damage_+%", 50).mods[0]!;
    expect(maceMod).toMatchObject({ name: "Damage", keywords: ["Mace"] });
    expect(calcHit(new ModStore().add(maceMod), hit).averageHit).toBeCloseTo(15.5 * 3.12 * 1.5);
    expect(calcHit(new ModStore().add(interpretStat("bow_damage_+%", 50).mods[0]!), hit).averageHit).toBeCloseTo(15.5 * 3.12);
  });

  it("Lightning Arrow converts 80% of physical to lightning, then lightning mods apply", () => {
    const w = weaponFromItem(gd, { baseId: BOW, rarity: "Normal", mods: [] });
    const col = new StatCollector(gd);
    const store = new ModStore().add(...skillStatMods(gd, col, "LightningArrowPlayer", 20, "gem:Lightning Arrow"));
    store.add(mod({ name: "LightningDamage", type: "INC", value: 100 }), mod({ name: "PhysicalDamage", type: "INC", value: 1000 }));
    const r = calcHit(store, attackHit(gd, "LightningArrowPlayer", 20, w));
    const phys = r.types.find((t) => t.type === "Physical")!;
    const light = r.types.find((t) => t.type === "Lightning")!;
    const baseAvg = ((6 + 9) / 2) * 2.5;
    expect(phys.average).toBeCloseTo(baseAvg * 0.2 * 11);
    expect(light.average).toBeCloseTo(baseAvg * 0.8 * 2);
    expect(r.conversion).toEqual([{ from: "Physical", to: "Lightning", kind: "convert", percent: 80 }]);
  });

  it("gain as extra and penetration", () => {
    const store = new ModStore();
    for (const i of interpretStats({ "non_skill_base_physical_damage_%_to_gain_as_fire": 20, "base_reduce_enemy_fire_resistance_%": 10 }, tr)) store.add(...i.mods);
    const r = calcHit(store, { name: "t", keywords: ["Attack"], base: { Physical: { min: 100, max: 100 } }, baseRate: 1, baseCrit: 0 }, { enemy: { resists: { Fire: 30 }, evasion: 0 } });
    const fire = r.types.find((t) => t.type === "Fire")!;
    expect(fire).toMatchObject({ penetration: 10, resist: 20, convertedMin: 20 });
    expect(fire.average).toBeCloseTo(20 * 0.8);
    expect(r.types.find((t) => t.type === "Physical")!.average).toBe(100);
  });
});

describe("ailments", () => {
  const hit = calcHit(new ModStore(), { name: "t", keywords: ["Attack"], base: { Physical: { min: 100, max: 100 }, Fire: { min: 50, max: 50 } }, baseRate: 2, baseCrit: 0 });
  it("bleed and ignite from their source damage, poison stacks with attack rate", () => {
    const store = new ModStore().add(
      mod({ name: "BleedChance", type: "BASE", value: 50 }),
      mod({ name: "PoisonChance", type: "BASE", value: 100 }),
      mod({ name: "IgniteChance", type: "BASE", value: 25 }),
      mod({ name: "PoisonDamage", type: "INC", value: 50 }),
    );
    const r = Object.fromEntries(calcAilments(store, hit, ["Attack"]).map((a) => [a.ailment, a]));
    expect(r.bleed!.perSecond).toBeCloseTo(15);
    expect(r.bleed!.instances).toBe(1);
    expect(r.ignite!.perSecond).toBeCloseTo(10);
    expect(r.poison!.perSecond).toBeCloseTo(100 * 0.2 * 1.5);
    expect(r.poison!.instances).toBeCloseTo(2 * 1 * 2);
    expect(r.poison!.dps).toBeCloseTo(120);
  });
  it("no chance, no ailment", () => {
    expect(calcAilments(new ModStore(), hit, [])).toEqual([]);
  });
});
