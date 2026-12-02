import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseItemText } from "../src/item/parse.ts";
import { buildQuery } from "../src/trade/query.ts";
import { StatIndex, toTemplate } from "../src/trade/stats.ts";
import { MOCK_STATS } from "../src/trade/mock.ts";

const fx = (n: string) => parseItemText(readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8"));
const stats = new StatIndex(MOCK_STATS);

describe("toTemplate", () => {
  it("keeps signs and replaces numbers", () => {
    expect(toTemplate("+87 to maximum Life")).toBe("+# to maximum life");
    expect(toTemplate("Adds 5 to 10.5 Fire Damage")).toBe("adds # to # fire damage");
    expect(toTemplate("32% increased Energy Shield")).toBe("#% increased energy shield");
  });
});

describe("buildQuery", () => {
  it("prices rares by mods, using local stats on armour", () => {
    const b = buildQuery(fx("rare-chest.txt"), stats, { modRange: 0.9 });
    expect(b.strategy).toBe("by-mods");
    expect(b.category).toBe("armour.chest");
    const filters = b.query.query.stats![0]!.filters;
    const es = b.matched.find((m) => m.mod.text === "+98 to maximum Energy Shield");
    expect(es?.statId).toBe("explicit.stat_4052037485"); // local variant
    expect(filters.find((f) => f.id === "explicit.stat_3299347043")?.value).toEqual({ min: 78 });
    expect(filters.find((f) => f.id === "explicit.stat_4220027924")?.value).toEqual({ max: -9 });
    expect(b.matched.find((m) => m.mod.source === "rune")?.statId).toBe("rune.stat_3372524247");
    expect(b.unmatched).toEqual(["Some brand new mod nobody has seen"]);
    expect(b.query.query.filters!.type_filters!.filters.category).toEqual({ option: "armour.chest" });
    expect(b.query.sort).toEqual({ price: "asc" });
  });

  it("maps 'reduced' onto the 'increased' stat with a negative value", () => {
    const b = buildQuery(fx("advanced.txt"), stats);
    const cast = b.matched.find((m) => m.mod.text.includes("Cast Speed"));
    expect(cast?.statId).toBe("explicit.stat_2891184298");
    expect(cast?.value).toBe(-10);
  });

  it("can disable mods the user unticked", () => {
    const b = buildQuery(fx("rare-chest.txt"), stats, { enabledStatIds: ["explicit.stat_3299347043"] });
    const f = b.query.query.stats![0]!.filters;
    expect(f.filter((x) => !x.disabled).map((x) => x.id)).toEqual(["explicit.stat_3299347043"]);
  });

  it("prices uniques by name and base", () => {
    const b = buildQuery(fx("unique.txt"), stats);
    expect(b.strategy).toBe("unique");
    expect(b.query.query.name).toBe("Blackheart");
    expect(b.query.query.type).toBe("Iron Ring");
    expect(b.query.query.filters!.misc_filters!.filters.corrupted).toEqual({ option: "true" });
  });

  it("prices currency by type", () => {
    const b = buildQuery(fx("currency.txt"), undefined);
    expect(b.strategy).toBe("by-type");
    expect(b.query.query.type).toBe("Exalted Orb");
  });

  it("matches '+' item mods against live trade texts that omit the plus", () => {
    // The live /api/trade2/data/stats uses "# to maximum Life"; copied items say "+87 to maximum Life".
    const live = {
      result: [
        {
          id: "explicit",
          label: "Explicit",
          entries: [
            { id: "explicit.stat_3299347043", text: "# to maximum Life", type: "explicit" },
            { id: "explicit.stat_3372524247", text: "#% to Fire Resistance", type: "explicit" },
            { id: "explicit.stat_4220027924", text: "#% to Cold Resistance", type: "explicit" },
          ],
        },
      ],
    };
    const b = buildQuery(fx("rare-chest.txt"), new StatIndex(live));
    const ids = b.matched.map((m) => m.statId);
    expect(ids).toContain("explicit.stat_3299347043");
    expect(ids).toContain("explicit.stat_3372524247");
    expect(ids).toContain("explicit.stat_4220027924");
    const filters = b.query.query.stats![0]!.filters;
    expect(filters.find((f) => f.id === "explicit.stat_3299347043")?.value).toEqual({ min: 73 });
    expect(filters.find((f) => f.id === "explicit.stat_4220027924")?.value).toEqual({ max: -8 });
  });
});

describe("tradeSearchLink", () => {
  it("encodes the query into a trade site URL", async () => {
    const { tradeSearchLink } = await import("../src/trade/query.ts");
    const b = buildQuery(fx("unique.txt"), stats);
    const url = new URL(tradeSearchLink("Rise of the Abyssal", b.query));
    expect(url.pathname).toBe("/trade2/search/poe2/Rise%20of%20the%20Abyssal");
    expect(JSON.parse(url.searchParams.get("q")!).query.name).toBe("Blackheart");
  });
});
