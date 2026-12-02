import { readFileSync } from "node:fs";
import { GameData } from "@poe2/gamedata";
import { ItemResolver } from "./src/items.ts";
import { itemFromText } from "./src/itemtext.ts";
const gd = GameData.fromDir("../../.cache/gamedata/0.5.5.10");
const r = new ItemResolver(gd);
const show=(t:string)=>{const o=itemFromText(r,t);console.log(JSON.stringify({mods:o.item?.mods.map(m=>m.id+":"+m.values?.join("/")+":"+m.kind),extra:o.item?.extraStats,unread:o.unreadLines.map(l=>l.text),w:o.warnings}))};
show(readFileSync("../core/test/fixtures/advanced.txt","utf8").replace("Velvet Slippers","Velvet Shoes"));
show(readFileSync("../core/test/fixtures/unique.txt","utf8"));
// merged: hybrid ES%+flat (Base3: 21-26% & 14-16) + plain % (LocalIncreasedEnergyShieldPercent?) 
show(`Item Class: Body Armours
Rarity: Rare
Doom Shell
Expert Hexer's Robe
--------
Item Level: 80
--------
+15 to maximum Energy Shield
60% increased Energy Shield
+87 to maximum Life
`);
show(`Item Class: Two Hand Maces
Rarity: Rare
Brute Bash
Temple Maul
--------
Item Level: 80
--------
Adds 20 to 35 Physical Damage
120% increased Physical Damage
+150 to Accuracy Rating
15% increased Attack Speed
`);
