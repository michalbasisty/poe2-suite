import { describe, expect, it } from "vitest";
import {
  advancedAffixes,
  affixState,
  availableMods,
  craftOutcomes,
  findBase,
  groupMods,
  matchMod,
  modIndex,
  modTemplate,
  stateFromParsed,
  type CraftData,
} from "../src/index.ts";

const data: CraftData = {
  version: "test",
  essences: [
    {
      id: "ess",
      name: "Essence of the Test",
      tier: 1,
      perfect: false,
      rarities: ["Rare"],
      byClass: { "Body Armour": { modId: "p2", text: "+(20-30) to maximum Life" } },
    },
  ],
  omens: [{ name: "Omen of Whittling", description: "your next Chaos Orb will remove the lowest level modifier" }],
  bases: [
    { id: "robe", name: "Test Robe", itemClass: "Body Armour", tags: ["armour", "body_armour", "default"] },
    { id: "ring", name: "Test Ring", itemClass: "Ring", tags: ["ring", "default"] },
  ],
  mods: [
    { id: "p1", text: "(10-20)% increased Armour", gen: "prefix", group: "g1", level: 1, stats: [{ id: "armour_%", min: 10, max: 20 }], spawn: [{ tag: "armour", weight: 100 }] },
    { id: "p2", text: "+(20-30) to maximum Life", gen: "prefix", group: "g2", level: 60, stats: [{ id: "life", min: 20, max: 30 }], spawn: [{ tag: "armour", weight: 100 }] },
    { id: "s1", text: "+(5-10)% to Fire Resistance", gen: "suffix", group: "g3", level: 1, stats: [{ id: "fire", min: 5, max: 10 }], spawn: [{ tag: "armour", weight: 50 }] },
    { id: "s2", text: "+(5-10)% to Cold Resistance", gen: "suffix", group: "g4", level: 1, stats: [{ id: "cold", min: 5, max: 10 }], spawn: [{ tag: "ring", weight: 100 }] },
  ],
};

const robe = data.bases[0]!;
const index = modIndex(data);

describe("crafting outcomes", () => {
  it("normalises roll ranges and matches copied lines to mods", () => {
    expect(modTemplate("(20-30)% increased Armour")).toBe(modTemplate("27% increased Armour"));
    const matched = matchMod(index, "27% increased Armour", 80);
    expect(matched?.id).toBe("p1");
    // Matching identifies the line even when its only tier is above the item level (availability is
    // checked separately when listing outcomes).
    expect(matchMod(index, "+25 to maximum Life", 10)?.id).toBe("p2");
  });

  it("counts open affixes and ignores implicit lines", () => {
    const state = stateFromParsed(data, {
      baseType: "Test Robe",
      rarity: "Rare",
      itemLevel: 80,
      mods: [
        { text: "27% increased Armour", source: "explicit" },
        { text: "Adds 1 to 4 Physical Damage to Attacks", source: "implicit" },
      ],
    });
    expect(state).toBeDefined();
    expect(affixState(state!)).toMatchObject({ prefixes: 1, suffixes: 0, openPrefixes: 2, openSuffixes: 3, unmatched: 0 });
  });

  it("offers only mods that can roll on the base and above the taken groups", () => {
    const state = stateFromParsed(data, {
      baseType: "Test Robe",
      rarity: "Rare",
      itemLevel: 80,
      mods: [{ text: "27% increased Armour", source: "explicit" }],
    })!;
    const prefixes = availableMods(data, robe, state, "prefix");
    expect(prefixes.map((p) => p.mod.id)).toEqual(["p2"]); // p1's group is already on the item
    expect(availableMods(data, robe, state, "suffix").map((p) => p.mod.id)).toEqual(["s1"]);
  });

  it("shows Exalted chances with a 50/50 prefix/suffix split when both are open", () => {
    const state = stateFromParsed(data, {
      baseType: "Test Robe",
      rarity: "Rare",
      itemLevel: 80,
      mods: [{ text: "27% increased Armour", source: "explicit" }],
    })!;
    const exalted = craftOutcomes(data, robe, state).find((o) => o.id === "exalted")!;
    // One open prefix (p2) and one open suffix (s1): the game picks the side first, then the mod.
    expect(exalted.adds?.map((a) => [a.mod.id, Math.round(a.chance)])).toEqual([
      ["p2", 50],
      ["s1", 50],
    ]);
  });

  it("splits within a pool by weight", () => {
    const withRival: CraftData = {
      ...data,
      mods: [...data.mods, { id: "p3", text: "+(15-25) to maximum Mana", gen: "prefix", group: "g5", level: 1, stats: [{ id: "mana", min: 15, max: 25 }], spawn: [{ tag: "armour", weight: 100 }] }],
    };
    const state = stateFromParsed(withRival, { baseType: "Test Robe", rarity: "Rare", itemLevel: 80, mods: [] })!;
    const exalted = craftOutcomes(withRival, robe, state).find((o) => o.id === "exalted")!;
    const byId = Object.fromEntries((exalted.adds ?? []).map((a) => [a.mod.id, Math.round(a.chance)]));
    expect(byId).toMatchObject({ p1: 17, p2: 17, p3: 17, s1: 50 });
  });

  it("respects item level and full affix slots", () => {
    const low = stateFromParsed(data, { baseType: "Test Robe", rarity: "Rare", itemLevel: 10, mods: [] })!;
    expect(availableMods(data, robe, low, "prefix").map((p) => p.mod.id)).toEqual(["p1"]);

    const magicFull = stateFromParsed(data, {
      baseType: "Test Robe",
      rarity: "Magic",
      itemLevel: 80,
      mods: [
        { text: "27% increased Armour", source: "explicit" },
        { text: "+8% to Fire Resistance", source: "explicit" },
      ],
    })!;
    expect(craftOutcomes(data, robe, magicFull).some((o) => o.id === "augmentation")).toBe(false);
    // A full Magic item can still be Regaled: the Rare it becomes has room, so the remaining life
    // prefix must be offered (the capacity that matters is the item's after the currency).
    const regal = craftOutcomes(data, robe, magicFull).find((o) => o.id === "regal");
    expect(regal?.adds?.map((a) => a.mod.id)).toContain("p2");
  });

  it("offers Transmutation on a Normal item, which has no affix slots of its own", () => {
    const normal = stateFromParsed(data, { baseType: "Test Robe", rarity: "Normal", itemLevel: 80, mods: [] })!;
    const outcomes = craftOutcomes(data, robe, normal);
    const transmute = outcomes.find((o) => o.id === "transmutation");
    expect(transmute).toBeDefined();
    // Magic holds one prefix and one suffix: every candidate is a real outcome, summing to 100%.
    expect(transmute!.adds!.reduce((a, c) => a + c.chance, 0)).toBeCloseTo(100);
  });

  it("reads affix sides from advanced-copy headers", () => {
    const raw = [
      "Item Class: Body Armours",
      "Rarity: Rare",
      "Doom Shell",
      "Test Robe",
      "--------",
      "Item Level: 80",
      "--------",
      '{ Prefix Modifier "Healthy" (Tier: 3) - Life }',
      "+87 to maximum Life",
      '{ Suffix Modifier "of the Cheetah" (Tier: 2) - Speed }',
      "25% increased Movement Speed",
    ].join("\n");
    const sides = advancedAffixes(raw);
    expect(sides.get(modTemplate("+87 to maximum Life"))).toBe("prefix");
    expect(sides.get(modTemplate("25% increased Movement Speed"))).toBe("suffix");
    const state = stateFromParsed(data, { baseType: "Test Robe", rarity: "Rare", itemLevel: 80, mods: [{ text: "+87 to maximum Life", source: "explicit" }] }, raw)!;
    expect(state.mods[0]!.gen).toBe("prefix");
  });

  it("finds bases by name, including Superior", () => {
    expect(findBase(data, "Superior Test Robe")?.id).toBe("robe");
    expect(findBase(data, "Test Ring")?.id).toBe("ring");
  });

  it("warns when a copied line could not be matched", () => {
    const state = stateFromParsed(data, {
      baseType: "Test Robe",
      rarity: "Rare",
      itemLevel: 80,
      mods: [{ text: "Some brand new mod nobody has seen", source: "explicit" }],
    })!;
    expect(craftOutcomes(data, robe, state)[0]!.note).toMatch(/did not match/);
  });

  it("groups tiers of one affix into a single chance", () => {
    const withTier: CraftData = { ...data, mods: [...data.mods, { ...data.mods[0]!, id: "p1b", text: "(21-30)% increased Armour", level: 30 }] };
    const state = stateFromParsed(withTier, { baseType: "Test Robe", rarity: "Rare", itemLevel: 80, mods: [] })!;
    const grouped = groupMods(availableMods(withTier, robe, state, "prefix")).find((g) => g.group === "g1")!;
    expect(grouped.tiers).toBe(2);
    expect(grouped.chance).toBeGreaterThan(50);
    expect(grouped.tier.id).toBe("p1b"); // the highest tier is shown
  });

  it("lists essences that guarantee a modifier for the item class", () => {
    const state = stateFromParsed(data, { baseType: "Test Robe", rarity: "Rare", itemLevel: 80, mods: [] })!;
    const essence = craftOutcomes(data, robe, state).find((o) => o.id === "essence")!;
    expect(essence.essences).toEqual([{ name: "Essence of the Test", text: "+(20-30) to maximum Life", tier: 1, perfect: false, description: undefined }]);
    // The same essence says it augments a Rare item, so a Magic item must not offer it.
    const magic = stateFromParsed(data, { baseType: "Test Robe", rarity: "Magic", itemLevel: 80, mods: [] })!;
    expect(craftOutcomes(data, robe, magic).some((o) => o.id === "essence")).toBe(false);
    const ring = stateFromParsed(data, { baseType: "Test Ring", rarity: "Rare", itemLevel: 80, mods: [] })!;
    expect(craftOutcomes(data, data.bases[1]!, ring).some((o) => o.id === "essence")).toBe(false);
  });

  it("attaches omens that name the currency in their own text", () => {
    const state = stateFromParsed(data, { baseType: "Test Robe", rarity: "Rare", itemLevel: 80, mods: [{ text: "27% increased Armour", source: "explicit" }] })!;
    const chaos = craftOutcomes(data, robe, state).find((o) => o.id === "chaos")!;
    expect(chaos.omens?.map((o) => o.name)).toEqual(["Omen of Whittling"]);
    const exalted = craftOutcomes(data, robe, state).find((o) => o.id === "exalted")!;
    expect(exalted.omens).toBeUndefined();
  });

  it("offers Vaal corrupted implicits regardless of the affix slots", () => {
    const withCorruption: CraftData = {
      ...data,
      mods: [...data.mods, { id: "c1", text: "(15-25)% increased Armour", gen: "corrupted", group: "g1", level: 1, stats: [{ id: "armour_%", min: 15, max: 25 }], spawn: [{ tag: "armour", weight: 1 }] }],
    };
    const state = stateFromParsed(withCorruption, { baseType: "Test Robe", rarity: "Rare", itemLevel: 80, mods: [] })!;
    const vaal = craftOutcomes(withCorruption, robe, state).find((o) => o.id === "vaal")!;
    expect(vaal.adds?.map((a) => a.mod.id)).toEqual(["c1"]);
  });
});
