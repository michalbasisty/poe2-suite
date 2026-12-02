// One command for a new patch: find it, dump it from GGG's CDN, build our data, read unique mods from poe2db, diff it against
// the previous build. The same steps the Game data workflow runs; use it locally as a backup.
// Usage: pnpm --filter @poe2/gamedata update [--patch 1.0.0.0] [--previous <dir>]
// Writes .cache/gamedata/<patch>/ (what the app and engine read) and .cache/gamedata/<patch>/changes.md.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { comparePatches, diffGameData, diffToMarkdown, GameData } from "../src/index.ts";

const args = process.argv.slice(2);
const flag = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const root = resolve(import.meta.dirname, "../../..");
const cache = join(root, ".cache/gamedata");
const run = (script: string, ...rest: string[]) => {
  const r = spawnSync(process.execPath, ["--import", "tsx", join(import.meta.dirname, script), ...rest], { stdio: ["inherit", "pipe", "inherit"], encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${script} failed (${r.status})`);
  process.stdout.write(r.stdout);
  return r.stdout.trim();
};

const started = Date.now();
const builds = existsSync(cache) ? readdirSync(cache).filter((d) => /^\d+(\.\d+)+$/.test(d)).sort(comparePatches) : [];
const patch = flag("--patch") ?? run("latest.ts").split("\n").pop()!;
const previous = flag("--previous") ?? [...builds].reverse().map((b) => join(cache, b)).find((d) => !d.endsWith(`/${patch}`));
const dumpDir = join(root, ".cache/dump", patch);
const out = join(cache, patch);

console.log(`Patch ${patch}${previous ? `, previous data ${previous}` : ""}`);
run("dump.ts", "--patch", patch, "--out", dumpDir);
run("build.ts", "--dump", dumpDir, "--out", out, ...(previous ? ["--previous", previous] : []));
try {
  run("uniques.ts", out);
} catch (e) {
  console.error(`Unique mods skipped: ${(e as Error).message}`);
}
if (previous) {
  const md = diffToMarkdown(diffGameData(GameData.fromDir(previous), GameData.fromDir(out)));
  writeFileSync(join(out, "changes.md"), md);
  console.log(`Change report: ${join(out, "changes.md")}`);
}
console.log(`Done in ${Math.round((Date.now() - started) / 1000)}s`);
