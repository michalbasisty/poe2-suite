import { describe, expect, it } from "vitest";
import { PolicyLimiter, RateLimitedError, parseTiers } from "../src/trade/ratelimit.ts";

function fakeClock() {
  let t = 1_000_000;
  return { now: () => t, sleep: async (ms: number) => void (t += ms), advance: (ms: number) => (t += ms) };
}
const headers = (h: Record<string, string>) => (n: string) => h[n.toLowerCase()] ?? null;

describe("parseTiers", () => {
  it("parses GGG's tier format", () => {
    expect(parseTiers("5:10:60,15:60:300")).toEqual([
      { maxHits: 5, periodSec: 10, penaltySec: 60 },
      { maxHits: 15, periodSec: 60, penaltySec: 300 },
    ]);
    expect(parseTiers(null)).toEqual([]);
  });
});

describe("PolicyLimiter", () => {
  const h = headers({
    "x-rate-limit-policy": "trade-search-request-limit",
    "x-rate-limit-rules": "Ip",
    "x-rate-limit-ip": "3:10:60",
    "x-rate-limit-ip-state": "1:10:0",
  });

  it("waits instead of exceeding a tier", async () => {
    const c = fakeClock();
    const lim = new PolicyLimiter("search", { now: c.now, sleep: c.sleep, maxWaitMs: 60_000 });
    const start = c.now();
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      await lim.schedule(async () => {
        times.push(c.now() - start);
        return { value: i, headers: h, status: 200 };
      });
    }
    // 3 hits / 10 s with margin 1 => 2 per 10 s window.
    expect(times[0]).toBe(0);
    expect(times[1]).toBe(0);
    expect(times[2]).toBeGreaterThanOrEqual(10_000);
    expect(times[4]).toBeGreaterThanOrEqual(20_000);
    expect(lim.status().policy).toBe("trade-search-request-limit");
  });

  it("respects the server's hit count when it is higher than ours", () => {
    const c = fakeClock();
    const lim = new PolicyLimiter("search", { now: c.now, sleep: c.sleep });
    lim.update(headers({ "x-rate-limit-rules": "Ip", "x-rate-limit-ip": "3:10:60", "x-rate-limit-ip-state": "3:10:0" }), 200);
    expect(lim.waitTime()).toBeGreaterThan(9_000);
  });

  it("honours an active restriction and fails fast when it is long", async () => {
    const c = fakeClock();
    const lim = new PolicyLimiter("search", { now: c.now, sleep: c.sleep, maxWaitMs: 5_000 });
    lim.update(headers({ "x-rate-limit-rules": "Ip", "x-rate-limit-ip": "3:10:600", "x-rate-limit-ip-state": "4:10:600" }), 200);
    await expect(lim.schedule(async () => ({ value: 1, headers: h, status: 200 }))).rejects.toBeInstanceOf(RateLimitedError);
  });

  it("turns a 429 into RateLimitedError and blocks until Retry-After", async () => {
    const c = fakeClock();
    const lim = new PolicyLimiter("search", { now: c.now, sleep: c.sleep });
    const r429 = headers({ "retry-after": "120" });
    await expect(lim.schedule(async () => ({ value: 0, headers: r429, status: 429 }))).rejects.toMatchObject({
      retryAfterSec: 120,
    });
    expect(lim.waitTime()).toBeGreaterThanOrEqual(119_000);
  });
});
