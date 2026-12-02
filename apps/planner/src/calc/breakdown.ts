import type { BuildResult, StatLine } from "@poe2/engine/build";

/** DefenceResult.breakdown keys for the planner's "defence.*" paths. */
const DEFENCE_KEYS: Record<string, string> = {
  "resists.fire": "fireResist",
  "resists.cold": "coldResist",
  "resists.lightning": "lightningResist",
  "resists.chaos": "chaosResist",
  "attributes.str": "str",
  "attributes.dex": "dex",
  "attributes.int": "int",
};

/**
 * The breakdown for a number by its path. Skill and minion numbers live in result.breakdowns;
 * defences in result.defence.breakdown. Parts without a kind get one from the engine's
 * "increased %" / "more x" convention, with "more" turned into percent.
 */
export function breakdownFor(result: BuildResult | undefined, path: string): StatLine | undefined {
  if (!result) return undefined;
  const direct = result.breakdowns?.[path];
  if (direct) return direct;
  if (!path.startsWith("defence.")) return undefined;
  const rest = path.slice("defence.".length);
  const line = result.defence.breakdown?.[DEFENCE_KEYS[rest] ?? rest];
  if (!line) return undefined;
  return {
    ...line,
    parts: line.parts?.map((p) => {
      if (p.kind) return p;
      if (p.source === "increased %") return { ...p, kind: "inc" as const, source: "Total increased / reduced" };
      if (p.source === "more x") return { ...p, kind: "more" as const, value: (p.value - 1) * 100, source: "Total more / less" };
      return { ...p, kind: "flat" as const };
    }),
  };
}
