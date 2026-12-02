import { readFileSync } from "node:fs";
import { GameData } from "@poe2/gamedata";
import { ItemResolver } from "./src/items.ts";
import { itemFromText } from "./src/itemtext.ts";
const gd = GameData.fromDir("../../.cache/gamedata/0.5.5.10");
const t0=Date.now(); const r = new ItemResolver(gd); console.log("resolver ms", Date.now()-t0);
for (const f of ["rare-chest","unique","advanced"]) {
  const t1=Date.now(); const out = itemFromText(r, readFileSync(`../core/test/fixtures/${f}.txt`,"utf8"));
  console.log(f, Date.now()-t1, "ms", JSON.stringify(out, null, 1));
}
