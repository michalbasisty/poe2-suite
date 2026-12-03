import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { JsonStore } from "../src/store.ts";

describe("JsonStore", () => {
  it("does not lose changes when several updates run at once", async () => {
    const store = new JsonStore(mkdtempSync(join(tmpdir(), "poe2-store-")));
    // Ten writers, each appending its own number: an unlocked read-modify-write would keep far fewer.
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        store.update<number[]>("list", [], (cur) => [...cur, i]),
      ),
    );
    const saved = await store.get<number[]>("list", []);
    expect(saved.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("a failed update leaves the file readable", async () => {
    const store = new JsonStore(mkdtempSync(join(tmpdir(), "poe2-store-")));
    await store.set("k", { ok: 1 });
    await expect(store.update("k", null, () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(await store.get("k", null)).toEqual({ ok: 1 });
  });
});
