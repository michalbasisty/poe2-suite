import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GameData } from "@poe2/gamedata";
import { wikiHtml, wikiModel } from "../src/wiki.ts";

const gd = GameData.fromDir(join(import.meta.dirname, "../../../packages/gamedata/test/fixtures/repoe-mini"));

describe("data wiki", () => {
  it("has a section for every kind of extracted data", () => {
    const ids = wikiModel(gd).sections.map((s) => s.id);
    for (const id of ["keystones", "passives", "gems", "items", "uniques", "runes", "mods"]) expect(ids).toContain(id);
    expect(wikiModel(gd).patch).toBe(gd.version);
  });

  it("shows each class's own version of a node and what the engine does with a keystone", () => {
    const model = wikiModel(gd);
    const passives = model.sections.find((s) => s.id === "passives")!;
    const shared = passives.rows.find((r) => r.k === "4739")!;
    expect(shared.s).toContain("Witch: Spell and Minion Damage");
    const keys = model.sections.find((s) => s.id === "keystones")!;
    expect(keys.rows.find((r) => r.k === "56349")?.s).toContain("applied by the engine");
    expect(keys.rows.find((r) => r.k === "28492")?.s).toContain("applied by the engine");
  });

  it("renders one self-contained page", () => {
    const html = wikiHtml(gd);
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("Spell and Minion Damage");
    expect(html).not.toContain("</script></body></html></script>");
    // The model is embedded, so the page needs no request of its own.
    expect(html).toContain("const MODEL = {");
  });
});
