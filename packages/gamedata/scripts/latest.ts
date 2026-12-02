// Print the newest PoE 2 patch. Asks GGG's patch server first (what the game client does), then
// walks GGG's patch CDN forward from a known patch, and prints the newer of the two.
// Usage: pnpm --silent --filter @poe2/gamedata latest [--from 0.5.5.10]
// Without --from it starts at the newest folder in .cache/gamedata, else at BASELINE_PATCH.
import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { BASELINE_PATCH, comparePatches, findLatestPatch, latestFromPatchServer, patchIndexUrl } from "../src/index.ts";

const args = process.argv.slice(2);
const from = args.includes("--from") ? args[args.indexOf("--from") + 1]! : undefined;
const cache = resolve(import.meta.dirname, "../../../.cache/gamedata");
const known = existsSync(cache)
  ? readdirSync(cache)
      .filter((d) => /^\d+(\.\d+)+$/.test(d))
      .sort(comparePatches)
      .pop()
  : undefined;
const start = from ?? known ?? BASELINE_PATCH;

const fromServer = await latestFromPatchServer();
console.error(fromServer ? `Patch server says ${fromServer}` : "Patch server not reachable; probing the CDN");
if (fromServer && !(await fetch(patchIndexUrl(fromServer), { method: "HEAD" })).ok) console.error(`  but ${fromServer} is not on the CDN yet`);
const probed = await findLatestPatch(start, (msg) => console.error(msg));
const best = fromServer && comparePatches(fromServer, probed) > 0 && (await fetch(patchIndexUrl(fromServer), { method: "HEAD" })).ok ? fromServer : probed;
console.log(best);
