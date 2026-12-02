import { describe, expect, it } from "vitest";
import { fetchGggCharacter, importGggCharacter, resolveClass } from "../src/index.ts";
import { gd, resolver } from "./helpers.ts";

// Shaped like GGG's character API response, as PathOfBuilding-PoE2's ImportTab reads it.
const CHARACTER = {
  character: {
    name: "ZombieWitch",
    class: "Infernalist",
    level: 88,
    league: "Standard",
    equipment: [
      {
        inventoryId: "Weapon",
        frameType: 2,
        name: "Brute Bash",
        typeLine: "Temple Maul",
        baseType: "Temple Maul",
        ilvl: 80,
        properties: [{ name: "[Quality]", values: [["+20%", 1]] }],
        runeMods: ["+12% to [Resistances|Fire Resistance]"],
        explicitMods: ["Adds 20 to 35 [Physical] Damage", "120% increased [Physical] Damage", { description: "+150 to [Accuracy|Accuracy] Rating", flags: { fractured: true } }],
        socketedItems: [{ typeLine: "Desert Rune", baseType: "Desert Rune" }],
      },
      { inventoryId: "Ring", frameType: 3, name: "Blackheart", typeLine: "Iron Ring", implicitMods: ["Adds 1 to 4 Physical Damage to Attacks"], explicitMods: ["+20 to maximum Life", "+20% to Chaos Resistance"], corrupted: true },
      { inventoryId: "MainInventory", frameType: 0, name: "", typeLine: "Iron Ring" },
    ],
    jewels: [{ inventoryId: "PassiveJewels", x: 0, frameType: 1, name: "", typeLine: "Healthy Ruby", explicitMods: [] }],
    skills: [
      {
        typeLine: "Raise Zombie",
        properties: [{ name: "Level", values: [["20", 0]] }, { name: "Quality", values: [["+10%", 1]] }],
        socketedItems: [{ typeLine: "Brutality I", support: true, properties: [{ name: "Level", values: [["1", 0]] }] }, { typeLine: "Made Up Support", support: true }],
      },
    ],
    passives: {
      hashes: [54447, 32699, 1826],
      specialisations: { set1: [9485], set2: [] },
      skill_overrides: { "1826": { name: "Dexterity", stats: ["+5 to Dexterity"] } },
      jewel_data: {},
      quest_stats: [],
    },
  },
};

describe("GGG character import", () => {
  it("reads class, tree, items and skills", () => {
    const { build, warnings } = importGggCharacter(gd, resolver, CHARACTER, { jewelSlots: [17788] });
    expect(build).toMatchObject({ className: "Witch", ascendancy: "Infernalist", level: 88, name: "ZombieWitch" });
    expect(build.tree.nodes).toEqual([54447, 32699, 1826, 9485]);
    expect(build.tree.weaponSet1).toEqual([9485]);
    expect(build.tree.choices).toEqual({ 1826: 2 });

    const weapon = build.items["Weapon 1"]!;
    expect(weapon.mods.map((m) => `${m.id} ${m.kind}`).sort()).toEqual(
      ["FireResist2 rune", "LocalAddedPhysicalDamageTwoHand6 explicit", "LocalIncreasedAccuracy5 fractured", "LocalIncreasedPhysicalDamagePercent5 explicit"].sort(),
    );
    expect(weapon).toMatchObject({ quality: 20, itemLevel: 80, socketed: ["Metadata/Items/SoulCores/RuneFire"] });
    expect(build.items["Ring 1"]).toMatchObject({ rarity: "Unique", uniqueName: "Blackheart", corrupted: true });
    expect(Object.keys(build.items)).not.toContain("MainInventory");
    expect(build.tree.jewels).toEqual({ 17788: "Jewel 17788" });

    expect(build.skills).toEqual([
      { active: { skillId: "RaiseZombiePlayer", level: 20, quality: 10 }, supports: [{ skillId: "SupportBrutalityPlayer", level: 1 }], source: "gem" },
    ]);
    expect(warnings.join("\n")).toMatch(/Made Up Support/);
  });

  it("knows ascendancies by name and by internal id", () => {
    expect(resolveClass(gd, "Witch2")).toEqual({ className: "Witch", ascendancy: "Blood Mage" });
    expect(resolveClass(gd, "Witch")).toEqual({ className: "Witch" });
  });

  it("uses the tree's jewel slot order when game data has it", () => {
    const tree = gd.tree as { jewelSlots?: number[] };
    tree.jewelSlots = [17788];
    try {
      const { build, warnings } = importGggCharacter(gd, resolver, CHARACTER);
      expect(build.tree.jewels).toEqual({ 17788: "Jewel 17788" });
      expect(warnings.join("\n")).not.toMatch(/guessed/);
    } finally {
      delete tree.jewelSlots;
    }
  });

  it("warns when jewel sockets are guessed", () => {
    expect(importGggCharacter(gd, resolver, CHARACTER).warnings.join("\n")).toMatch(/guessed socket order/);
  });

  it("fetches both public character endpoints", async () => {
    const urls: string[] = [];
    const fake = (async (url: string) => {
      urls.push(url);
      const body = url.includes("get-items") ? { character: { class: "Witch", level: 3 }, items: [{ inventoryId: "Helm" }, { inventoryId: "Skills", frameType: 4 }] } : { hashes: [1] };
      return new Response(JSON.stringify(body));
    }) as typeof fetch;
    const json = await fetchGggCharacter("acc#1234", "Char", fake);
    expect(urls[0]).toContain("realm=poe2");
    expect(urls[0]).toContain("accountName=acc%231234");
    expect(json.character.equipment).toHaveLength(1);
    expect(json.character.skills).toHaveLength(1);
    expect(json.character.passives.hashes).toEqual([1]);
  });
});
