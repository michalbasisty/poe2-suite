/**
 * Client-side limiter for GGG's rate-limit headers.
 *
 * Every response from the trade API carries:
 *   X-Rate-Limit-Policy: trade-search-request-limit
 *   X-Rate-Limit-Rules:  Account,Ip
 *   X-Rate-Limit-Ip:       5:10:60,15:60:300,30:300:1800   (maxHits:periodSec:penaltySec, per tier)
 *   X-Rate-Limit-Ip-State: 1:10:0,1:60:0,1:300:0           (currentHits:periodSec:restrictedSec)
 * and, on HTTP 429, Retry-After: <seconds>.
 *
 * Breaking a limit gets you locked out for the penalty time (often 30+ minutes), so we
 * stay strictly below each tier, wait instead of firing, and never retry into a 429.
 */

export interface RateTier {
  maxHits: number;
  periodSec: number;
  penaltySec: number;
}

export interface RateRule {
  name: string;
  tiers: RateTier[];
}

export interface PolicyStatus {
  policy: string;
  rules: { name: string; tiers: (RateTier & { used: number })[] }[];
  restrictedUntil: number;
  queued: number;
}

export type HeaderGetter = (name: string) => string | null;

export class RateLimitedError extends Error {
  constructor(
    public readonly policy: string,
    public readonly retryAfterSec: number,
  ) {
    super(`Rate limited by pathofexile.com (${policy}); retry in ${retryAfterSec}s`);
    this.name = "RateLimitedError";
  }
}

export function parseTiers(header: string | null): RateTier[] {
  if (!header) return [];
  return header
    .split(",")
    .map((t) => t.trim().split(":").map(Number))
    .filter((p) => p.length >= 3 && p.every((n) => Number.isFinite(n)))
    .map(([maxHits, periodSec, penaltySec]) => ({ maxHits: maxHits!, periodSec: periodSec!, penaltySec: penaltySec! }));
}

interface StateTier {
  current: number;
  periodSec: number;
  restrictedSec: number;
}

function parseState(header: string | null): StateTier[] {
  return parseTiers(header).map((t) => ({ current: t.maxHits, periodSec: t.periodSec, restrictedSec: t.penaltySec }));
}

export interface LimiterOptions {
  /** Keep this many hits of headroom under each tier. Default 1. */
  safetyMargin?: number;
  /** Before we have seen any headers, assume this tier. */
  initialTier?: RateTier;
  /** If the next slot is further away than this, fail with RateLimitedError instead of waiting. Default 30s. */
  maxWaitMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** Limits one bucket (one policy, e.g. "search" or "fetch"). Requests are serialised. */
export class PolicyLimiter {
  private rules: RateRule[] = [];
  private hits: number[] = [];
  private restrictedUntil = 0;
  private chain: Promise<unknown> = Promise.resolve();
  private queued = 0;
  policy: string;
  private readonly margin: number;
  private readonly maxWaitMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(name: string, opts: LimiterOptions = {}) {
    this.policy = name;
    this.margin = opts.safetyMargin ?? 1;
    this.maxWaitMs = opts.maxWaitMs ?? 30_000;
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    // Conservative default until the server tells us the real limits.
    const initial = opts.initialTier ?? { maxHits: 3, periodSec: 5, penaltySec: 0 };
    this.rules = [{ name: "initial", tiers: [initial] }];
  }

  /** Milliseconds to wait before the next request is safe. 0 = go now. */
  waitTime(): number {
    const now = this.now();
    let wait = Math.max(0, this.restrictedUntil - now);
    for (const rule of this.rules) {
      for (const tier of rule.tiers) {
        const windowMs = tier.periodSec * 1000;
        const inWindow = this.hits.filter((t) => t > now - windowMs).sort((a, b) => a - b);
        const allowed = Math.max(1, tier.maxHits - this.margin);
        if (inWindow.length >= allowed) {
          // Wait until enough old hits fall out of the window.
          const oldest = inWindow[inWindow.length - allowed]!;
          wait = Math.max(wait, oldest + windowMs - now + 50);
        }
      }
    }
    return wait;
  }

  /** Run `fn` when the limits allow it. `fn` must return the response headers. */
  schedule<T>(fn: () => Promise<{ value: T; headers: HeaderGetter; status: number }>): Promise<T> {
    this.queued++;
    const run = async (): Promise<T> => {
      this.queued--;
      for (;;) {
        const w = this.waitTime();
        if (w <= 0) break;
        if (w > this.maxWaitMs) throw new RateLimitedError(this.policy, Math.ceil(w / 1000));
        await this.sleep(w);
      }
      this.hits.push(this.now());
      const res = await fn();
      this.update(res.headers, res.status);
      if (res.status === 429) {
        const retry = Number(res.headers("retry-after")) || 60;
        throw new RateLimitedError(this.policy, retry);
      }
      return res.value;
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  /** Learn limits and server-side counters from a response. */
  update(headers: HeaderGetter, status: number): void {
    const policy = headers("x-rate-limit-policy");
    if (policy) this.policy = policy;
    const ruleNames = (headers("x-rate-limit-rules") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (ruleNames.length) {
      const rules: RateRule[] = [];
      const now = this.now();
      for (const name of ruleNames) {
        const tiers = parseTiers(headers(`x-rate-limit-${name}`));
        if (!tiers.length) continue;
        rules.push({ name, tiers });
        const state = parseState(headers(`x-rate-limit-${name}-state`));
        for (const s of state) {
          if (s.restrictedSec > 0) this.restrictedUntil = Math.max(this.restrictedUntil, now + s.restrictedSec * 1000);
          // If the server counted more hits than we did (other tabs, other tools on the same
          // IP/account), pad our log so we respect its view.
          const ours = this.hits.filter((t) => t > now - s.periodSec * 1000).length;
          for (let i = ours; i < s.current; i++) this.hits.push(now);
        }
      }
      if (rules.length) this.rules = rules;
    }
    if (status === 429) {
      const retry = Number(headers("retry-after")) || 60;
      this.restrictedUntil = Math.max(this.restrictedUntil, this.now() + retry * 1000);
    }
    // Keep the log bounded to the longest window we know about.
    const longest = Math.max(...this.rules.flatMap((r) => r.tiers.map((t) => t.periodSec)), 60) * 1000;
    const cutoff = this.now() - longest;
    this.hits = this.hits.filter((t) => t > cutoff);
  }

  status(): PolicyStatus {
    const now = this.now();
    return {
      policy: this.policy,
      restrictedUntil: this.restrictedUntil,
      queued: this.queued,
      rules: this.rules.map((r) => ({
        name: r.name,
        tiers: r.tiers.map((t) => ({ ...t, used: this.hits.filter((h) => h > now - t.periodSec * 1000).length })),
      })),
    };
  }
}
