// Read minion data straight from the game's files on GGG's patch CDN (no RePoE, no PoB).
// Usage: pnpm --filter @poe2/gamedata extract [--patch 0.5.5.10] [--latest] [--out dir]
//   --latest        probe the CDN for a newer patch than the one given (or the newest in .cache).
//   --print-latest  only print the newest patch found and exit.
// Writes <out>/extracted/minions.json next to the RePoE files from `fetch`.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { checkAgainstSeed, EXTRACT_TABLES, minionsFromTables, nextPatchCandidates, patchIndexUrl, type DatTables } from "../src/extracted.ts";
import { EXTRACTED_MINIONS_FILE } from "../src/gamedata.ts";

const args = process.argv.slice(2);
const flag = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const repoRoot = resolve(import.meta.dirname, "../../..");
const cacheRoot = join(repoRoot, ".cache/gamedata");

async function exists(version: string): Promise<boolean> {
  const res = await fetch(patchIndexUrl(version), { method: "HEAD" });
  return res.ok;
}

async function findLatest(from: string): Promise<string> {
  let current = from;
  for (let round = 0; round < 10; round++) {
    let next: string | undefined;
    for (const candidate of nextPatchCandidates(current)) {
      if (await exists(candidate)) {
        next = candidate;
        break;
      }
    }
    if (!next) return current;
    console.log(`Found newer patch ${next}`);
    current = next;
  }
  return current;
}

const known = existsSync(cacheRoot) ? readdirSync(cacheRoot).sort().pop() : undefined;
let patch = flag("--patch") ?? known;
if (!patch) throw new Error("Pass --patch <version> (e.g. 0.5.5.10)");
if (args.includes("--latest")) patch = await findLatest(patch);
if (args.includes("--print-latest")) {
  // For CI: print the newest patch on the CDN and stop.
  console.log(await findLatest(patch));
  process.exit(0);
}
if (!(await exists(patch))) throw new Error(`Patch ${patch} is not on the CDN`);

const out = resolve(flag("--out") ?? join(cacheRoot, patch));
const work = join(repoRoot, ".cache/extract", patch);
mkdirSync(work, { recursive: true });
writeFileSync(join(work, "config.json"), JSON.stringify({ patch, translations: ["English"], tables: EXTRACT_TABLES }, null, 2));

// pathofexile-dat (MIT, github.com/SnosMe/poe-dat-viewer) downloads only the bundles it needs.
const require = createRequire(import.meta.url);
const cli = join(dirname(require.resolve("pathofexile-dat/package.json")), "dist/cli/run.js");
console.log(`Extracting ${EXTRACT_TABLES.map((t) => t.name).join(", ")} from patch ${patch}...`);
const run = spawnSync(process.execPath, [cli], { cwd: work, stdio: "inherit" });
if (run.status !== 0) throw new Error(`pathofexile-dat failed (${run.status})`);

const tables: DatTables = {};
for (const t of EXTRACT_TABLES) tables[t.name] = JSON.parse(readFileSync(join(work, "tables/English", `${t.name}.json`), "utf8"));
// Keep actor levels only for skills that summon something (RePoE marks them), to keep the file small.
const skillsFile = join(out, "skills.min.json");
const summoners = existsSync(skillsFile)
  ? new Set(
      Object.entries(JSON.parse(readFileSync(skillsFile, "utf8")) as Record<string, unknown>)
        .filter(([, v]) => JSON.stringify(v).includes("display_minion_monster_type"))
        .map(([k]) => k),
    )
  : undefined;
const minions = minionsFromTables(tables, { actorLevelSkills: summoners ? (id) => summoners.has(id) : undefined });
const target = join(out, EXTRACTED_MINIONS_FILE);
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, JSON.stringify({ patch, ...minions }, null, 1));
console.log(`${minions.varieties.length} monster varieties, ${Object.keys(minions.displayTypes).length} minion display types, ${Object.keys(minions.actorLevels).length} skills with minion levels -> ${target}`);

// Sanity check units against values checked by hand.
const seed = JSON.parse(readFileSync(join(import.meta.dirname, "../seed/monster-varieties.json"), "utf8"));
const problems = checkAgainstSeed(minions.varieties, seed);
if (problems.length) {
  console.warn("Check these against the game (units or a changed value):");
  for (const p of problems) console.warn(`  ${p}`);
} else console.log("Seed check passed.");
