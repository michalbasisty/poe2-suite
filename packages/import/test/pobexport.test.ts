import { describe, expect, it } from "vitest";
import { emptyBuild, type Build } from "@poe2/engine";
import { buildPobXml, decodePobCode, exportPob, importPob, pobItemText, pobModText } from "../src/index.ts";
import { gd, resolver } from "./helpers.ts";

const data = {
  base: (id: string) => gd.baseItems.get(id),
  mod: (id: string) => gd.mods.get(id),
  rune: (id: string) => gd.baseItems.get(id),
};

/** A build that uses only things the mini game data has, so the round trip can be exact. */
function sampleBuild(): Build {
  const base = [...gd.baseItems.values()].find((b) => b.itemClass === "Body Armour");
  const mod = [...gd.mods.values()].find((m) => m.domain === "item" && /to maximum Life/.test(m.text) && m.stats.length === 1);
  if (!base || !mod) throw new Error("fixture game data is missing a body armour or a life mod");
  return {
    ...emptyBuild(gd.version, "Witch"),
    name: "Round trip",
    level: 92,
    ascendancy: "Witch3",
    tree: { nodes: [54447, 1826], weaponSet1: [1826], choices: { 54447: 2 } },
    items: {
      "Body Armour": {
        baseId: base.id,
        rarity: "Rare",
        name: "Round Trip",
        itemLevel: 80,
        mods: [{ id: mod.id, values: [mod.stats[0]!.max] }],
        socketed: ["Metadata/Items/SoulCores/RuneFire"],
      },
    },
    skills: [
      {
        active: { skillId: "FireballPlayer", level: 20, quality: 10 },
        supports: [{ skillId: "SupportBrutalityPlayer", level: 5 }],
        includeInTotal: true,
      },
    ],
    mainSkill: 0,
    config: { conditions: [], enemy: { level: 84, resists: { Fire: -5 }, evasion: 0, armour: 0 }, counters: {} },
  };
}

describe("Path of Building export", () => {
  it("fills a mod's range at the rolled value", () => {
    expect(pobModText({ text: "Adds (18-24) to (32-38) Physical Damage" }, [20, 35])).toBe("Adds 20 to 35 Physical Damage");
    // Without a value the top of the range is used.
    expect(pobModText({ text: "+(10-19) to maximum Life" })).toBe("+19 to maximum Life");
  });

  it("writes an item as the text block PoB reads", () => {
    const build = sampleBuild();
    const item = build.items["Body Armour"]!;
    const text = pobItemText(item, data);
    const [rarity, name, base] = text.split("\n");
    expect(rarity).toBe("Rarity: RARE");
    expect(name).toBe("Round Trip");
    expect(base).toBe(data.base(item.baseId)!.name);
    expect(text).toMatch(/Item Level: 80/);
  });

  it("produces a PoB code that our own importer reads back as the same build", async () => {
    const build = sampleBuild();
    const code = await exportPob(build, data);
    expect(code.length).toBeGreaterThan(40);
    expect(await decodePobCode(code)).toContain("<PathOfBuilding2>");

    const back = (await importPob(gd, resolver, code)).build;
    expect(back.className).toBe("Witch");
    expect(back.level).toBe(92);
    expect(back.ascendancy).toBe("Witch3");
    expect([...back.tree.nodes].sort((a, b) => a - b)).toEqual([1826, 54447]);
    expect(back.tree.weaponSet1).toEqual([1826]);
    expect(back.tree.choices?.[54447]).toBe(2);
    expect(back.skills[0]?.active).toMatchObject({ skillId: "FireballPlayer", level: 20, quality: 10 });
    expect(back.skills[0]?.supports[0]).toMatchObject({ skillId: "SupportBrutalityPlayer", level: 5 });
    expect(back.skills[0]?.includeInTotal).toBe(true);
    expect(back.config.enemy.level).toBe(84);
    expect(back.config.enemy.resists.Fire).toBe(-5);

    const original = build.items["Body Armour"]!;
    const item = back.items["Body Armour"];
    expect(item?.baseId).toBe(original.baseId);
    expect(item?.mods.map((m) => m.id)).toContain(original.mods[0]!.id);
    expect(item?.socketed).toEqual(["Metadata/Items/SoulCores/RuneFire"]);
  });

  it("keeps a rare item that has no name of its own", async () => {
    // PoB reads two header lines for a rare (name, base). With only the base written, the reader took
    // "Item Level: 80" as the base and dropped the whole item.
    const build = sampleBuild();
    const armour = build.items["Body Armour"]!;
    const unnamed: Build = { ...build, items: { ...build.items, "Body Armour": { ...armour, name: undefined } } };
    const text = pobItemText(unnamed.items["Body Armour"]!, data);
    const [rarity, first, second] = text.split("\n");
    expect(rarity).toBe("Rarity: RARE");
    expect(first).toBe(data.base(armour.baseId)!.name);
    expect(second).toBe(data.base(armour.baseId)!.name);

    const code = await exportPob(unnamed, data);
    const back = (await importPob(gd, resolver, code)).build;
    expect(back.items["Body Armour"]?.baseId).toBe(armour.baseId);
    expect(back.items["Body Armour"]?.mods.map((m) => m.id)).toContain(armour.mods[0]!.id);
  });

  it("keeps the ascendancy as a name when game data can resolve it", async () => {
    const build = { ...sampleBuild(), ascendancy: "Witch3" };
    const withNames = { ...data, ascendancyName: (id: string) => (id === "Witch3" ? "Infernalist" : undefined) };
    expect(buildPobXml(build, withNames)).toContain('ascendClassName="Infernalist"');
  });
});
