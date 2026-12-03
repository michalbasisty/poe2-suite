import { useState } from "react";
import type { BuildConfig } from "@poe2/engine/build";
import { usePlanner } from "../context.tsx";

const RESISTS = ["Physical", "Fire", "Cold", "Lightning", "Chaos"] as const;
const COMMON_COUNTERS = ["Power Charges", "Frenzy Charges", "Endurance Charges", "Rage", "Withered stacks", "Corpses nearby"];
const prettyCondition = (k: string) => {
  const s = k.replace(/_/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export function ConfigPanel() {
  const { build, dispatch, result } = usePlanner();
  const c = build.config;
  const set = (patch: Partial<BuildConfig>) => dispatch({ type: "config", config: { ...c, ...patch } });
  const setEnemy = (patch: Partial<BuildConfig["enemy"]>) => set({ enemy: { ...c.enemy, ...patch } });
  const conditions = [...new Set([...(result?.conditionsAvailable ?? []), ...c.conditions])].sort();
  const [custom, setCustom] = useState("");

  return (
    <div className="config">
      <div className="card">
        <h3>Enemy</h3>
        <div className="row wrap">
          <label>
            Level
            <input type="number" min={1} max={100} value={c.enemy.level} onChange={(e) => setEnemy({ level: Number(e.target.value) })} />
          </label>
          <label className="check">
            <input type="checkbox" checked={!!c.enemy.isBoss} onChange={(e) => setEnemy({ isBoss: e.target.checked })} /> Boss
          </label>
          <label>
            Armour
            <input type="number" min={0} value={c.enemy.armour} onChange={(e) => setEnemy({ armour: Number(e.target.value) })} />
          </label>
          <label>
            Evasion
            <input type="number" min={0} value={c.enemy.evasion} onChange={(e) => setEnemy({ evasion: Number(e.target.value) })} />
          </label>
        </div>
        <div className="row wrap">
          {RESISTS.map((r) => (
            <label key={r} className={r.toLowerCase()}>
              {r} resist %
              <input type="number" value={c.enemy.resists[r] ?? 0} onChange={(e) => setEnemy({ resists: { ...c.enemy.resists, [r]: Number(e.target.value) } })} />
            </label>
          ))}
        </div>
        <div className="row">
          <button className="secondary small" onClick={() => setEnemy({ level: 83, isBoss: false, armour: 0, evasion: 0, resists: {} })}>Map enemy</button>
          <button className="secondary small" onClick={() => setEnemy({ level: 84, isBoss: true, resists: { Fire: 30, Cold: 30, Lightning: 30, Chaos: 20 } })}>Pinnacle boss</button>
          <span className="meta">Presets are placeholders until boss numbers are checked for 1.0.</span>
        </div>
      </div>

      <div className="card">
        <h3>Conditions</h3>
        {conditions.length === 0 && <div className="meta">The build's stats mention no conditions yet.</div>}
        <div className="cond-list">
          {conditions.map((k) => (
            <label key={k} className="check">
              <input type="checkbox" checked={c.conditions.includes(k)} onChange={(e) => set({ conditions: e.target.checked ? [...c.conditions, k] : c.conditions.filter((x) => x !== k) })} /> {prettyCondition(k)}
            </label>
          ))}
        </div>
      </div>

      <div className="card">
        <h3>Charges, stacks and buffs</h3>
        <div className="row wrap">
          {[...new Set([...COMMON_COUNTERS, ...Object.keys(c.counters)])].map((k) => (
            <label key={k}>
              {k}
              <input type="number" min={0} value={c.counters[k] ?? 0} onChange={(e) => set({ counters: { ...c.counters, [k]: Number(e.target.value) } })} />
            </label>
          ))}
        </div>
        <div className="row">
          <input placeholder="Other counter name" value={custom} onChange={(e) => setCustom(e.target.value)} />
          <button className="secondary small" disabled={!custom.trim()} onClick={() => { set({ counters: { ...c.counters, [custom.trim()]: 1 } }); setCustom(""); }}>
            Add
          </button>
        </div>
      </div>
    </div>
  );
}
