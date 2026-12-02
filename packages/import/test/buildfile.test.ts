import { emptyBuild } from "@poe2/engine";
import { describe, expect, it } from "vitest";
import { BuildFileError, decodeShareCode, encodeShareCode, readBuildFile, SHARE_CODE_PREFIX, writeBuildFile } from "../src/index.ts";

function sample() {
  const b = emptyBuild("0.5.5.10", "Witch");
  b.name = "Zombie test";
  b.ascendancy = "Infernalist";
  b.level = 92;
  b.tree = { nodes: [54447, 1, 2, 3], choices: { 3: 2 }, weaponSet1: [3] };
  b.items = {
    Helmet: { baseId: "Metadata/Items/Armours/Helmets/FourHelmetInt1", rarity: "Rare", mods: [{ id: "IncreasedLife7", values: [87], kind: "explicit" }] },
  };
  b.skills = [{ active: { skillId: "RaiseZombiePlayer", level: 20 }, supports: [{ skillId: "SupportBrutalityPlayer", level: 1 }] }];
  b.config.enemy.isBoss = true;
  return b;
}

describe("our build file", () => {
  it("round-trips through the JSON file", () => {
    const b = sample();
    const text = writeBuildFile(b, new Date("2026-12-02T12:00:00Z"));
    expect(JSON.parse(text)).toMatchObject({ kind: "poe2-suite/build", formatVersion: 1, savedAt: "2026-12-02T12:00:00.000Z" });
    expect(readBuildFile(text)).toEqual(b);
  });

  it("round-trips through a share code", async () => {
    const b = sample();
    const code = await encodeShareCode(b);
    expect(code.startsWith(SHARE_CODE_PREFIX)).toBe(true);
    expect(code).toMatch(/^[\w-]+$/);
    expect(await decodeShareCode(code)).toEqual(b);
    // Empty builds survive the trimming of empty lists.
    const e = emptyBuild("0.5.5.10", "Monk");
    expect(await decodeShareCode(await encodeShareCode(e))).toEqual(e);
  });

  it("reads a bare build JSON and fills defaults", () => {
    const b = readBuildFile(JSON.stringify({ className: "Ranger", level: 300, skills: [{ active: { skillId: "x", level: 1 } }] }));
    expect(b.level).toBe(100);
    expect(b.skills[0]!.supports).toEqual([]);
    expect(b.config.enemy.level).toBe(83);
  });

  it("rejects what isn't a build", async () => {
    expect(() => readBuildFile("nope")).toThrow(BuildFileError);
    expect(() => readBuildFile(JSON.stringify({ level: 3 }))).toThrow(/no class/);
    expect(() => readBuildFile(JSON.stringify({ className: "Witch", formatVersion: 99 }))).toThrow(/newer/);
    await expect(decodeShareCode("p2s1_AAAA")).rejects.toThrow(BuildFileError);
    await expect(decodeShareCode("eNrtWV1v")).rejects.toThrow(/Not a poe2-suite/);
  });
});
