import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseItemText } from "../src/item/parse.ts";

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");

describe("parseItemText", () => {
  it("reads a rare armour piece", () => {
    const item = parseItemText(fx("rare-chest.txt"));
    expect(item.itemClass).toBe("Body Armours");
    expect(item.rarity).toBe("Rare");
    expect(item.name).toBe("Doom Shell");
    expect(item.baseType).toBe("Expert Hexer's Robe");
    expect(item.itemLevel).toBe(79);
    expect(item.quality).toBe(20);
    expect(item.sockets).toBe(2);
    expect(item.requirements).toEqual({ Level: 65, Int: 121 });
    expect(item.properties.find((p) => p.name === "Energy Shield")).toMatchObject({ value: "412", augmented: true });
    expect(item.mods[0]).toEqual({ text: "+12% to Fire Resistance", source: "rune", values: [12] });
    expect(item.mods.map((m) => m.text)).toContain("+87 to maximum Life");
    expect(item.mods.find((m) => m.text.startsWith("-10%"))?.values).toEqual([-10]);
  });

  it("reads a corrupted unique", () => {
    const item = parseItemText(fx("unique.txt"));
    expect(item.rarity).toBe("Unique");
    expect(item.name).toBe("Blackheart");
    expect(item.baseType).toBe("Iron Ring");
    expect(item.corrupted).toBe(true);
    expect(item.mods[0]).toMatchObject({ source: "implicit", values: [1, 4] });
  });

  it("accepts PoB's upper-case rarity as well as the game's", () => {
    const text = ["Rarity: UNIQUE", "Andvarius", "Gold Ring", "--------", "Item Level: 80", "--------", "60% increased Rarity of Items found"].join("\n");
    const item = parseItemText(text);
    expect(item.rarity).toBe("Unique");
    expect(item.name).toBe("Andvarius");
    expect(item.baseType).toBe("Gold Ring");
    expect(parseItemText(text.replace("UNIQUE", "RARE")).rarity).toBe("Rare");
  });

  it("reads stackable currency", () => {
    const item = parseItemText(fx("currency.txt"));
    expect(item.rarity).toBe("Currency");
    expect(item.baseType).toBe("Exalted Orb");
    expect(item.stackSize).toEqual({ current: 7, max: 20 });
    expect(item.mods).toEqual([]);
  });

  it("strips advanced-copy headers and roll ranges", () => {
    const item = parseItemText(fx("advanced.txt"));
    expect(item.mods.map((m) => m.text)).toEqual([
      "+87 to maximum Life",
      "25% increased Movement Speed",
      "10% reduced Cast Speed",
    ]);
  });

  it("handles Windows line endings", () => {
    const item = parseItemText(fx("unique.txt").replace(/\n/g, "\r\n"));
    expect(item.name).toBe("Blackheart");
  });
});
