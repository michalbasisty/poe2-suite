import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { config, makeClient } from "./config.ts";
import { createApp, fileStatsCache } from "./app.ts";
import { JsonStore } from "./store.ts";

const app = createApp(makeClient(), { mock: config.mock, directLookup: config.directLookup, league: config.league, cache: fileStatsCache(config.cacheDir),
  store: new JsonStore(config.dataDir),
  hasSession: !!config.poesessid,
});

// Serve the built web UI (apps/web/dist) if present; in dev, Vite serves it and proxies /api here.
const dist = fileURLToPath(new URL("../../web/dist/", import.meta.url));
const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
app.get("*", (c) => {
  if (!existsSync(dist)) return c.text("API only. Run `pnpm dev` for the UI.", 404);
  // normalize() turns "/" into "\" on Windows, so strip leading separators and treat "no file extension" as the SPA entry.
  const rel = normalize(c.req.path).replace(/^(\.\.[/\\])+/, "").replace(/^[/\\]+/, "");
  let file = join(dist, rel);
  if (!rel || !file.startsWith(dist) || !existsSync(file) || !extname(file)) file = join(dist, "index.html");
  return c.body(readFileSync(file), 200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" });
});

serve({ fetch: app.fetch, port: config.port, hostname: "127.0.0.1" }, (info) => {
  console.log(`poe2 server on http://127.0.0.1:${info.port}${config.mock ? "  [MOCK DATA]" : ""}`);
  if (!config.mock && !process.env.POE2_USER_AGENT) console.warn("Set POE2_USER_AGENT in .env with your contact info (GGG asks for this).");
});
