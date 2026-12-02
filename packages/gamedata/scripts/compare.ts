// Compare our build with the RePoE export of the same patch, on what the engine reads.
// Usage: pnpm --filter @poe2/gamedata compare <ours dir> <RePoE dir> [--out report.md]
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { compareGameData, compareReport, GameData } from "../src/index.ts";

const [oursDir, theirsDir] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const outIdx = process.argv.indexOf("--out");
if (!oursDir || !theirsDir) throw new Error("Usage: compare <ours dir> <RePoE dir> [--out file]");
const ours = GameData.fromDir(resolve(oursDir));
const theirs = GameData.fromDir(resolve(theirsDir));
const report = `## Our extraction vs RePoE (${ours.version} / ${theirs.version})\n\n${compareReport(compareGameData(ours, theirs))}\n`;
if (outIdx > 0) writeFileSync(resolve(process.argv[outIdx + 1]!), report);
console.log(report);
