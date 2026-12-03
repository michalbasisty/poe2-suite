import { rotationOf, type Rotation } from "@poe2/engine";
import { fmt, usePlanner } from "../context.tsx";

/**
 * The rotation as a time budget: the Skills tab says what each skill does per second; this says what
 * a sequence of them averages once every button costs time. Assumptions are stated, not hidden.
 */
export function RotationPanel() {
  const { build, dispatch, result } = usePlanner();
  if (!result) return <div className="meta">Calculating…</div>;
  const rotation = rotationOf(result, (g) => build.skills[g]?.usesPerCycle ?? 1);
  const scheduled = rotation.slots.some((s) => s.uses > 0);
  if (!rotation.slots.length && !rotation.passive.length) {
    return <div className="meta">Add a damaging skill in the Skills tab; support gems, auras and buffs take no time and deal no damage of their own.</div>;
  }
  if (!scheduled) {
    return (
      <div>
        <p className="meta">
          {rotation.passive.length && !rotation.slots.length
            ? "This build only summons minions. They attack on their own, so there is no sequence of buttons to time."
            : "Every skill is set to no uses. Give at least one a use count to see the cycle."}
        </p>
        {rotation.passive.length > 0 && (
          <div className="rot-summary">
            <Stat label="Minions" value={`${fmt(rotation.passiveDps)} DPS`} hint={rotation.passive.map((p) => p.name).join(", ")} />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="rotation">
      <div className="rot-summary">
        <Stat label="Cycle" value={`${fmt(rotation.cycleTime, 1)} s`} hint={`${rotation.slots.reduce((a, s) => a + s.uses, 0)} uses`} />
        <Stat label="Damage per cycle" value={fmt(rotation.cycleDamage)} />
        <Stat label="Average DPS" value={fmt(rotation.dps)} hint="one cycle, repeated" />
        <Stat label="Sidebar DPS" value={fmt(rotation.unbudgetedDps)} hint="scheduled skills at 100% uptime" />
        {rotation.passiveDps > 0 && <Stat label="Minions" value={`+${fmt(rotation.passiveDps)}`} hint="always attacking, not scheduled" />}
      </div>
      <p className="meta">
        Assumes no cooldowns and no mana or spirit limits, a DoT that runs for its own duration after each cast (or to the
        end of the cycle when the game data has no duration), and an enemy that stays inside the damage. Times come from
        each skill's own cast or attack rate.
        {rotation.passiveDps > 0 && " Minion damage is added on top: minions keep attacking while you cast."}
      </p>
      {rotation.instant && <p className="bad">These skills have no cast or attack time in the game data, so nothing can be scheduled.</p>}

      <Timeline rotation={rotation} />

      <table className="rot-table">
        <thead>
          <tr>
            <th>Skill</th>
            <th className="num-col">Uses</th>
            <th className="num-col">Time</th>
            <th className="num-col">Hit</th>
            <th className="num-col">DoT</th>
            <th className="num-col">Per cycle</th>
            <th className="num-col">Share</th>
          </tr>
        </thead>
        <tbody>
          {rotation.slots.map((slot) => (
            <tr key={slot.group} className={slot.uses ? "" : "unused"}>
              <td>{slot.name}</td>
              <td className="num-col">
                <input
                  type="number"
                  className="tiny"
                  min={0}
                  max={50}
                  value={build.skills[slot.group]?.usesPerCycle ?? 1}
                  onChange={(e) => {
                    const group = build.skills[slot.group];
                    if (group) dispatch({ type: "group", index: slot.group, group: { ...group, usesPerCycle: Math.max(0, Math.min(50, Math.round(Number(e.target.value) || 0))) } });
                  }}
                />
              </td>
              <td className="num-col">{fmt(slot.uses * slot.useTime, 1)} s</td>
              <td className="num-col">{fmt(slot.hitDamage)}</td>
              <td className="num-col">{fmt(slot.dotDamage)}</td>
              <td className="num-col">{fmt(slot.totalDamage)}</td>
              <td className="num-col">{fmt(slot.share * 100, 0)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="meta">
        Order is the skill list order (Skills tab, ↑ / ↓). Set a skill to 0 uses to see the cycle without it.
      </p>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rot-stat">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {hint && <div className="meta">{hint}</div>}
    </div>
  );
}

const ROW = 26;
const LABEL = 130;
const WIDTH = 720;
const HEIGHT_PAD = 22;

/** One row per skill: a block per use, and a band where its DoT is running. */
function Timeline({ rotation }: { rotation: Rotation }) {
  const height = rotation.slots.length * ROW + HEIGHT_PAD;
  const plot = WIDTH - LABEL - 8;
  const scale = rotation.cycleTime > 0 ? plot / rotation.cycleTime : 0;
  const ticks = axisTicks(rotation.cycleTime);
  return (
    <svg className="rot-timeline" viewBox={`0 0 ${WIDTH} ${height}`} role="img" aria-label="Rotation timeline">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={LABEL + t * scale} x2={LABEL + t * scale} y1={0} y2={rotation.slots.length * ROW} className="tl-grid" />
          <text x={LABEL + t * scale} y={rotation.slots.length * ROW + 14} className="tl-tick">
            {t}s
          </text>
        </g>
      ))}
      {rotation.slots.map((slot, i) => {
        const y = i * ROW;
        return (
          <g key={slot.group}>
            <text x={0} y={y + 15} className="tl-name">
              {slot.name.length > 18 ? `${slot.name.slice(0, 17)}…` : slot.name}
            </text>
            {slot.dotWindows.map(([from, to], n) => (
              <rect key={`d${n}`} x={LABEL + from * scale} y={y + 15} width={Math.max(1, (to - from) * scale)} height={5} rx={2} className="tl-dot" />
            ))}
            {slot.starts.map((start, n) => (
              <rect key={n} x={LABEL + start * scale} y={y + 3} width={Math.max(2, slot.useTime * scale - 1)} height={11} rx={2} className="tl-hit" />
            ))}
          </g>
        );
      })}
    </svg>
  );
}

/** Tick marks at a readable step: ~5 across the cycle. */
function axisTicks(cycleTime: number): number[] {
  if (cycleTime <= 0) return [];
  const rough = cycleTime / 5;
  const step = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60].find((s) => s >= rough) ?? Math.ceil(rough);
  const out: number[] = [];
  for (let t = 0; t <= cycleTime + 1e-9; t += step) out.push(Math.round(t * 100) / 100);
  return out;
}
