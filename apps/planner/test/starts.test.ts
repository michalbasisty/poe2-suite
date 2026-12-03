import { describe, expect, it } from "vitest";
import type { PlannerClass, PlannerData } from "../src/data/types.ts";
import { classesAtStart, startLabel } from "../src/tree/logic.ts";

/** Only the class list matters here; the tree and the rest of the bundle are irrelevant. */
function data(classes: Pick<PlannerClass, "name" | "start">[]): PlannerData {
  return { classes } as PlannerData;
}

const cls = (name: string, start: number): PlannerClass => ({ name, start }) as PlannerClass;

describe("class starts", () => {
  it("names every class that begins at one node, not just the first", () => {
    const d = data([cls("Witch", 54447), cls("Sorceress", 54447), cls("Monk", 44683)]);
    expect(classesAtStart(d, 54447)).toEqual(["Witch", "Sorceress"]);
    expect(classesAtStart(d, 44683)).toEqual(["Monk"]);
  });

  it("labels your own start with your class and another class's start with its pair", () => {
    const d = data([cls("Witch", 54447), cls("Sorceress", 54447), cls("Monk", 44683)]);
    expect(startLabel(d, 54447, cls("Witch", 54447))).toBe("Witch");
    expect(startLabel(d, 54447, cls("Monk", 44683))).toBe("Witch / Sorceress");
    expect(startLabel(d, 12345, cls("Monk", 44683))).toBe("");
  });
});
