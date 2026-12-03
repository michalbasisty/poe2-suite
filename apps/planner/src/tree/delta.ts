/**
 * What a passive node would change, for the tree tooltip: the current result against the same build
 * with that node (and its path) taken, or without it when the node is allocated and would be removed.
 * Pure so the comparison rules are testable without the canvas.
 */
import type { BuildResult } from "@poe2/engine/build";

export interface DeltaRow {
  label: string;
  before: number;
  after: number;
  digits?: number;
  suffix?: string;
  /** Change relative to `before`, in percent, for the DPS row. */
  percent?: number;
}

const RESISTS = ["fire", "cold", "lightning", "chaos"] as const;

export function deltaRows(a: BuildResult, b: BuildResult): DeltaRow[] {
  const rows: DeltaRow[] = [];
  const push = (label: string, before: number, after: number, digits = 0, suffix = "") => {
    // Half a point for percentages (resists move in whole percent), a whole point for the rest.
    if (Math.abs(after - before) >= (suffix === "%" ? 0.5 : 1)) rows.push({ label, before, after, digits, suffix });
  };
  push("Total DPS", a.totalDps, b.totalDps);
  if (rows.length && a.totalDps > 0) rows[0]!.percent = ((b.totalDps - a.totalDps) / a.totalDps) * 100;
  push("Life", a.defence.life, b.defence.life);
  push("Energy shield", a.defence.energyShield, b.defence.energyShield);
  push("Armour", a.defence.armour, b.defence.armour);
  push("Evasion", a.defence.evasion, b.defence.evasion);
  push("Spirit", a.defence.spirit, b.defence.spirit);
  for (const k of RESISTS) push(`${k[0]!.toUpperCase()}${k.slice(1)} res`, a.defence.resists[k], b.defence.resists[k], 0, "%");
  return rows.slice(0, 7);
}

/** "+1,240", "-3", "+12.5": the number as the tooltip prints it. */
export function formatDelta(n: number, digits = 0): string {
  const rounded = digits ? Number(n.toFixed(digits)) : Math.round(n);
  const text = Math.abs(rounded) >= 1000 ? rounded.toLocaleString("en-US") : String(rounded);
  return rounded > 0 ? `+${text}` : text;
}
