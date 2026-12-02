import { breakdownFor } from "../calc/breakdown.ts";
import { fmt, usePlanner } from "../context.tsx";

/**
 * A number from the BuildResult. When the result has a breakdown for its path it is clickable and
 * opens the breakdown; when the number rests on an unchecked formula it gets a small marker.
 */
export function Num({ path, value, digits = 0, suffix = "" }: { path: string; value: number | undefined; digits?: number; suffix?: string }) {
  const { result, showBreakdown } = usePlanner();
  const has = !!breakdownFor(result, path);
  const unverified = result?.unverified?.includes(path);
  const text = `${fmt(value, digits)}${suffix}`;
  return (
    <span className={`num${has ? " link" : ""}`} title={unverified ? "Formula not checked in game yet" : has ? "Show breakdown" : undefined} onClick={has ? () => showBreakdown(path) : undefined}>
      {text}
      {unverified && <sup className="unverified">?</sup>}
    </span>
  );
}
