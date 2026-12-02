import { describe, expect, it } from "vitest";
import { itemFromText, StatMatcher } from "../src/index.ts";
import { gd, resolver } from "./helpers.ts";

const mods = (text: string) => itemFromText(resolver, text).item?.mods.map((m) => `${m.id} ${m.values?.join("/")} ${m.kind}`);

describe("reading item text with the game's stat descriptions", () => {
  const sm = new StatMatcher(gd.translations.list);

  it("gives every reading, with raw values", () => {
    expect(sm.readings("+87 to maximum Life").map((r) => r.values)).toEqual([{ base_maximum_life: 87 }]);
    // Local and global stats share wording; both readings come back and the mod table decides.
    expect(sm.readings("Adds 5 to 10 Physical Damage").map((r) => Object.keys(r.values))).toContainEqual([
      "local_minimum_added_physical_damage",
      "local_maximum_added_physical_damage",
    ]);
    // "reduced" is the negated variant.
    expect(sm.readings("15% reduced Attack Speed").map((r) => Object.values(r.values)[0])).toContain(-15);
    expect(sm.readings("Minions deal 15% increased Damage")[0]?.values).toEqual({ "minion_damage_+%": 15 });
    expect(sm.readings("Some brand new mod nobody has seen")).toEqual([]);
  });

  it("carries the trade ids, for the price checker", () => {
    expect(sm.readings("+87 to maximum Life")[0]?.tradeIds).toContain("explicit.stat_3299347043");
  });
});

describe("item text to mod ids", () => {
  it("matches a rare's lines to mods that can roll on the base", () => {
    const out = itemFromText(
      resolver,
      `Item Class: Two Hand Maces
Rarity: Rare
Brute Bash
Temple Maul
--------
Item Level: 80
--------
Adds 20 to 35 Physical Damage
120% increased Physical Damage
+150 to Accuracy Rating
15% increased Attack Speed
Some brand new mod nobody has seen`,
    );
    expect(out.item?.baseId).toMatch(/TwoHandMaces/);
    expect(out.item?.mods.map((m) => m.id).sort()).toEqual(
      ["LocalAddedPhysicalDamageTwoHand6", "LocalIncreasedAccuracy5", "LocalIncreasedAttackSpeed4", "LocalIncreasedPhysicalDamagePercent5"].sort(),
    );
    expect(out.item?.mods.find((m) => m.id === "LocalAddedPhysicalDamageTwoHand6")?.values).toEqual([20, 35]);
    expect(out.unreadLines.map((l) => l.text)).toEqual(["Some brand new mod nobody has seen"]);
    expect(out.item?.itemLevel).toBe(80);
  });

  it("splits a line that two mods add up to (hybrid + plain)", () => {
    const out = itemFromText(
      resolver,
      `Item Class: Body Armours
Rarity: Rare
Doom Shell
Expert Hexer's Robe
--------
Item Level: 80
--------
+100 to maximum Energy Shield
80% increased Energy Shield`,
    );
    const ms = out.item!.mods;
    expect(ms).toHaveLength(3);
    const hybrid = ms.find((m) => m.id.startsWith("LocalIncreasedEnergyShieldAndBase"))!;
    const flat = ms.find((m) => m.id.startsWith("LocalIncreasedEnergyShield") && !m.id.includes("Percent") && m !== hybrid)!;
    const pct = ms.find((m) => m.id.startsWith("LocalIncreasedEnergyShieldPercent"))!;
    // Values add back up to the lines.
    expect(hybrid.values![0]! + pct.values![0]!).toBe(80);
    expect(hybrid.values![1]! + flat.values![0]!).toBe(100);
    expect(out.warnings.join(" ")).toMatch(/estimate/);
    expect(out.item?.extraStats).toBeUndefined();
  });

  it("uses the advanced copy's headers to pin each mod", () => {
    expect(
      mods(`Item Class: Boots
Rarity: Rare
Gale Stride
Silk Slippers
--------
Item Level: 81
--------
{ Prefix Modifier "Healthy" (Tier: 4) — Life }
+87(80-89) to maximum Life
{ Suffix Modifier "of the Cheetah" (Tier: 2) — Speed }
25(25-29)% increased Movement Speed`),
    ).toEqual(["IncreasedLife7 87 explicit", "MovementVelocity4 25 explicit"]);
  });

  it("finds unique mods by their text, and the base's implicit", () => {
    const out = itemFromText(
      resolver,
      `Item Class: Rings
Rarity: Unique
Blackheart
Iron Ring
--------
Item Level: 45
--------
Adds 1 to 4 Physical Damage to Attacks (implicit)
--------
+20 to maximum Life
+20% to Chaos Resistance
--------
Fear not the void that consumes.
--------
Corrupted`,
    );
    expect(out.item?.mods.map((m) => `${m.id} ${m.kind}`)).toEqual([
      "RingImplicitPhysicalDamage1 implicit",
      "UniqueIncreasedLife8 explicit",
      "UniqueChaosResist1 explicit",
    ]);
    expect(out.item).toMatchObject({ rarity: "Unique", uniqueName: "Blackheart", corrupted: true });
  });

  it("keeps stats it can't tie to a mod as raw stats, and says so", () => {
    const out = itemFromText(
      resolver,
      `Item Class: Body Armours
Rarity: Rare
Doom Shell
Expert Hexer's Robe
--------
Item Level: 80
--------
-10% to Cold Resistance`,
    );
    expect(out.item?.extraStats).toEqual({ "base_cold_damage_resistance_%": -10 });
    expect(out.modlessLines.map((l) => l.text)).toEqual(["-10% to Cold Resistance"]);
  });

  it("finds the base inside a magic item's name", () => {
    expect(resolver.findBase("Healthy Temple Maul of Rage")?.name).toBe("Temple Maul");
  });
});
