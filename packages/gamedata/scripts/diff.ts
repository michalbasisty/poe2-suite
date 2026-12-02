// What changed between two game data folders. Usage:
//   pnpm --filter @poe2/gamedata diff <old dir> <new dir> [--out report.md]
import { writeFileSync } from "node:fs";
import { GameData } from "../src/gamedata.ts";
import { diffGameData, diffToMarkdown } from "../src/diff.ts";

const [oldDir, newDir] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!oldDir || !newDir) throw new Error("Usage: diff <old dir> <new dir> [--out file]");
const outIdx = process.argv.indexOf("--out");
const md = diffToMarkdown(diffGameData(GameData.fromDir(oldDir), GameData.fromDir(newDir)));
if (outIdx > 0) writeFileSync(process.argv[outIdx + 1]!, md);
else console.log(md);
