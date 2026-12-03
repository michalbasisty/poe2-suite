import { describe, expect, it } from "vitest";
import { coverage, interpretStat, isUnmodelled } from "../src/stats.ts";

const one = (id: string, value = 10) => interpretStat(id, value).mods[0];

describe("stat interpreter fallbacks (live items, 0.5.5.10)", () => {
  it("peels qualifiers without losing the real stem", () => {
    expect(one("you_and_allies_in_presence_attack_speed_+%")).toMatchObject({ name: "Speed", keywords: ["Attack", "Presence"] });
    expect(one("local_socketed_support_gem_level_+", 2)).toMatchObject({ name: "GemLevel", keywords: expect.arrayContaining(["Support", "Local", "Socketed"]) });
    expect(one("chance_to_poison_on_hit_with_attacks_%")).toMatchObject({ name: "PoisonChance", keywords: ["Attack"] });
  });

  it("treats permyriad as one hundredth of a percent", () => {
    expect(one("base_life_leech_from_physical_attack_damage_permyriad", 50)).toMatchObject({ name: "LifeLeech", value: 0.5 });
    // A condition after the unit survives.
    const cond = one("base_life_leech_from_physical_attack_damage_permyriad_vs_bleeding_enemies", 50);
    expect(cond).toMatchObject({ name: "LifeLeech", condition: "vs_bleeding_enemies" });
  });

  it("reads on/off stats as flags", () => {
    expect(one("base_cannot_be_stunned", 1)).toMatchObject({ name: "CannotBeStunned", type: "FLAG" });
    expect(one("always_crit", 1)).toMatchObject({ name: "AlwaysCrit", type: "FLAG" });
    expect(one("unaffected_by_shock", 1)).toMatchObject({ name: "UnaffectedByShock", type: "FLAG" });
  });

  it("keeps the curse in a curse-on-hit stat as a keyword", () => {
    expect(one("curse_on_hit_%_temporal_chains", 5)).toMatchObject({ name: "CurseOnHitChance", keywords: ["Temporal", "Chains"] });
  });

  it("reads thorns variants", () => {
    expect(one("minimum_lightning_damage_to_return_to_melee_attacker", 3)).toMatchObject({ name: "ThornsLightningMin", keywords: ["Thorns"] });
  });

  it("ignores item plumbing instead of reporting it unknown", () => {
    expect(interpretStat("local_display_socketed_gems_get_blind_level", 1).status).toBe("ignored");
    expect(interpretStat("veiled_mod_seed", 1).status).toBe("ignored");
    expect(interpretStat("local_jewel_effect_base_radius", 1).status).toBe("ignored");
  });

  it("reads a trailing condition as the condition", () => {
    expect(one("life_gained_on_attack_hit_if_crit_recently", 5)).toMatchObject({ name: "LifeOnHit", condition: "if_crit_recently" });
    expect(one("attack_minimum_added_melee_lightning_damage_while_unarmed", 3)).toMatchObject({ name: "LightningMin", condition: "while_unarmed" });
  });

  it("ignores the bare level stat and keeps coverage honest", () => {
    expect(interpretStat("level", 20).status).toBe("ignored");
    expect(interpretStat("some_made_up_stat_+%", 1).status).toBe("ok");
    expect(isUnmodelled(interpretStat("some_made_up_stat_+%", 1))).toBe(true);
  });

  it("names a stat it cannot model and reports it as unmodelled", () => {
    expect(interpretStat("some_made_up_stat_+%", 1).mods[0]?.name).toMatch(/^Unmodelled/);
    expect(isUnmodelled(interpretStat("some_made_up_stat_+%", 1))).toBe(true);
  });

  it("counts ignored stats outside the coverage denominator and shows unmodelled ones", () => {
    const c = coverage(new Map([["base_maximum_life", 3], ["veiled_mod_seed", 5], ["some_made_up_stat_+%", 1]]));
    expect(c.uses).toBe(4);
    expect(c.usesCovered).toBe(4);
    expect(c.unmodelled).toBe(1);
  });

  it("does not report skill values the calc reads as not calculated", () => {
    // spellHit reads these as the skill's base damage.
    for (const id of ["spell_minimum_base_fire_damage", "spell_maximum_base_fire_damage"]) {
      const r = interpretStat(id, 10, { skill: true });
      expect(r.status).toBe("ok");
      expect(r.mods).toEqual([]);
    }
  });

  it("calls a skill's 0/1 switches metadata, and only inside a skill's stat set", () => {
    expect(interpretStat("can_perform_skill_while_moving", 1, { skill: true }).status).toBe("metadata");
    // The same id outside a skill is still reported, not hidden.
    expect(isUnmodelled(interpretStat("can_perform_skill_while_moving", 1))).toBe(true);
    // A skill stat with a real magnitude is not a switch.
    expect(isUnmodelled(interpretStat("active_skill_base_area_of_effect_radius", 25, { skill: true }))).toBe(true);
  });
});
