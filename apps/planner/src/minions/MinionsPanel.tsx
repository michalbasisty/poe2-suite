import { useState } from "react";
import type { MinionDetail, SkillResult } from "@poe2/engine/build";
import { fmt, usePlanner } from "../context.tsx";
import { Num } from "../ui/Num.tsx";

/**
 * Everything about each minion type: how many, what level, its defences, every skill it uses with
 * hit, speed, crit, hit chance, damage per type and ailments, and which of the player's
 * modifiers reached it (and whether the engine used them).
 */
export function MinionsPanel() {
  const { build, result, data, dispatch } = usePlanner();
  const groups = build.skills.map((g, i) => ({ g, i, skill: data.skills[g.active.skillId] })).filter((x) => x.skill?.minion);
  if (groups.length === 0) return <div className="empty">No minion skills yet. Add one on the Skills tab (Raise Zombie, Skeletal Warriors, ...).</div>;
  const total = (result?.skills ?? []).filter((s) => s.minions?.length).reduce((a, s) => a + s.totalDps, 0);
  return (
    <div className="minions">
      <div className="row">
        <h3 className="grow">Minions</h3>
        <span className="dps">All minions: {fmt(total)} DPS</span>
      </div>
      {groups.map(({ g, i, skill }) => {
        const r = result?.skills.find((s) => s.group === i);
        return (
          <div key={i} className="card">
            <div className="row wrap">
              <strong className="grow">{skill!.name}</strong>
              <label className="inline">
                Alive
                <input type="number" className="tiny" min={0} placeholder={r?.minionLimit !== undefined ? String(r.minionLimit) : "auto"} value={g.minionCount ?? ""} onChange={(e) => dispatch({ type: "group", index: i, group: { ...g, minionCount: e.target.value === "" ? undefined : Number(e.target.value) } })} />
              </label>
              <label className="inline">
                Level
                <input type="number" className="tiny" min={1} max={100} placeholder="auto" value={g.minionLevel ?? ""} onChange={(e) => dispatch({ type: "group", index: i, group: { ...g, minionLevel: e.target.value === "" ? undefined : Number(e.target.value) } })} />
              </label>
              {r?.minionLimit !== undefined && <span className="meta">limit {r.minionLimit}</span>}
              {r && (
                <span className="dps">
                  <Num path={`skills.${i}.totalDps`} value={r.totalDps} /> DPS
                </span>
              )}
            </div>
            <div className="meta">
              Supports: {g.supports.filter((s) => s.enabled !== false).map((s) => data.skills[s.skillId]?.name ?? s.skillId).join(", ") || "none"}
            </div>
            {!r?.minions?.length && <div className="warn-bar">The engine returned no minion types for this skill (its minion data may not be extracted yet).</div>}
            {r?.minions?.map((m, mi) => <MinionCard key={m.id + mi} m={m} path={`skills.${i}.minions.${mi}`} skill={r} />)}
          </div>
        );
      })}
    </div>
  );
}

function MinionCard({ m, path }: { m: MinionDetail; path: string; skill: SkillResult }) {
  const [showMods, setShowMods] = useState(false);
  const res = (k: keyof MinionDetail["resists"]) => (
    <span className={m.resists[k] < 0 ? "bad" : m.resists[k] >= 75 ? "good" : ""}>
      <Num path={`${path}.resists.${k}`} value={m.resists[k]} suffix="%" />
    </span>
  );
  const applied = m.modifiers?.filter((x) => x.applied).length ?? 0;
  return (
    <div className="minion">
      <div className="row">
        <strong className="grow">
          {m.count} × {m.name} <span className="meta">level {m.level}</span>
        </strong>
        {m.dataSource && <span className={`tag ${m.dataSource === "extracted" ? "" : "warn"}`}>data: {m.dataSource}</span>}
      </div>
      <div className="minion-grid">
        <Stat label="Life" path={`${path}.life`} value={m.life} />
        <Stat label="Energy Shield" path={`${path}.energyShield`} value={m.energyShield} />
        <Stat label="Armour" path={`${path}.armour`} value={m.armour} />
        <Stat label="Evasion" path={`${path}.evasion`} value={m.evasion} />
        <Stat label="Block" path={`${path}.block`} value={m.block} suffix="%" />
        <Stat label="Accuracy" path={`${path}.accuracy`} value={m.accuracy} />
        <Stat label="Move speed" path={`${path}.movementSpeed`} value={m.movementSpeed !== undefined ? m.movementSpeed * 100 : undefined} suffix="%" />
        <div className="stat">
          <span className="label">Resists</span>
          <span>
            <span className="fire">{res("fire")}</span> / <span className="cold">{res("cold")}</span> / <span className="lightning">{res("lightning")}</span> / <span className="chaos">{res("chaos")}</span>
          </span>
        </div>
      </div>
      <table className="minion-skills">
        <thead>
          <tr>
            <th>Skill</th>
            <th>Avg hit</th>
            <th>Damage</th>
            <th>Speed</th>
            <th>Crit</th>
            <th>Hit chance</th>
            <th>Ailments</th>
            <th>DPS (one)</th>
            <th>DPS (all)</th>
          </tr>
        </thead>
        <tbody>
          {m.skills.map((s, si) => {
            const sp = `${path}.skills.${si}`;
            return (
              <tr key={si}>
                <td>
                  {s.name}
                  {s.kind && <span className="tag">{s.kind}</span>}
                  {s.note && (
                    <span className="tag" title={s.note}>
                      unverified
                    </span>
                  )}
                </td>
                <td><Num path={`${sp}.averageHit`} value={s.averageHit} /></td>
                <td>
                  {s.damage
                    ? Object.entries(s.damage).map(([t, d]) => (
                        <div key={t} className={t.toLowerCase()}>
                          {fmt(d!.min)}–{fmt(d!.max)} {t}
                        </div>
                      ))
                    : "-"}
                </td>
                <td><Num path={`${sp}.speed`} value={s.speed} digits={2} />/s</td>
                <td>
                  <Num path={`${sp}.critChance`} value={s.critChance} digits={1} suffix="%" /> x<Num path={`${sp}.critMultiplier`} value={s.critMultiplier} suffix="%" />
                </td>
                <td><Num path={`${sp}.hitChance`} value={s.hitChance} suffix="%" /></td>
                <td>{s.ailments?.map((a) => <div key={a.name}>{a.name} {fmt(a.dps)}</div>) ?? "-"}</td>
                <td><Num path={`${sp}.dps`} value={s.dps} /></td>
                <td><strong><Num path={`${sp}.totalDps`} value={s.totalDps} /></strong></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {m.modifiers && (
        <div>
          <button className="secondary small" onClick={() => setShowMods((x) => !x)}>
            {showMods ? "Hide" : "Show"} modifiers on this minion ({applied} used{m.modifiers.length - applied ? `, ${m.modifiers.length - applied} not calculated` : ""})
          </button>
          {showMods && (
            <table className="mods-table">
              <tbody>
                {m.modifiers.map((x, k) => (
                  <tr key={k} className={x.applied ? "" : "notcalc"}>
                    <td>{x.applied ? "✓" : "✗"}</td>
                    <td>{x.text}</td>
                    <td className="meta">{x.source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

function Stat({ label, path, value, suffix }: { label: string; path: string; value: number | undefined; suffix?: string }) {
  return (
    <div className="stat">
      <span className="label">{label}</span>
      <Num path={path} value={value} suffix={suffix} />
    </div>
  );
}
