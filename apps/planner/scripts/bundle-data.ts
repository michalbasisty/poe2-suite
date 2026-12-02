// Write the planner's data bundle (public/data/planner-data.json) from a game data folder.
// Usage: pnpm --filter @poe2/planner data [--dir .cache/gamedata/<version>]
// Without --dir it takes the newest folder in .cache/gamedata, and fetches RePoE first if there is none.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { GameData } from "@poe2/gamedata";
import { buildPlannerData } from "./planner-data.ts";

const root = resolve(import.meta.dirname, "../../..");
const args = process.argv.slice(2);
const dirArg = args.indexOf("--dir");
const cache = join(root, ".cache/gamedata");

function newestDir(): string | undefined {
  if (!existsSync(cache)) return undefined;
  const dirs = readdirSync(cache)
    .map((d) => join(cache, d))
    .filter((d) => statSync(d).isDirectory() && existsSync(join(d, "mods.min.json")))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return dirs[0];
}

let dir = dirArg >= 0 ? resolve(args[dirArg + 1]!) : newestDir();
if (!dir) {
  console.log("No game data in .cache/gamedata, fetching RePoE...");
  execFileSync("npx", ["tsx", join(root, "packages/gamedata/scripts/fetch.ts")], { stdio: "inherit" });
  dir = newestDir();
  if (!dir) throw new Error("Fetch did not produce game data");
}

const gd = GameData.fromDir(dir);
const data = buildPlannerData(gd, existsSync(join(dir, "extracted")) ? "extracted" : "repoe");
const out = join(import.meta.dirname, "../public/data");
mkdirSync(out, { recursive: true });
const json = JSON.stringify(data);
writeFileSync(join(out, "planner-data.json"), json);
console.log(
  `Planner data ${data.version}: ${data.tree.nodes.length} nodes, ${data.bases.length} bases, ${data.mods.length} mods, ${data.gems.length} gems, ${(json.length / 1e6).toFixed(1)} MB`,
);
