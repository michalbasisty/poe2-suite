import { readFileSync } from "node:fs";
import { GameData } from "@poe2/gamedata";
import { ItemResolver } from "./src/items.ts";
import { itemFromText } from "./src/itemtext.ts";
const gd = GameData.fromDir("../../.cache/gamedata/0.5.5.10");
const r = new ItemResolver(gd);
const show=(t:string)=>{const o=itemFromText(r,t);console.log(JSON.stringify({mods:o.item?.mods.map(m=>m.id+":"+m.values?.join("/")+":"+m.kind),extra:o.item?.extraStats,unread:o.unreadLines.map(l=>l.text),w:o.warnings}))};
show(readFileSync("../core/test/fixtures/advanced.txt","utf8").replace("Velvet Slippers","Silk Slippers"));
show(`Item Class: Body Armours
Rarity: Rare
Doom Shell
Expert Hexer's Robe
--------
Item Level: 80
--------
+100 to maximum Energy Shield
80% increased Energy Shield
`);
