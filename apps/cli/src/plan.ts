#!/usr/bin/env -S npx tsx
// Usage: pnpm plan [--pob ./vendor/PathOfBuilding-PoE2] [--patches ./packages/planner/patches]
//                  [--game 0.4.1] [--count RaisedZombie=4] [--json] < build-code.txt
// Reads a PoB build code (or build XML) on stdin and prints every minion with full detail.
import { existsSync } from "node:fs";
import { Planner, loadPatchDir, type MinionReport } from "@poe2/planner";

const args = process.argv.slice(2);
const flag = (n: string) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const pobPath = flag("--pob") ?? process.env.POE2_POB_PATH ?? "../../vendor/PathOfBuilding-PoE2";
const patchDir = flag("--patches") ?? process.env.POE2_PATCH_DIR ?? "../../packages/planner/patches";
const countOverride: Record<string, number> = {};
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--count") {
    const [id, n] = (args[i + 1] ?? "").split("=");
    if (id && n) countOverride[id] = Number(n);
  }
}

const chunks: Buffer[] = [];
for await (const c of process.stdin) chunks.push(c as Buffer);
const input = Buffer.concat(chunks).toString("utf8").trim();

const planner = new Planner({
  pobPath,
  luajit: process.env.POE2_LUAJIT ?? "luajit",
  patches: existsSync(patchDir) ? loadPatchDir(patchDir) : [],
  gameVersion: flag("--game") ?? process.env.POE2_GAME_VERSION,
  onLog: process.env.POE2_DEBUG ? (l) => console.error("[pob]", l) : undefined,
});

const fmt = (n: number, d = 0) => n.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d });

function print(r: MinionReport) {
  console.log(`\n${r.minionName} x${r.count} (${r.countSource})  from ${r.summonSkill}, group ${r.groupIndex}${r.level ? `, level ${r.level}` : ""}`);
  const d = r.defence;
  console.log(`  Life ${fmt(d.life)}  ES ${fmt(d.energyShield)}  Armour ${fmt(d.armour)}  Evasion ${fmt(d.evasion)}  Block ${fmt(d.blockChance)}%`);
  console.log(`  Res  fire ${d.resists.fire}%  cold ${d.resists.cold}%  light ${d.resists.lightning}%  chaos ${d.resists.chaos}%   move x${fmt(d.movementSpeedMod, 2)}`);
  for (const s of r.skills) {
    const o = s.offence;
    const star = s === r.best ? "*" : " ";
    console.log(` ${star}${o.skill ?? `skill ${s.minionSkillIndex}`}`);
    console.log(`    ${fmt(o.speed, 2)}/s  avg hit ${fmt(o.averageHit)}  hit ${fmt(o.hitChance)}%  crit ${fmt(o.critChance, 1)}% x${fmt(o.critMultiplier, 2)}`);
    for (const dm of o.damage) console.log(`    ${dm.type.padEnd(9)} ${fmt(dm.min)}-${fmt(dm.max)}  (${fmt(dm.percent)}%)`);
    if (o.dot.total > 0) console.log(`    DoT ${fmt(o.dot.total)}/s  (bleed ${fmt(o.dot.bleed)}, ignite ${fmt(o.dot.ignite)}, poison ${fmt(o.dot.poison)})`);
    console.log(`    DPS ${fmt(o.dps)} each, ${fmt(s.totalDps)} for all ${s.count}`);
  }
  for (const w of r.warnings) console.log(`  ! ${w}`);
}

try {
  const res = await planner.analyse(input, { countOverride });
  if (args.includes("--json")) {
    console.log(JSON.stringify(res, null, 2));
  } else {
    const b = res.build;
    console.log(`${b.className ?? "?"}${b.ascendancy ? " / " + b.ascendancy : ""}, level ${b.level}`);
    const p = res.patches;
    console.log(`Patch layer: ${p.applied} applied, ${p.upstream.length} already in PoB, ${p.conflicts.length} conflicts, ${p.broken.length} broken`);
    for (const c of [...p.conflicts, ...p.broken]) console.log(`  ! ${c.patch}: ${c.status} ${c.message ?? ""}`);
    if (res.minions.length === 0) console.log("No minion skills found.");
    res.minions.forEach(print);
    console.log(`\nArmy DPS (best skill per minion x count): ${fmt(res.armyDps)}`);
  }
} finally {
  planner.stop();
}
