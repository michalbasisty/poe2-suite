import { describe, expect, it } from "vitest";
import { exactKey, lineKey, matchUniqueMods, parsePoe2dbUniqueList } from "../src/index.ts";

const PAGE = `<div class="col"><span class="uniqueName">Quecholli</span><span class="uniqueTypeLine">Crumbling Maul</span></a></div><div>Two Hand Maces</div>` +
  `<div class="implicitMod">Implicit line</div>` +
  `<div class="explicitMod">(100&ndash;150)% increased [Physical] Damage<br>+(10—15) to all [Attributes|Attributes]<br>Gain 30 Life per enemy killed<br>art variation [2]</div>` +
  `</div><div class="col"><span class="uniqueName">Two Lines</span><span class="uniqueTypeLine">Ring</span></a></div><div>Rings</div>` +
  `<div class="explicitMod">First half<br>Second half<br>Something unknown 5</div></div>`;

describe("poe2db unique list", () => {
  it("parses names, bases and lines", () => {
    const list = parsePoe2dbUniqueList(PAGE);
    expect(list.map((u) => [u.name, u.base, u.classText])).toEqual([
      ["Quecholli", "Crumbling Maul", "Two Hand Maces"],
      ["Two Lines", "Ring", "Rings"],
    ]);
    expect(list[0]!.implicitLines).toEqual(["Implicit line"]);
    expect(list[0]!.explicitLines[1]).toBe("+(10-15) to all [Attributes|Attributes]");
  });

  it("keys ignore numbers but exact keys keep them", () => {
    expect(lineKey("(100-150)% increased [Physical] Damage")).toBe(lineKey("(200-300)% increased Physical Damage"));
    expect(exactKey("(100-150)% increased [Physical] Damage")).not.toBe(exactKey("(200-300)% increased Physical Damage"));
  });

  it("matches lines to mod ids, prefers exact numbers, spans multi-line mods", () => {
    const list = parsePoe2dbUniqueList(PAGE);
    const mods = [
      { id: "UniqueLocalPhys3", text: "(200-300)% increased Physical Damage", generation: "unique" },
      { id: "UniqueLocalPhys2", text: "(100-150)% increased Physical Damage", generation: "unique" },
      { id: "UniqueAttr", text: "+(5-10) to all Attributes", generation: "unique" },
      { id: "Prefix", text: "Gain 30 Life per enemy killed", generation: "prefix" },
      { id: "UniqueTwo", text: "First half\nSecond half", generation: "unique" },
    ];
    const [q, t] = matchUniqueMods(list, mods);
    expect(q!.mods).toEqual(["UniqueLocalPhys2", "UniqueAttr"]);
    expect(q!.unmatched).toEqual(["Gain 30 Life per enemy killed"]);
    expect(q!.hidden).toEqual(["art variation [2]"]);
    expect(t!.mods).toEqual(["UniqueTwo"]);
    expect(t!.unmatched).toEqual(["Something unknown 5"]);
  });
});
