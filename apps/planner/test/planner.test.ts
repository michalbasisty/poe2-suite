import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GameData } from "@poe2/gamedata";
import { emptyBuild } from "@poe2/engine/build";
import { mockCalc } from "../src/calc/mock.ts";
import { breakdownFor } from "../src/calc/breakdown.ts";
import { canRoll } from "../src/data/mods.ts";
import type { PlannerClass, PlannerData, TreeNode } from "../src/data/types.ts";
import { fromShareCode, historyReducer, reduce, toShareCode } from "../src/state/build.ts";
import { availablePoints, countPoints, jewelRadius, nodeView, orphans, pathTo, removalSet, TreeIndex } from "../src/tree/logic.ts";
import { buildPlannerData } from "../scripts/planner-data.ts";

// A small tree:   S - 1 - 2 - 3        O (other class start) - 5
//                      \- 4 - O
//  ascendancy:    A - 10 - 11
const node = (id: number, links: number[], extra: Partial<TreeNode> = {}): TreeNode => ({ id, name: `n${id}`, kind: "normal", x: id * 10, y: 0, links, lines: [], stats: {}, ...extra });
const nodes: TreeNode[] = [
  node(100, [1], { kind: "classStart", classStart: "WITCH" }),
  node(1, [100, 2, 4]),
  node(2, [1, 3], { attribute: true, stats: { display_passive_attribute_text: 1 } }),
  node(3, [2], { kind: "notable", stats: { base_maximum_life: 20 }, lines: ["+20 to maximum Life"] }),
  node(4, [1, 200]),
  node(200, [4, 5], { kind: "classStart", classStart: "RANGER" }),
  node(5, [200]),
  node(300, [10], { kind: "ascendancyStart", ascendancy: "Witch3", name: "Necromancer" }),
  node(10, [300, 11], { ascendancy: "Witch3" }),
  node(11, [10], { ascendancy: "Witch3", kind: "notable" }),
];
const cls: PlannerClass = { name: "Witch", str: 7, dex: 7, int: 15, life: 16, mana: 30, start: 100, ascendancies: [{ id: "Witch3", name: "Necromancer", start: 300 }] };
const idx = new TreeIndex(nodes);

describe("tree allocation", () => {
  it("takes the shortest path from the start", () => {
    expect(pathTo(idx, cls, new Set([100]), 3)).toEqual([1, 2, 3]);
    expect(pathTo(idx, cls, new Set([100, 1]), 3)).toEqual([2, 3]);
  });
  it("adds the start when the build doesn't have it yet", () => {
    expect(pathTo(idx, cls, new Set(), 1)).toEqual([100, 1]);
  });
  it("doesn't path through another class's start", () => {
    expect(pathTo(idx, cls, new Set([100]), 5)).toEqual([]);
  });
  it("paths in the ascendancy from its own start", () => {
    expect(pathTo(idx, cls, new Set([100, 300]), 11)).toEqual([10, 11]);
  });
  it("removing a node removes what hangs off it", () => {
    const taken = new Set([100, 1, 2, 3, 4]);
    expect(removalSet(idx, cls, taken, 1).sort()).toEqual([1, 2, 3, 4]);
    expect(removalSet(idx, cls, taken, 3)).toEqual([3]);
  });
  it("finds orphans and counts points", () => {
    expect(orphans(idx, cls, new Set([100, 3, 300, 10, 11]))).toEqual([3]);
    expect(orphans(idx, cls, new Set([100, 3, 11]))).toEqual([3, 11]);
    expect(countPoints(idx, [100, 1, 2, 300, 10])).toMatchObject({ main: 2, ascendancy: 1 });
    expect(availablePoints(90)).toBe(113);
  });
});

describe("build state", () => {
  const b = { ...emptyBuild("0", "Witch"), tree: { nodes: [100] } };
  it("allocates with attribute choices in one undo step", () => {
    const h = historyReducer({ past: [], present: b, future: [] }, { type: "allocate", nodes: [1, 2], choices: { 2: 3 } });
    expect(h.present.tree.nodes).toEqual([100, 1, 2]);
    expect(h.present.tree.choices).toEqual({ 2: 3 });
    expect(historyReducer(h, { type: "undo" }).present).toBe(b);
  });
  it("drops choices with their nodes and resets on class change", () => {
    const withChoice = reduce(reduce(b, { type: "allocate", nodes: [1, 2], choices: { 2: 1 } }), { type: "deallocate", nodes: [2] });
    expect(withChoice.tree.choices).toEqual({});
    expect(reduce(withChoice, { type: "class", className: "Ranger", start: 200 }).tree.nodes).toEqual([200]);
  });
  it("swaps ascendancy nodes when the ascendancy changes", () => {
    const s = { ...b, ascendancy: "Witch3", tree: { nodes: [100, 300, 10] } };
    const next = reduce(s, { type: "ascendancy", ascendancy: "Witch1", drop: [300, 10], start: 400 });
    expect(next.tree.nodes).toEqual([100, 400]);
  });
  it("keeps the main skill pointing at the same group when groups move", () => {
    const g = (id: string) => ({ active: { skillId: id, level: 20 }, supports: [] });
    const s = { ...b, skills: [g("a"), g("b"), g("c")], mainSkill: 2 };
    expect(reduce(s, { type: "removeGroup", index: 0 }).mainSkill).toBe(1);
    expect(reduce(s, { type: "moveGroup", index: 2, to: 1 }).mainSkill).toBe(1);
  });
  it("round-trips share codes", async () => {
    const s = { ...b, name: "Zoë's minions ☠" };
    expect(await fromShareCode(await toShareCode(s))).toEqual(s);
  });
  it("assigns nodes to weapon sets and switches the active set", () => {
    const s = { ...b, tree: { nodes: [100, 1] } };
    const withSet = reduce(s, { type: "weaponSetNode", set: 1, nodes: [1], on: true });
    expect(withSet.tree.weaponSet1).toEqual([1]);
    const switched = reduce(withSet, { type: "weaponSet", set: 2 });
    expect(switched.config.counters.weaponSet).toBe(2);
    const cleared = reduce(withSet, { type: "weaponSetNode", set: 1, nodes: [1], on: false });
    expect(cleared.tree.weaponSet1).toBeUndefined();
  });
});

describe("jewel radius", () => {
  const data = {
    bases: [{ id: "j", name: "Jewel", itemClass: "Jewel", tags: [], implicits: ["R"], req: { level: 0, str: 0, dex: 0, int: 0 }, props: {}, grantsSkills: [] }],
    mods: [{ id: "R", name: "", domain: "misc", gen: "unique", group: "g", text: "", level: 1, stats: [{ id: "local_jewel_effect_base_radius", min: 1000, max: 1000 }], spawn: [] }],
  } as unknown as PlannerData;
  it("reads the radius from the base implicit", () => {
    expect(jewelRadius(data, { baseId: "j" })).toBe(1000);
  });
  it("is 0 when nothing grants a radius", () => {
    const plain = { ...data, bases: [{ ...data.bases[0]!, implicits: [] }] } as PlannerData;
    expect(jewelRadius(plain, { baseId: "j" })).toBe(0);
  });
});

describe("mods", () => {
  const mod = { id: "m", name: "", domain: "item", gen: "prefix", group: "g", text: "", level: 1, stats: [], spawn: ["!shield", "armour", "default"] };
  const base = (tags: string[]) => ({ id: "b", name: "b", itemClass: "x", tags, implicits: [], req: { level: 0, str: 0, dex: 0, int: 0 }, props: {}, grantsSkills: [] });
  it("uses the first spawn tag the base has, as in game", () => {
    expect(canRoll(mod, base(["shield", "armour"]))).toBe(false);
    expect(canRoll(mod, base(["armour"]))).toBe(true);
    expect(canRoll(mod, base(["ring", "default"]))).toBe(true);
    expect(canRoll({ ...mod, spawn: ["ring"] }, base(["default"]))).toBe(false);
  });
});

describe("data bundle and mock calculator", () => {
  const gd = GameData.fromDir(join(import.meta.dirname, "../../../packages/gamedata/test/fixtures/repoe-mini"));
  const data: PlannerData = buildPlannerData(gd, "repoe");
  const small: PlannerData = { ...data, classes: [cls], tree: { nodes, bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 } } };
  it("builds a bundle from game data", () => {
    expect(data.tree.nodes.length).toBeGreaterThan(0);
    expect(data.mods.every((m) => Array.isArray(m.spawn))).toBe(true);
  });

  it("carries each class's own text for a node they share, and keeps the node's base stats", () => {
    const shared = data.tree.nodes.find((n) => n.id === 4739)!;
    expect(shared.stats).toEqual({ "spell_damage_+%": 10 });
    expect(shared.variants?.Witch).toMatchObject({ name: "Spell and Minion Damage", stats: { "spell_damage_+%": 10, "minion_damage_+%": 10 }, kind: "normal" });
    expect(shared.variants?.Witch?.lines).toContain("Minions deal 10% increased Damage");
    expect(shared.variants?.Sorceress).toBeUndefined();
  });

  it("shows a node as the selected class reads it, without moving it", () => {
    const shared: TreeNode = node(4739, [54447, 18845], {
      name: "Spell Damage",
      lines: ["10% increased Spell Damage"],
      stats: { "spell_damage_+%": 10 },
      variants: { Witch: { name: "Spell and Minion Damage", lines: ["Minions deal 10% increased Damage"], stats: { "spell_damage_+%": 10, "minion_damage_+%": 10 } } },
    });
    expect(nodeView(shared, "Witch")).toMatchObject({ id: 4739, links: [54447, 18845], name: "Spell and Minion Damage", stats: { "minion_damage_+%": 10 } });
    expect(nodeView(shared, "Sorceress")).toMatchObject({ name: "Spell Damage", stats: { "spell_damage_+%": 10 } });
    expect(nodeView(shared)).toBe(shared);
  });
  it("mock results carry breakdowns the UI can find", () => {
    const build = { ...emptyBuild("0", "Witch"), level: 10, tree: { nodes: [100, 1, 2, 3], choices: { 2: 1 } } };
    const r = mockCalc(small, build);
    expect(r.defence.attributes.str).toBe(12);
    expect(breakdownFor(r, "defence.life")?.parts?.some((p) => p.text === "+20 to maximum Life")).toBe(true);
    expect(breakdownFor(r, "defence.attributes.str")?.value).toBe(12);
    expect(r.treeIssues.orphans).toEqual([]);
  });
  it("maps engine-style defence breakdowns (increased %, more x)", () => {
    const r = mockCalc(small, { ...emptyBuild("0", "Witch"), tree: { nodes: [100] } });
    r.defence.breakdown = { life: { value: 10, parts: [{ source: "tree", value: 5 }, { source: "increased %", value: 20 }, { source: "more x", value: 1.1 }] } };
    const parts = breakdownFor(r, "defence.life")!.parts!;
    expect(parts.map((p) => p.kind)).toEqual(["flat", "inc", "more"]);
    expect(parts[2]!.value).toBeCloseTo(10);
  });
});
