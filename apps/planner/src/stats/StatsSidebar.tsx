import { useMemo, useState } from "react";
import type { StatLine } from "@poe2/engine/build";
import { breakdownFor } from "../calc/breakdown.ts";
import { fmt, usePlanner } from "../context.tsx";
import { Num } from "../ui/Num.tsx";

export function StatsSidebar() {
  const { result, build } = usePlanner();
  if (!result) return <aside className="sidebar meta">Calculating…</aside>;
  const d = result.defence;
  const main = result.skills.find((s) => s.group === build.mainSkill);
  const res = (k: keyof typeof d.resists) => (
    <span className={d.resists[k] < 0 ? "bad" : d.resists[k] >= d.maxResists[k] ? "good" : ""}>
      <Num path={`defence.resists.${k}`} value={d.resists[k]} suffix="%" />
    </span>
  );
  return (
    <aside className="sidebar">
      <section>
        <h4>Offence</h4>
        <Row label="Total DPS"><strong><Num path="totalDps" value={result.totalDps} /></strong></Row>
        {main && (
          <>
            <Row label="Main skill">{main.name}</Row>
            <Row label="Hit DPS"><Num path={`skills.${main.group}.hitDps`} value={main.hitDps} /></Row>
            <Row label="DoT DPS"><Num path={`skills.${main.group}.dotDps`} value={main.dotDps} /></Row>
            <Row label="Average hit"><Num path={`skills.${main.group}.averageHit`} value={main.averageHit} /></Row>
            <Row label="Speed"><Num path={`skills.${main.group}.speed`} value={main.speed} digits={2} />/s</Row>
            <Row label="Crit"><Num path={`skills.${main.group}.critChance`} value={main.critChance} digits={1} suffix="%" /> x<Num path={`skills.${main.group}.critMultiplier`} value={main.critMultiplier} suffix="%" /></Row>
            <Row label="Hit chance"><Num path={`skills.${main.group}.hitChance`} value={main.hitChance} suffix="%" /></Row>
            {main.minions && <Row label="Minions">{main.minions.map((m) => `${m.count}× ${m.name}`).join(", ")}</Row>}
          </>
        )}
      </section>
      <section>
        <h4>Defence</h4>
        <Row label="Life"><Num path="defence.life" value={d.life} /></Row>
        <Row label="Mana"><Num path="defence.mana" value={d.mana} /></Row>
        <Row label="Energy Shield"><Num path="defence.energyShield" value={d.energyShield} /></Row>
        <Row label="Spirit">
          {d.spiritReserved !== undefined && <span className={d.spiritReserved > d.spirit ? "bad" : "meta"}>{fmt(d.spiritReserved)} / </span>}
          <Num path="defence.spirit" value={d.spirit} />
        </Row>
        <Row label="Armour"><Num path="defence.armour" value={d.armour} /></Row>
        <Row label="Evasion"><Num path="defence.evasion" value={d.evasion} /></Row>
        {d.deflection !== undefined && <Row label="Deflection"><Num path="defence.deflection" value={d.deflection} /></Row>}
        <Row label="Block"><Num path="defence.block" value={d.block} suffix="%" /></Row>
        <Row label="Resists">
          <span className="fire">{res("fire")}</span> / <span className="cold">{res("cold")}</span> / <span className="lightning">{res("lightning")}</span> / <span className="chaos">{res("chaos")}</span>
        </Row>
        {d.uncappedResists && (
          <Row label="Uncapped">
            <span className="meta">{d.uncappedResists.fire} / {d.uncappedResists.cold} / {d.uncappedResists.lightning} / {d.uncappedResists.chaos}</span>
          </Row>
        )}
        <Row label="Move speed"><Num path="defence.movementSpeed" value={d.movementSpeed * 100} suffix="%" /></Row>
        {d.accuracy !== undefined && <Row label="Accuracy"><Num path="defence.accuracy" value={d.accuracy} /></Row>}
      </section>
      {d.mitigation && (
        <section>
          <h4>Mitigation <span className="meta">vs level {build.config.enemy.level}</span></h4>
          <Row label="Evade"><Num path="defence.evadeChance" value={d.mitigation.evadeChance} digits={1} suffix="%" /></Row>
          <Row label="Deflect"><Num path="defence.deflectChance" value={d.mitigation.deflectChance} digits={1} suffix="%" /> <span className="meta">({fmt(d.mitigation.deflectPrevented)}% prevented)</span></Row>
          <Row label="Block"><Num path="defence.blockChance" value={d.mitigation.blockChance} digits={1} suffix="%" /></Row>
          {d.mitigation.physicalReduction ? <Row label="Phys. reduction">{fmt(d.mitigation.physicalReduction, 1)}%</Row> : null}
          {d.mitigation.manaBeforeLife ? <Row label="Mana before life">{fmt(d.mitigation.manaBeforeLife)}%</Row> : null}
          {d.mitigation.armourVsHits.map((h) => (
            <Row key={h.hit} label={`Armour vs ${fmt(h.hit)} hit`}>{fmt(h.reduction, 1)}%</Row>
          ))}
        </section>
      )}
      {d.recovery && (
        <section>
          <h4>Recovery /s</h4>
          <Row label="Life regen">{fmt(d.recovery.lifeRegen, 1)}</Row>
          <Row label="Mana regen">{fmt(d.recovery.manaRegen, 1)}</Row>
          <Row label="ES recharge">{fmt(d.recovery.energyShieldRecharge, 1)}</Row>
        </section>
      )}
      <section>
        <h4>Attributes</h4>
        <Row label="Str / Dex / Int">
          <Num path="defence.attributes.str" value={d.attributes.str} /> / <Num path="defence.attributes.dex" value={d.attributes.dex} /> / <Num path="defence.attributes.int" value={d.attributes.int} />
        </Row>
      </section>
      {(result.warnings.length > 0 || result.treeIssues.orphans.length > 0) && (
        <section className="warnings">
          <Warnings list={result.warnings} />
          {result.treeIssues.orphans.length > 0 && <div>⚠ {result.treeIssues.orphans.length} unlinked tree nodes are ignored</div>}
        </section>
      )}
      <div className="meta small-print">Click a number for its breakdown. <sup className="unverified">?</sup> marks numbers resting on formulas not checked in game yet.</div>
    </aside>
  );
}

function Warnings({ list }: { list: string[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, 4);
  return (
    <>
      {shown.map((w, i) => (
        <div key={i}>⚠ {w}</div>
      ))}
      {list.length > 4 && (
        <button className="link-btn" onClick={() => setAll((x) => !x)}>
          {all ? "fewer" : `${list.length - 4} more`}
        </button>
      )}
    </>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="stat-row">
      <span className="label">{label}</span>
      <span>{children}</span>
    </div>
  );
}

const KIND_LABEL: Record<string, string> = { base: "Base", flat: "Added", inc: "Increased / reduced", more: "More / less", override: "Override", conversion: "Conversion" };

export function BreakdownDrawer({ path, onClose }: { path: string; onClose: () => void }) {
  const { result } = usePlanner();
  const line: StatLine | undefined = useMemo(() => breakdownFor(result, path), [result, path]);
  const [sort, setSort] = useState<"kind" | "value">("kind");
  const groups = useMemo(() => {
    const parts = line?.parts ?? [];
    const by = new Map<string, typeof parts>();
    for (const p of parts) {
      const k = p.kind ?? "other";
      by.set(k, [...(by.get(k) ?? []), p]);
    }
    for (const list of by.values()) if (sort === "value") list.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
    return [...by.entries()];
  }, [line, sort]);
  if (!line) return null;
  const unverified = result?.unverified?.includes(path);
  return (
    <div className="drawer" role="dialog">
      <div className="row">
        <h3 className="grow">{line.label ?? path}</h3>
        <button className="secondary small" onClick={onClose}>Close</button>
      </div>
      <div className="big">{fmt(line.value, 2)}</div>
      {line.formula && <div className="formula">{line.formula}</div>}
      {unverified && <div className="warn-bar">This number rests on a formula that hasn't been checked in game yet.</div>}
      <div className="row">
        <span className="meta grow">{line.parts?.length ?? 0} sources · {path}</span>
        <select value={sort} onChange={(e) => setSort(e.target.value as "kind" | "value")}>
          <option value="kind">Game order</option>
          <option value="value">Largest first</option>
        </select>
      </div>
      {groups.map(([kind, parts]) => (
        <div key={kind} className="bd-group">
          <div className="row">
            <strong className="grow">{KIND_LABEL[kind] ?? kind}</strong>
            <span>{kind === "more" ? `x${fmt(parts.reduce((a, p) => a * (1 + p.value / 100), 1), 3)}` : `${fmt(parts.reduce((a, p) => a + p.value, 0), 2)}${kind === "inc" ? "%" : ""}`}</span>
          </div>
          <table>
            <tbody>
              {parts.map((p, i) => (
                <tr key={i}>
                  <td className="num-col">{fmt(p.value, 2)}{kind === "inc" || kind === "more" ? "%" : ""}</td>
                  <td>{p.text ?? ""}</td>
                  <td className="meta">{p.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
