import { GameData } from "@poe2/gamedata";
const gd = GameData.fromDir(".cache/gamedata/0.5.5.10");
console.log("mods:", gd.mods.size);
const [id, m] = [...gd.mods][0];
console.log("sample:", id, JSON.stringify(m).slice(0, 500));
const domains = new Map<string, number>();
for (const mod of gd.mods.values()) domains.set(mod.domain ?? "?", (domains.get(mod.domain ?? "?") ?? 0) + 1);
console.log("domains:", [...domains.entries()].sort((a,b)=>b[1]-a[1]).slice(0, 8).map(([d,c])=>`${d}(${c})`).join(" "));
