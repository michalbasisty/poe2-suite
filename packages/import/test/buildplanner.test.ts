import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { GameData } from "@poe2/gamedata";
import { importBuildPlanner } from "../src/index.ts";

const gd = GameData.fromDir(join(import.meta.dirname, "../../gamedata/test/fixtures/repoe-mini"));

/** The shape poe.ninja's "Export Build Planner file" produces. */
const file = (passives: string[], skills: { id: string; support_skills?: { id: string }[] }[] = []) =>
  JSON.stringify({ name: "Stary", author: "poe.ninja", ascendancy: "Witch3", passives: passives.map((id) => ({ id })), skills });

describe("GGG build planner import", () => {
  it("maps node ids to the tree and gems to the skills they grant", () => {
    const { build, warnings } = importBuildPlanner(gd, file(["AscendancyWitch3Notable9", "energy_shield14"], [{ id: "Metadata/Items/Gems/SkillGemRaiseZombie" }]));
    expect(build.className).toBe("Witch");
    expect(build.ascendancy).toBe("Witch3");
    expect(build.tree.nodes).toEqual(expect.arrayContaining([59, 30346]));
    expect(build.skills[0]?.active.skillId).toBe("RaiseZombiePlayer");
    // The format carries neither items nor a level, and says so rather than pretending.
    expect(warnings.join(" ")).toMatch(/no items and no character level/);
  });

  it("says which nodes of the file are not in this game data", () => {
    const { warnings } = importBuildPlanner(gd, file(["AscendancyWitch3Notable9", "not_a_node", "also_not_a_node"]));
    expect(warnings.join(" ")).toMatch(/2 node\(s\) in the file are not in this game data's tree/);
  });

  it("refuses a file that has no passives at all", () => {
    expect(() => importBuildPlanner(gd, JSON.stringify({ name: "x" }))).toThrow(/no passives/);
  });
});
