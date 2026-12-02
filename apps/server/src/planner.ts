// Build planner calculations: POST /api/planner/calc with a Build, answers calcBuild's BuildResult.
// Game data is read once from the newest folder in .cache/gamedata (or POE2_GAMEDATA_DIR).
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Hono } from "hono";
import { calcBuild, type Build } from "@poe2/engine";
import { GameData } from "@poe2/gamedata";

const CACHE = resolve(import.meta.dirname, "../../../.cache/gamedata");

function gameDataDir(): string | undefined {
  if (process.env.POE2_GAMEDATA_DIR) return process.env.POE2_GAMEDATA_DIR;
  if (!existsSync(CACHE)) return undefined;
  return readdirSync(CACHE)
    .map((d) => join(CACHE, d))
    .filter((d) => existsSync(join(d, "mods.min.json")))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
}

let loaded: GameData | undefined;
function gameData(): GameData {
  if (!loaded) {
    const dir = gameDataDir();
    if (!dir) throw new Error("No game data: run `pnpm --filter @poe2/gamedata fetch` first");
    loaded = GameData.fromDir(dir);
  }
  return loaded;
}

export function plannerRoutes(app: Hono): void {
  app.post("/api/planner/calc", async (c) => {
    const build = (await c.req.json()) as Build;
    if (!build || !Array.isArray(build.tree?.nodes) || !Array.isArray(build.skills)) return c.json({ error: "Not a build" }, 400);
    let gd: GameData;
    try {
      gd = gameData();
    } catch (e) {
      return c.json({ error: (e as Error).message }, 503);
    }
    return c.json(calcBuild(gd, build, { quiet: true }));
  });
}
