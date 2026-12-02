// Unique item mods: read poe2db's unique list (one page) and match each line to the unique mods
// in a built data folder. Writes <data dir>/extracted/uniques.json, which GameData reads.
// Usage: pnpm --filter @poe2/gamedata uniques <data dir> [--html saved-page.html]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { EXTRACTED_UNIQUES_FILE, matchUniqueMods, parsePoe2dbUniqueList } from "../src/index.ts";

const URL = "https://poe2db.tw/us/Unique_item";
const args = process.argv.slice(2);
const dir = resolve(args.find((a) => !a.startsWith("--")) ?? "");
const htmlFile = args.includes("--html") ? args[args.indexOf("--html") + 1] : undefined;
if (!args.length) throw new Error("Usage: uniques <data dir> [--html file]");

const html = htmlFile
  ? readFileSync(htmlFile, "utf8")
  : await fetch(URL, { headers: { "User-Agent": "poe2-suite-gamedata (build planner data; one request per patch)" } }).then((r) => {
      if (!r.ok) throw new Error(`${URL}: HTTP ${r.status}`);
      return r.text();
    });
const list = parsePoe2dbUniqueList(html);
if (list.length < 100) throw new Error(`Only ${list.length} uniques found on ${URL}: page layout changed?`);

const mods = JSON.parse(readFileSync(join(dir, "mods.min.json"), "utf8")) as Record<string, { text: string; generation_type: string }>;
const items = matchUniqueMods(
  list,
  Object.entries(mods).map(([id, m]) => ({ id, text: m.text ?? "", generation: m.generation_type })),
);
const lines = items.reduce((a, u) => a + u.mods.length + u.unmatched.length, 0);
const unmatched = items.reduce((a, u) => a + u.unmatched.length, 0);
const target = join(dir, EXTRACTED_UNIQUES_FILE);
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, JSON.stringify({ source: URL, fetched: new Date().toISOString(), items }, null, 1));
console.log(`${items.length} uniques, ${lines - unmatched} of ${lines} mod lines matched to mod ids -> ${target}`);
for (const u of items) if (u.unmatched.length) console.log(`  ${u.name}: ${u.unmatched.join(" | ")}`);
