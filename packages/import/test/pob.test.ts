import { describe, expect, it } from "vitest";
import { deflate, importPob, parsePobItem, parseXml, toBase64Url, utf8 } from "../src/index.ts";
import { gd, resolver } from "./helpers.ts";

// Shaped like PathOfBuilding-PoE2's save code (Build.lua, PassiveSpec:Save, ItemsTab:Save, SkillsTab:Save).
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="92" targetVersion="0_1" className="Witch" ascendClassName="Infernalist" mainSocketGroup="2" characterLevelAutoMode="false" viewMode="TREE">
    <PlayerStat stat="Life" value="1234"/>
  </Build>
  <Tree activeSpec="1">
    <Spec title="Main" treeVersion="0_4" classId="3" ascendClassId="1" nodes="54447,32699,1826,17788,99999" masteryEffects="">
      <URL>https://www.pathofexile.com/passive-skill-tree/AAAA</URL>
      <WeaponSet1 nodes="9485"/>
      <Sockets><Socket nodeId="17788" itemId="4"/></Sockets>
      <Overrides><AttributeOverride strNodes="" dexNodes="1826" intNodes="9485"/></Overrides>
    </Spec>
  </Tree>
  <Skills activeSkillSet="1" defaultGemLevel="normalMaximum">
    <SkillSet id="1">
      <Skill enabled="true" includeInFullDPS="false" label="Movement" mainActiveSkill="1">
        <Gem nameSpec="Fireball" skillId="FireballPlayer" gemId="Metadata/Items/Gem/SkillGemFireball" level="10" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" includeInFullDPS="true" label="Zombies" mainActiveSkill="1">
        <Gem nameSpec="Raise Zombie" skillId="RaiseZombiePlayer" gemId="Metadata/Items/Gems/SkillGemRaiseZombie" level="20" quality="20" enabled="true"/>
        <Gem nameSpec="Brutality I" skillId="SupportBrutalityPlayer" gemId="Metadata/Items/Gems/SupportGemBrutality" level="1" quality="0" enabled="true"/>
        <Gem nameSpec="Nonexistent" skillId="NoSuchSkill" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1" useSecondWeaponSet="false">
    <Item id="1">
Rarity: RARE
Brute Bash
Temple Maul
Unique ID: abc
Item Level: 80
Quality: 20
Sockets: S S
Rune: Desert Rune
Rune: None
LevelReq: 65
Implicits: 1
{rune}+12% to Fire Resistance
{range:0.5}Adds (18-24) to (32-38) Physical Damage
120% increased Physical Damage
{crafted}+150 to Accuracy Rating
15% increased Attack Speed
Corrupted
    </Item>
    <ModRange id="2" range="0.5"/>
    <Item id="2">
Rarity: UNIQUE
Blackheart
Iron Ring
Variant: Pre 0.2
Variant: Current
Selected Variant: 2
Implicits: 1
Adds 1 to 4 Physical Damage to Attacks
{variant:1}+30 to maximum Life
{variant:2}+20 to maximum Life
+20% to Chaos Resistance
    </Item>
    <Item id="3">
Rarity: RARE
Ring of Three
Iron Ring
Implicits: 0
+20 to maximum Life
    </Item>
    <Item id="4">
Rarity: MAGIC
Healthy Ruby
Implicits: 0
Minions deal 15% increased Damage
    </Item>
    <ItemSet id="1" useSecondWeaponSet="false">
      <Slot name="Weapon 1" itemId="1" itemPbURL=""/>
      <Slot name="Weapon 2" itemId="0" itemPbURL=""/>
      <Slot name="Ring 1" itemId="2" itemPbURL=""/>
      <Slot name="Ring 3" itemId="3" itemPbURL=""/>
      <SocketIdURL name="Jewel 17788" nodeId="17788" itemPbURL=""/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1" title="Default">
      <Input name="enemyLevel" number="84"/>
      <Input name="enemyIsBoss" string="Pinnacle"/>
      <Input name="enemyFireResist" number="40"/>
      <Input name="conditionFullLife" boolean="true"/>
    </ConfigSet>
  </Config>
</PathOfBuilding2>`;

async function code(xml: string) {
  return toBase64Url(await deflate(utf8.encode(xml), "deflate"));
}

describe("PoB PoE 2 import", () => {
  it("reads the build code into our build model", async () => {
    const { build, warnings, items } = await importPob(gd, resolver, await code(XML));
    expect(build).toMatchObject({ className: "Witch", ascendancy: "Infernalist", level: 92, gameVersion: gd.version });
    expect(build.tree.nodes).toEqual([54447, 32699, 1826, 17788, 99999, 9485]);
    expect(build.tree.weaponSet1).toEqual([9485]);
    expect(build.tree.choices).toEqual({ 1826: 2, 9485: 3 });
    expect(build.tree.jewels).toEqual({ 17788: "Jewel 17788" });
    expect(warnings.join("\n")).toMatch(/1 tree node\(s\) not in game data.*99999/);

    // Skills: one group per active gem, supports kept, unknown gems reported.
    expect(build.skills.map((s) => s.active.skillId)).toEqual(["FireballPlayer", "RaiseZombiePlayer"]);
    expect(build.skills[1]).toMatchObject({ label: "Zombies", includeInTotal: true, active: { level: 20, quality: 20 }, supports: [{ skillId: "SupportBrutalityPlayer", level: 1 }] });
    expect(build.mainSkill).toBe(1);
    expect(warnings.join("\n")).toMatch(/Nonexistent/);

    // Items: PoB's slots mapped to ours, mods matched by text.
    const weapon = build.items["Weapon 1"]!;
    expect(weapon.mods.map((m) => m.id).sort()).toEqual(
      ["FireResist2", "LocalAddedPhysicalDamageTwoHand6", "LocalIncreasedAccuracy5", "LocalIncreasedAttackSpeed4", "LocalIncreasedPhysicalDamagePercent5"].sort(),
    );
    expect(weapon.mods.find((m) => m.id === "LocalAddedPhysicalDamageTwoHand6")?.values).toEqual([21, 35]);
    expect(weapon.mods.find((m) => m.id === "LocalIncreasedAccuracy5")?.kind).toBe("crafted");
    expect(weapon).toMatchObject({ itemLevel: 80, quality: 20, corrupted: true, socketed: ["Metadata/Items/SoulCores/RuneFire"] });
    expect(build.items["Offhand 1"]).toBeUndefined();

    // Unique variants: only the selected variant's lines.
    expect(build.items["Ring 1"]!.mods.map((m) => `${m.id} ${m.values}`)).toEqual([
      "RingImplicitPhysicalDamage1 1,4",
      "UniqueIncreasedLife8 20",
      "UniqueChaosResist1 20",
    ]);
    expect(warnings.join("\n")).toMatch(/Ring 3/);
    expect(build.items["Jewel 17788" as "Ring 1"]?.baseId).toBe("Metadata/Items/Jewels/JewelStr");
    expect(items.length).toBe(3);

    // Config: enemy carried, PoB's own switches reported.
    expect(build.config.enemy).toMatchObject({ level: 84, isBoss: true, resists: { Fire: 40 } });
    expect(warnings.join("\n")).toMatch(/conditionFullLife/);
  });

  it("accepts raw XML and refuses PoE 1 codes", async () => {
    expect((await importPob(gd, resolver, XML)).build.level).toBe(92);
    await expect(importPob(gd, resolver, await code("<PathOfBuilding><Build/></PathOfBuilding>"))).rejects.toThrow(/Path of Exile 1/);
  });

  it("applies PoB roll ranges", () => {
    const item = parsePobItem("Rarity: MAGIC\nHealthy Iron Ring\nImplicits: 0\n{range:1}+(10-20) to maximum Life\n+(10-20)% to Fire Resistance");
    expect(item.lines.map((l) => l.text)).toEqual(["+20 to maximum Life", "+15% to Fire Resistance"]);
  });

  it("parses XML entities and self-closing tags", () => {
    const x = parseXml(`<a x="1 &amp; 2"><b/><c>&lt;hi&gt;</c></a>`);
    expect(x.attrs.x).toBe("1 & 2");
    expect(x.children.map((c) => c.name)).toEqual(["b", "c"]);
    expect(x.children[1]!.text).toBe("<hi>");
  });
});
