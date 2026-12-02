import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { emptyBuild } from "@poe2/engine/build";
import { encodeShareCode } from "@poe2/import/buildfile";
import { createMockFetch, TradeClient } from "@poe2/core";
import { createApp } from "../src/app.ts";
import { JsonStore } from "../src/store.ts";

function app() {
  const client = new TradeClient({ userAgent: "t", fetch: createMockFetch(), limiter: { safetyMargin: 0, initialTier: { maxHits: 100, periodSec: 1, penaltySec: 0 } } });
  return createApp(client, { mock: true, directLookup: false, league: "Standard", store: new JsonStore(mkdtempSync(join(tmpdir(), "poe2-import-"))) });
}
const post = (body: unknown) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const build = { ...emptyBuild("0.5.5.10", "Witch"), level: 42, tree: { nodes: [100] } };

describe("/api/planner/import", () => {
  it("reads our build file (JSON) without game data", async () => {
    const r = await app().request("/api/planner/import", post({ kind: "build", text: JSON.stringify(build) }));
    expect(r.status).toBe(200);
    const j = (await r.json()) as { build: { className: string; level: number } };
    expect(j.build).toMatchObject({ className: "Witch", level: 42 });
  });

  it("reads a p2s1_ share code", async () => {
    const code = await encodeShareCode(build);
    expect(code.startsWith("p2s1_")).toBe(true);
    const r = await app().request("/api/planner/import", post({ kind: "share", text: code }));
    expect(r.status).toBe(200);
    expect(((await r.json()) as { build: { className: string } }).build.className).toBe("Witch");
  });

  it("says what is wrong with an unreadable code", async () => {
    const r = await app().request("/api/planner/import", post({ kind: "share", text: "p2s1_nope" }));
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toMatch(/share code/i);
  });
});
