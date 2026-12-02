// How many defence / character stat uses on the tree and item mods the interpreter understands.
// Usage: npx tsx scripts/defence-coverage.ts <gamedata dir>
import { GameData } from "@poe2/gamedata";
import { interpretStat } from "../src/index.ts";
const gd = GameData.fromDir(process.argv[2]!);
const counts = new Map<string, number>();
const add = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);
for (const n of gd.tree.nodes.values()) Object.keys(n.stats).forEach(add);
for (const m of gd.mods.values()) if (m.domain === "item") m.stats.forEach((s) => add(s.id));
const pat = /life|mana|energy_shield|armour|evasion|physical_damage_reduction|resist|block|deflect|spirit|strength|dexterity|intelligence|attribute|movement/;
let tot=0, ok=0; const unk: [string, number][] = [];
for (const [id, c] of counts) { if (!pat.test(id)) continue; const r = interpretStat(id, 1, { translations: gd.translations }); if (r.status==="ignored") continue; tot+=c; if (r.status!=="unknown") ok+=c; else unk.push([id,c]); }
console.log(`defence-ish uses covered ${ok}/${tot} = ${(100*ok/tot).toFixed(1)}%`);
console.log(unk.sort((a,b)=>b[1]-a[1]).slice(0,60).map(([a,b])=>`${b} ${a}`).join("\n"));
