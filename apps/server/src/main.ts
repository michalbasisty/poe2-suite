import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import type { Context } from "hono";
import { config, makeClient } from "./config.ts";
import { createApp, fileStatsCache } from "./app.ts";
import { JsonStore } from "./store.ts";

const app = createApp(makeClient(), {
  mock: config.mock,
  directLookup: config.directLookup,
  league: config.league,
  cache: fileStatsCache(config.cacheDir),
  store: new JsonStore(config.dataDir),
  hasSession: !!config.poesessid,
});

const webDist = fileURLToPath(new URL("../../web/dist/", import.meta.url));
const plannerDist = fileURLToPath(new URL("../../planner/dist/", import.meta.url));
const craftDist = fileURLToPath(new URL("../../overlay/dist/", import.meta.url));
const types: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

/**
 * One file out of a built app, or its index.html for anything that is not a file (SPA routes).
 * `rel` is the path inside dist; normalize() turns "/" into "\" on Windows, so strip separators first.
 */
function staticFile(c: Context, dist: string, rel: string) {
  if (!existsSync(dist)) return c.text("Not built. Run Setup.cmd (or the build step for this app).", 404);
  const clean = normalize(rel).replace(/^(\.\.[/\\])+/, "").replace(/^[/\\]+/, "");
  let file = join(dist, clean);
  if (!clean || !file.startsWith(dist) || !existsSync(file) || !extname(file)) file = join(dist, "index.html");
  return c.body(readFileSync(file), 200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" });
}

// The planner is a second built SPA. Serving it here (instead of its own preview port) means one
// origin, one window, no proxy and no second server to keep alive. The redirect keeps its relative
// paths ("data/planner-data.json") resolving inside /planner/.
app.get("/planner", (c) => c.redirect("/planner/"));
app.get("/craft", (c) => c.redirect("/craft/"));

// The price checker and stash at the root, the planner under /planner/, the crafting panel under /craft/.
app.get("*", (c) => {
  const p = c.req.path;
  if (p === "/planner/" || p.startsWith("/planner/")) return staticFile(c, plannerDist, p.replace(/^\/planner\/?/, ""));
  if (p === "/craft/" || p.startsWith("/craft/")) return staticFile(c, craftDist, p.replace(/^\/craft\/?/, ""));
  return staticFile(c, webDist, p);
});

serve({ fetch: app.fetch, port: config.port, hostname: "127.0.0.1" }, (info) => {
  console.log(`poe2 server on http://127.0.0.1:${info.port}${config.mock ? "  [MOCK DATA]" : ""}`);
  console.log(`  tools http://127.0.0.1:${info.port}/   planner http://127.0.0.1:${info.port}/planner/`);
  if (!config.mock && !process.env.POE2_USER_AGENT) console.warn("Set POE2_USER_AGENT in .env with your contact info (GGG asks for this).");
});
