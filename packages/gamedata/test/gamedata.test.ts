import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GameData, stripMarkup } from "../src/index.ts";

const gd = GameData.fromDir(join(import.meta.dirname, "fixtures", "repoe-mini"));

describe("GameData from a RePoE export", () => {
  it("loads every table", () => {
    expect(gd.version).toBe("0.5.5.10-mini");
    expect(gd.classes.get("Witch")?.int).toBeGreaterThan(0);
    expect(gd.monsterLevel(65).physicalDamage).toBeCloseTo(212.36, 1);
    expect(gd.monsterLevel(500).level).toBe(100);
    expect(gd.baseItemsByName.get("Rattling Sceptre")?.grantsSkills).toContain("Metadata/Items/Gems/SkillGemSkeletalWarriorWeaponSkill");
    expect(gd.gemsByName.get("Raise Zombie")?.skills).toEqual(["RaiseZombiePlayer"]);
  });

  it("merges skill stats per level", () => {
    const fb = gd.skills.get("FireballPlayer")!;
    expect(fb.castTime).toBe(1.2);
    expect(fb.statSets[0]!.critChance).toBe(7);
    const l10 = fb.statSets[0]!.levels.get(10)!;
    expect(l10.stats).toMatchObject({ spell_minimum_base_fire_damage: 59, spell_maximum_base_fire_damage: 88, base_is_projectile: 1 });
    expect(gd.skills.get("RaiseZombiePlayer")!.statSets[0]!.levels.get(20)!.stats).toMatchObject({
      base_number_of_zombies_allowed: 10,
      "power_charged_zombie_hit_damage_+%_final": 253,
    });
  });

  it("builds the tree graph with links both ways", () => {
    const swarm = [...gd.tree.nodes.values()].find((n) => n.name === "Deadly Swarm")!;
    expect(swarm.kind).toBe("notable");
    expect(swarm.stats).toEqual({ "minion_critical_strike_chance_+%": 20, "minion_damage_+%": 15 });
    const start = gd.tree.nodes.get(54447)!;
    expect(start.kind).toBe("classStart");
    for (const n of start.links) expect(gd.tree.nodes.get(n)?.links).toContain(54447);
  });

  it("describes stats the way the game does", () => {
    expect(gd.translations.describe({ "minion_damage_+%": 15 })).toEqual(["Minions deal 15% increased Damage"]);
    expect(gd.translations.describe({ "minion_damage_+%": -15 })).toEqual(["Minions deal 15% reduced Damage"]);
    expect(gd.translations.describe({ attack_minimum_added_physical_damage: 3, attack_maximum_added_physical_damage: 7 })).toEqual([
      "Adds 3 to 7 Physical Damage to Attacks",
    ]);
    expect(gd.translations.describe({ "base_fire_damage_resistance_%": 30 })).toEqual(["+30% to Fire Resistance"]);
    expect(gd.translations.displayValue("additional_base_critical_strike_chance", 150)).toBe(1.5);
  });

  it("reads the wording to tell increased, more and flat apart", () => {
    expect(gd.translations.wording("base_critical_strike_multiplier_+")).toBe("increased");
    expect(gd.translations.wording("active_skill_attack_speed_+%_final")).toBe("more");
    expect(gd.translations.wording("additional_strength")).toBe("flat");
  });

  it("strips keyword markup", () => {
    expect(stripMarkup("[Minion|Minions] deal [Fire] Damage")).toBe("Minions deal Fire Damage");
  });
});
