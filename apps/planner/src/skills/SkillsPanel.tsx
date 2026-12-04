import { useMemo, useState } from "react";
import type { BuildGem, BuildSkillGroup } from "@poe2/engine/build";
import { usePlanner } from "../context.tsx";
import type { PlannerGem } from "../data/types.ts";
import { nodeView } from "../tree/logic.ts";
import { Num } from "../ui/Num.tsx";

export function SkillsPanel() {
  const { build, dispatch, data, idx, cls } = usePlanner();
  // Skills granted by items and tree nodes, offered as one-click groups.
  const granted = useMemo(() => {
    const out: { skillId: string; source: "item" | "tree"; from: string }[] = [];
    for (const [slot, it] of Object.entries(build.items)) {
      const base = data.bases.find((b) => b.id === it?.baseId);
      for (const s of base?.grantsSkills ?? []) out.push({ skillId: s, source: "item", from: slot });
    }
    for (const id of build.tree.nodes) {
      const n = idx.get(id);
      // Read the node as the selected class does: a class or ascendancy swap can change the grant.
      const view = n ? nodeView(n, cls.name, build.ascendancy) : undefined;
      if (view?.grantedSkill) out.push({ skillId: view.grantedSkill, source: "tree", from: view.name });
    }
    return out.filter((g) => !build.skills.some((s) => s.active.skillId === g.skillId));
  }, [build, data, idx, cls.name]);

  return (
    <div className="skills">
      {build.skills.map((g, i) => (
        <GroupCard key={i} index={i} group={g} />
      ))}
      <div className="row wrap">
        <AddGem placeholder="Add skill gem…" support={false} onPick={(gem) => dispatch({ type: "addGroup", group: { active: { skillId: gem.skillId, level: 20, quality: 0, enabled: true }, supports: [], source: "gem", includeInTotal: true } })} />
        {granted.map((g) => (
          <button key={g.skillId + g.from} className="secondary small" onClick={() => dispatch({ type: "addGroup", group: { active: { skillId: g.skillId, level: 20 }, supports: [], source: g.source, includeInTotal: true, label: g.from } })}>
            + {data.skills[g.skillId]?.name ?? g.skillId} <span className="meta">({g.from})</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function GroupCard({ index, group }: { index: number; group: BuildSkillGroup }) {
  const { build, dispatch, data, result } = usePlanner();
  const skill = data.skills[group.active.skillId];
  const r = result?.skills.find((s) => s.group === index);
  const set = (g: Partial<BuildSkillGroup>) => dispatch({ type: "group", index, group: { ...group, ...g } });
  const setSupport = (i: number, s: BuildGem | null) => set({ supports: s ? group.supports.map((x, j) => (j === i ? s : x)) : group.supports.filter((_, j) => j !== i) });
  const main = build.mainSkill === index;
  return (
    <div className={`card group ${main ? "main" : ""}`}>
      <div className="row">
        <label className="check" title="Main skill: shown in the sidebar">
          <input type="radio" checked={main} onChange={() => dispatch({ type: "mainSkill", index })} />
        </label>
        <strong className="grow">
          {skill?.name ?? group.active.skillId}
          {skill?.minion && <span className="tag">minion</span>}
          {group.source && group.source !== "gem" && <span className="tag">{group.source}{group.label ? `: ${group.label}` : ""}</span>}
        </strong>
        {r && (
          <span className="dps">
            <Num path={`skills.${index}.totalDps`} value={r.totalDps} /> DPS
          </span>
        )}
        <button className="secondary small" title="Move up" onClick={() => dispatch({ type: "moveGroup", index, to: index - 1 })}>↑</button>
        <button className="secondary small" title="Move down" onClick={() => dispatch({ type: "moveGroup", index, to: index + 1 })}>↓</button>
        <button className="secondary small" onClick={() => dispatch({ type: "removeGroup", index })}>✕</button>
      </div>
      <GemRow gem={group.active} maxLevel={skill?.maxLevel ?? 20} onChange={(active) => set({ active })} />
      {group.supports.map((s, i) => (
        <GemRow key={i} gem={s} support maxLevel={data.skills[s.skillId]?.maxLevel ?? 5} onChange={(g) => setSupport(i, g)} onRemove={() => setSupport(i, null)} />
      ))}
      <div className="row wrap">
        <AddGem placeholder="Add support…" support onPick={(gem) => set({ supports: [...group.supports, { skillId: gem.skillId, level: data.skills[gem.skillId]?.maxLevel ?? 1, enabled: true }] })} />
        <label className="check">
          <input type="checkbox" checked={group.includeInTotal !== false} onChange={(e) => set({ includeInTotal: e.target.checked })} /> In total DPS
        </label>
        {skill?.minion && (
          <>
            <label className="inline">
              Minions alive
              <input type="number" className="tiny" min={0} placeholder="auto" value={group.minionCount ?? ""} onChange={(e) => set({ minionCount: e.target.value === "" ? undefined : Number(e.target.value) })} />
            </label>
            <label className="inline">
              Minion level
              <input type="number" className="tiny" min={1} max={100} placeholder="auto" value={group.minionLevel ?? ""} onChange={(e) => set({ minionLevel: e.target.value === "" ? undefined : Number(e.target.value) })} />
            </label>
          </>
        )}
      </div>
      {r && (
        <div className="meta stats-line">
          Hit <Num path={`skills.${index}.averageHit`} value={r.averageHit} /> · speed <Num path={`skills.${index}.speed`} value={r.speed} digits={2} />/s · crit <Num path={`skills.${index}.critChance`} value={r.critChance} digits={1} suffix="%" /> x<Num path={`skills.${index}.critMultiplier`} value={r.critMultiplier} suffix="%" /> · hit chance <Num path={`skills.${index}.hitChance`} value={r.hitChance} suffix="%" /> · hit DPS <Num path={`skills.${index}.hitDps`} value={r.hitDps} /> · DoT <Num path={`skills.${index}.dotDps`} value={r.dotDps} />
          {r.minions && <> · {r.minions.reduce((a, m) => a + m.count, 0)} minions (see Minions tab)</>}
        </div>
      )}
    </div>
  );
}

function GemRow({ gem, support, maxLevel, onChange, onRemove }: { gem: BuildGem; support?: boolean; maxLevel: number; onChange: (g: BuildGem) => void; onRemove?: () => void }) {
  const { data } = usePlanner();
  const name = data.skills[gem.skillId]?.name ?? gem.skillId;
  return (
    <div className={`gem-row ${gem.enabled === false ? "off" : ""} ${support ? "support" : "active"}`}>
      <input type="checkbox" checked={gem.enabled !== false} onChange={(e) => onChange({ ...gem, enabled: e.target.checked })} title="Enabled" />
      <span className="grow">{name}</span>
      <label className="inline">
        lvl
        <input type="number" className="tiny" min={1} max={Math.max(maxLevel, 40)} value={gem.level} onChange={(e) => onChange({ ...gem, level: Number(e.target.value) })} />
      </label>
      {!support && (
        <label className="inline">
          q
          <input type="number" className="tiny" min={0} max={30} value={gem.quality ?? 0} onChange={(e) => onChange({ ...gem, quality: Number(e.target.value) })} />
        </label>
      )}
      {onRemove && <button className="secondary small" onClick={onRemove}>✕</button>}
    </div>
  );
}

let listId = 0;
function AddGem({ placeholder, support, onPick }: { placeholder: string; support: boolean; onPick: (g: PlannerGem) => void }) {
  const { data } = usePlanner();
  const [q, setQ] = useState("");
  const [id] = useState(() => `gems-${support ? "s" : "a"}-${listId++}`);
  const gems = useMemo(() => data.gems.filter((g) => g.support === support), [data, support]);
  const pick = (v: string) => {
    const gem = gems.find((g) => g.name.toLowerCase() === v.toLowerCase());
    if (gem) {
      onPick(gem);
      setQ("");
    } else setQ(v);
  };
  return (
    <>
      <input list={id} placeholder={placeholder} value={q} onChange={(e) => pick(e.target.value)} className="gem-search" />
      <datalist id={id}>
        {gems.map((g) => (
          <option key={g.id} value={g.name} />
        ))}
      </datalist>
    </>
  );
}
