// Build planner calculations: POST /api/planner/calc with a Build, answers calcBuild's BuildResult.
// Build import (our build file / share code, PoB, GGG character): POST /api/planner/import.
// Game data is read once from the newest folder in .cache/gamedata (or POE2_GAMEDATA_DIR).
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Hono } from "hono";
import { calcBuild, type Build } from "@poe2/engine";
import { GameData } from "@poe2/gamedata";
import { decodeShareCode, fetchGggCharacter, fetchPobCode, importBuildPlanner, importGggCharacter, importPob, itemFromText, ItemResolver, readBuildFile } from "@poe2/import";
import { wikiHtml } from "./wiki.ts";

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
  // The data wiki: everything the extraction carries, generated from the same GameData the tools use.
  app.get("/wiki", (c) => {
    try {
      return c.html(wikiHtml(gameData()));
    } catch (e) {
      return c.html(`<!doctype html><meta charset="utf-8"><body style="background:#0e0c0f;color:#e9e3d7;font:15px system-ui;padding:24px"><h1>No game data yet</h1><p>${(e as Error).message}</p></body>`, 503);
    }
  });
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

  app.post("/api/planner/item", async (c) => {
    const b: { text?: string } = await c.req.json<{ text?: string }>().catch(() => ({}));
    const text = (b.text ?? "").trim();
    if (!text) return c.json({ error: "Paste an item text (Ctrl+C in game)" }, 400);
    try {
      const result = itemFromText(itemResolver(), text);
      if (!result.item) return c.json({ error: "Could not read that item", warnings: result.warnings }, 400);
      return c.json(result);
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400);
    }
  });

  app.post("/api/planner/import", async (c) => {
    const b: { kind?: string; text?: string; account?: string; character?: string } = await c.req
      .json<{ kind?: string; text?: string; account?: string; character?: string }>()
      .catch(() => ({}));
    const text = (b.text ?? "").trim();
    try {
      if (b.kind === "build" || b.kind === "share" || b.kind === "pob" || b.kind === "ggg" || b.kind === "planner") {
        if (b.kind === "build") return c.json({ build: readBuildFile(text), warnings: [], items: [] });
        if (b.kind === "share") return c.json({ build: await decodeShareCode(text), warnings: [], items: [] });
        const gd = gameData(); // throws with a clear message when there is no game data
        const resolver = itemResolver();
        if (b.kind === "planner") return c.json({ ...importBuildPlanner(gd, text), items: [] });
        if (b.kind === "pob") {
          const code = /^https?:\/\//i.test(text) ? await fetchPobCode(text, uaFetch) : text;
          return c.json(await importPob(gd, resolver, code));
        }
        if (!b.account || !b.character) return c.json({ error: "Need the account and character name" }, 400);
        return c.json(importGggCharacter(gd, resolver, await fetchGggCharacter(b.account, b.character, uaFetch)));
      }
      return c.json({ error: "kind must be build, share, pob, ggg or planner" }, 400);
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400);
    }
  });
}

/** ItemResolver compiles every stat description: build it once, not per import. */
let resolver: ItemResolver | undefined;
function itemResolver(): ItemResolver {
  return (resolver ??= new ItemResolver(gameData()));
}

/** GGG asks for a descriptive User-Agent; character-window is not the trade API, so it has no limiter. */
const uaFetch: typeof fetch = (input, init) => {
  const headers = new Headers(init?.headers);
  if (!headers.has("User-Agent")) headers.set("User-Agent", process.env.POE2_USER_AGENT ?? "poe2-suite/0.1 (local prototype)");
  return fetch(input, { ...init, headers });
};
