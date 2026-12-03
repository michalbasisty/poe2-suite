import { useEffect, useMemo, useRef, useState } from "react";
import type { BuildItem, BuildResult, ItemSlot } from "@poe2/engine/build";
import { calculate } from "../calc/index.ts";
import { fmt, usePlanner } from "../context.tsx";
import { canRoll, classesForSlot, rolledText } from "../data/mods.ts";
import type { PlannerBase, PlannerMod } from "../data/types.ts";

const SLOTS: ItemSlot[] = ["Weapon 1", "Offhand 1", "Weapon 2", "Offhand 2", "Helmet", "Body Armour", "Gloves", "Boots", "Amulet", "Ring 1", "Ring 2", "Belt", "Flask 1", "Flask 2", "Charm 1", "Charm 2", "Charm 3"];
const RARITIES: BuildItem["rarity"][] = ["Normal", "Magic", "Rare", "Unique"];
const KIND_OF: Record<string, NonNullable<BuildItem["mods"][number]["kind"]>> = { prefix: "explicit", suffix: "explicit", unique: "explicit", corrupted: "implicit", implicit: "implicit", enchantment: "enchant" };

export function ItemsPanel() {
  const { build, idx } = usePlanner();
  const [slot, setSlot] = useState<ItemSlot>("Body Armour");
  const jewelSlots = Object.keys(build.items).filter((s) => s.startsWith("Jewel")) as ItemSlot[];
  const sockets = build.tree.nodes.filter((id) => idx.get(id)?.kind === "jewel");
  const jewelSlotNames = sockets.map((id) => (build.tree.jewels?.[id] ?? `Jewel ${id}`) as ItemSlot);
  const all = [...SLOTS, ...new Set([...jewelSlotNames, ...jewelSlots])];
  return (
    <div className="items">
      <div className="slot-list">
        {all.map((s) => {
          const it = build.items[s];
          return (
            <button key={s} className={`slot ${s === slot ? "active" : ""} ${it ? it.rarity.toLowerCase() : "empty"}`} onClick={() => setSlot(s)}>
              <span className="slot-name">{s}</span>
              <span className="slot-item">{it ? it.name || it.uniqueName || "item" : "empty"}</span>
            </button>
          );
        })}
        {sockets.length === 0 && <div className="meta">Take jewel sockets on the tree to add jewels.</div>}
      </div>
      <ItemEditor key={slot} slot={slot} />
    </div>
  );
}

function ItemEditor({ slot }: { slot: ItemSlot }) {
  const { data, build, dispatch } = usePlanner();
  const item = build.items[slot];
  const set = (next: BuildItem | undefined) => dispatch({ type: "item", slot, item: next });
  const classRe = classesForSlot(slot);
  const bases = useMemo(() => data.bases.filter((b) => classRe.test(b.itemClass)).sort((a, b) => a.itemClass.localeCompare(b.itemClass) || b.req.level - a.req.level), [data, slot]);
  const base = item ? data.bases.find((b) => b.id === item.baseId) : undefined;
  const modIndex = useMemo(() => new Map(data.mods.map((m) => [m.id, m])), [data]);
  const [baseQuery, setBaseQuery] = useState("");
  const [pasteError, setPasteError] = useState<string>();
  const [pasteWarnings, setPasteWarnings] = useState<string[]>([]);

  /** Read a copied item from the clipboard, resolve its mods to ids on the server, set it here. */
  const pasteItem = async () => {
    setPasteError(undefined);
    setPasteWarnings([]);
    try {
      const text = await navigator.clipboard.readText();
      const r = await fetch("/api/planner/item", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
      const j = (await r.json()) as { item?: BuildItem; error?: string; warnings?: string[] };
      if (!r.ok || !j.item) throw new Error(j.error ?? `HTTP ${r.status}`);
      set(j.item);
      // Lines the import could not turn into a mod: say so instead of quietly dropping them.
      setPasteWarnings(j.warnings ?? []);
    } catch (e) {
      setPasteError((e as Error).message);
    }
  };

  if (!item) {
    const q = baseQuery.toLowerCase();
    const shown = bases.filter((b) => !q || b.name.toLowerCase().includes(q) || b.itemClass.toLowerCase().includes(q)).slice(0, 80);
    return (
      <div className="editor">
        <h3>{slot}: pick a base</h3>
        <div className="row">
          <button className="secondary small" onClick={() => void pasteItem()}>
            Paste item (Ctrl+C)
          </button>
          {pasteError && <span className="bad">{pasteError}</span>}
        </div>
        <input placeholder="Search bases" value={baseQuery} onChange={(e) => setBaseQuery(e.target.value)} autoFocus />
        <div className="base-list">
          {shown.map((b) => (
            <button key={b.id} className="secondary base-row" onClick={() => set(newItem(b))}>
              <span>{b.name}</span>
              <span className="meta">{b.itemClass} · lvl {b.req.level} {propSummary(b)}</span>
            </button>
          ))}
          {bases.length === 0 && <div className="meta">No bases for this slot in the data.</div>}
        </div>
      </div>
    );
  }

  const mods = item.mods.map((m, i) => ({ ...m, i, mod: modIndex.get(m.id) }));
  const prefixes = mods.filter((m) => m.mod?.gen === "prefix").length;
  const suffixes = mods.filter((m) => m.mod?.gen === "suffix").length;
  const limit = item.rarity === "Magic" ? 1 : item.rarity === "Rare" ? 3 : item.rarity === "Unique" ? Infinity : 0;
  const update = (patch: Partial<BuildItem>) => set({ ...item, ...patch });
  const setModValue = (i: number, si: number, v: number) => {
    const next = item.mods.map((m, j) => {
      if (j !== i) return m;
      const mod = modIndex.get(m.id);
      const values = [...(m.values ?? mod?.stats.map((s) => Math.round((s.min + s.max) / 2)) ?? [])];
      values[si] = v;
      return { ...m, values };
    });
    update({ mods: next });
  };

  return (
    <div className="editor">
      <div className="row">
        <h3 className="grow">
          {slot}: {base?.name ?? item.baseId}
        </h3>
        <button className="secondary small" onClick={() => void pasteItem()}>Paste item (Ctrl+C)</button>
        <button className="secondary small" onClick={() => set(undefined)}>Remove item</button>
      </div>
      {pasteError && <div className="bad">{pasteError}</div>}
      {pasteWarnings.length > 0 && (
        <div className="warn-bar">
          Pasted, but these lines were not turned into mods and are not counted: {pasteWarnings.join("; ")}
        </div>
      )}
      <div className="row wrap">
        <label>
          Rarity
          <select value={item.rarity} onChange={(e) => update({ rarity: e.target.value as BuildItem["rarity"] })}>
            {RARITIES.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        {item.rarity === "Unique" ? (
          <label className="grow">
            Unique
            <input list="uniques" value={item.uniqueName ?? ""} onChange={(e) => update({ uniqueName: e.target.value, name: e.target.value })} />
            <datalist id="uniques">
              {data.uniques.filter((u) => !base || u.itemClass === base.itemClass).map((u) => (
                <option key={u.name} value={u.name} />
              ))}
            </datalist>
          </label>
        ) : (
          <label className="grow">
            Name
            <input value={item.name ?? ""} onChange={(e) => update({ name: e.target.value })} />
          </label>
        )}
        <label>
          Item level
          <input type="number" min={1} max={100} value={item.itemLevel ?? 82} onChange={(e) => update({ itemLevel: Number(e.target.value) })} />
        </label>
        <label>
          Quality
          <input type="number" min={0} max={30} value={item.quality ?? 0} onChange={(e) => update({ quality: Number(e.target.value) })} />
        </label>
        <label className="check">
          <input type="checkbox" checked={!!item.corrupted} onChange={(e) => update({ corrupted: e.target.checked })} /> Corrupted
        </label>
      </div>
      {base && <div className="meta">{base.itemClass} · requires level {base.req.level}{base.req.str ? `, ${base.req.str} Str` : ""}{base.req.dex ? `, ${base.req.dex} Dex` : ""}{base.req.int ? `, ${base.req.int} Int` : ""} {propSummary(base)}</div>}
      <ItemCompare slot={slot} item={item} />
      {base && <SocketPicker base={base} item={item} onChange={(socketed) => update({ socketed })} />}

      <h4>
        Mods{" "}
        {limit !== Infinity && (
          <span className={prefixes > limit || suffixes > limit ? "bad" : "meta"}>
            {prefixes}/{limit} prefixes · {suffixes}/{limit} suffixes
          </span>
        )}
      </h4>
      {mods.length === 0 && <div className="meta">No mods yet.</div>}
      {mods.map((m) => (
        <div key={m.i} className="mod-row">
          <span className={`mod-kind ${m.mod?.gen ?? ""}`}>{m.kind ?? m.mod?.gen ?? "?"}</span>
          <div className="grow">
            <div>{m.mod ? rolledText(m.mod, m.values) : m.id}</div>
            {m.mod?.stats.map((s, si) =>
              s.min !== s.max ? (
                <div key={si} className="roll">
                  <input type="range" min={Math.min(s.min, s.max)} max={Math.max(s.min, s.max)} step={1} value={m.values?.[si] ?? Math.round((s.min + s.max) / 2)} onChange={(e) => setModValue(m.i, si, Number(e.target.value))} />
                  <input type="number" className="tiny" value={m.values?.[si] ?? Math.round((s.min + s.max) / 2)} onChange={(e) => setModValue(m.i, si, Number(e.target.value))} />
                  <span className="meta">{s.id}</span>
                </div>
              ) : null,
            )}
          </div>
          <button className="secondary small" onClick={() => update({ mods: item.mods.filter((_, j) => j !== m.i) })}>✕</button>
        </div>
      ))}
      {base && <ModPicker base={base} unique={item.rarity === "Unique"} have={new Set(item.mods.map((m) => modIndex.get(m.id)?.group))} onAdd={(mod) => update({ mods: [...item.mods, { id: mod.id, kind: KIND_OF[mod.gen] ?? "explicit", values: mod.stats.map((s) => s.max) }] })} />}
      <ExtraStats item={item} onChange={(extraStats) => update({ extraStats })} />
    </div>
  );
}

/**
 * Item comparison: paste a candidate for this slot and see what swapping to it would change.
 * The candidate is never equipped until "Use it" is pressed; the delta is calculated on the same
 * data and the same calc path as the main result, so it cannot drift from the sidebar.
 */
function ItemCompare({ slot, item }: { slot: ItemSlot; item: BuildItem }) {
  const { data, build, dispatch, result } = usePlanner();
  const [candidate, setCandidate] = useState<BuildItem>();
  const [after, setAfter] = useState<BuildResult>();
  const [error, setError] = useState<string>();
  const [manual, setManual] = useState("");
  const [showManual, setShowManual] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    if (!candidate) {
      setAfter(undefined);
      return;
    }
    const n = ++seq.current;
    const t = setTimeout(() => {
      calculate(data, { ...build, items: { ...build.items, [slot]: candidate } }).then((r) => {
        if (n === seq.current) setAfter(r.result);
      });
    }, 60);
    return () => clearTimeout(t);
    // Recompute when the candidate, the equipped build or the slot changes: the "now" side moves with
    // gear and weapon-set switches, and the comparison must not keep an old answer.
  }, [candidate, build, data]);

  const resolveText = async (text: string): Promise<boolean> => {
    setError(undefined);
    if (!text.trim()) {
      setError("Nothing to read: copy the item in game first (Ctrl+C).");
      return false;
    }
    const r = await fetch("/api/planner/item", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
    const j = (await r.json()) as { item?: BuildItem; error?: string };
    if (!r.ok || !j.item) {
      setError(j.error ?? `HTTP ${r.status}`);
      return false;
    }
    setCandidate(j.item);
    setShowManual(false);
    return true;
  };

  /** Browsers that block clipboard reads (or a pane without focus) get a text box instead. */
  const pick = async () => {
    let ok = false;
    try {
      ok = await resolveText(await navigator.clipboard.readText());
    } catch (e) {
      setError(`Clipboard not readable here (${(e as Error).message}).`);
    }
    if (!ok) setShowManual(true);
  };

  if (!result) return null;
  if (!candidate) {
    return (
      <div className="compare">
        <div className="row wrap">
          <button className="secondary small" onClick={() => void pick()}>
            Compare with a copied item
          </button>
          {error && <span className="bad">{error}</span>}
        </div>
        {showManual && (
          <div className="row">
            <textarea className="grow" rows={6} placeholder="Paste the item text here" value={manual} onChange={(e) => setManual(e.target.value)} />
            <button className="secondary small" disabled={!manual.trim()} onClick={() => void resolveText(manual)}>
              Compare
            </button>
          </div>
        )}
      </div>
    );
  }

  const rows: { label: string; now: number; next: number; suffix?: string }[] = after
    ? [
        { label: "Total DPS", now: result.totalDps, next: after.totalDps },
        { label: "Main hit DPS", now: result.main?.hitDps ?? 0, next: after.main?.hitDps ?? 0 },
        { label: "Life", now: result.defence.life, next: after.defence.life },
        { label: "Energy shield", now: result.defence.energyShield, next: after.defence.energyShield },
        { label: "Mana", now: result.defence.mana, next: after.defence.mana },
        { label: "Armour", now: result.defence.armour, next: after.defence.armour },
        { label: "Evasion", now: result.defence.evasion, next: after.defence.evasion },
        { label: "Spirit", now: result.defence.spirit, next: after.defence.spirit },
        ...(["fire", "cold", "lightning", "chaos"] as const).map((k) => ({
          label: `${k[0]!.toUpperCase()}${k.slice(1)} res`,
          now: result.defence.resists[k],
          next: after.defence.resists[k],
          suffix: "%",
        })),
      ]
    : [];

  return (
    <div className="compare">
      <div className="row wrap">
        <h4 className="grow">
          Swap to {candidate.name || candidate.uniqueName || "candidate"}
          {after ? "" : " (calculating…)"}
        </h4>
        <button className="secondary small" onClick={() => dispatch({ type: "item", slot, item: candidate })}>
          Use it
        </button>
        <button className="secondary small" onClick={() => void pick()}>
          Replace candidate
        </button>
        <button className="secondary small" onClick={() => setCandidate(undefined)}>
          Clear
        </button>
      </div>
      {error && <div className="bad">{error}</div>}
      {after && (
        <table className="compare-table">
          <thead>
            <tr>
              <th />
              <th className="num">Now</th>
              <th className="num">After</th>
              <th className="num">Change</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const d = r.next - r.now;
              const tone = Math.abs(d) < 0.005 ? "meta" : d > 0 ? "good" : "bad";
              return (
                <tr key={r.label}>
                  <td>{r.label}</td>
                  <td className="num">{fmt(r.now)}{r.suffix}</td>
                  <td className="num">{fmt(r.next)}{r.suffix}</td>
                  <td className={`num ${tone}`}>{d > 0 ? "+" : ""}{fmt(d)}{r.suffix}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

/**
 * Rune sockets: pick a rune, see what it gives in this item's class.
 * shortcut: at most 3 sockets per item (the PoE 2 maximum); per-base socket counts are not in the game data.
 */
function SocketPicker({ base, item, onChange }: { base: PlannerBase; item: BuildItem; onChange: (socketed: string[]) => void }) {
  const { data } = usePlanner();
  const [pick, setPick] = useState("");
  const socketed = item.socketed ?? [];
  const options = data.runes.filter((r) => r.byClass[base.itemClass] || r.any);
  const linesOf = (id: string) => {
    const r = data.runes.find((x) => x.id === id);
    return (r?.byClass[base.itemClass] ?? r?.any)?.lines ?? [];
  };
  if (!options.length) return null;
  return (
    <div className="sockets">
      <h4>
        Runes / soul cores <span className="meta">{socketed.length} / 3</span>
      </h4>
      {socketed.map((id, i) => (
        <div key={`${id}-${i}`} className="row">
          <span className="grow">
            {data.runes.find((r) => r.id === id)?.name ?? id}
            {linesOf(id).length ? ` — ${linesOf(id).join("; ")}` : ""}
          </span>
          <button className="secondary small" onClick={() => onChange(socketed.filter((_, j) => j !== i))}>
            ✕
          </button>
        </div>
      ))}
      <div className="row">
        <select className="grow" value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">Pick a rune…</option>
          {options.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} — {(r.byClass[base.itemClass] ?? r.any)?.lines.join("; ")}
            </option>
          ))}
        </select>
        <button
          className="secondary"
          disabled={!pick || socketed.length >= 3}
          onClick={() => {
            onChange([...socketed, pick]);
            setPick("");
          }}
        >
          Socket
        </button>
      </div>
    </div>
  );
}

function ModPicker({ base, unique, have, onAdd }: { base: PlannerBase; unique: boolean; have: Set<string | undefined>; onAdd: (m: PlannerMod) => void }) {  const { data } = usePlanner();
  const [q, setQ] = useState("");
  const [gen, setGen] = useState<string>(unique ? "unique" : "prefix");
  const list = useMemo(() => {
    const query = q.toLowerCase();
    return data.mods
      .filter((m) => m.gen === gen && m.text)
      .filter((m) => (gen === "unique" ? true : canRoll(m, base)))
      .filter((m) => !query || m.text.toLowerCase().includes(query) || m.name.toLowerCase().includes(query))
      .sort((a, b) => a.group.localeCompare(b.group) || b.level - a.level)
      .slice(0, 120);
  }, [data, base, gen, q]);
  return (
    <div className="mod-picker">
      <div className="row">
        <select value={gen} onChange={(e) => setGen(e.target.value)}>
          <option value="prefix">Prefixes</option>
          <option value="suffix">Suffixes</option>
          <option value="corrupted">Corrupted implicits</option>
          <option value="unique">Unique mods (any)</option>
          <option value="enchantment">Enchants</option>
        </select>
        <input className="grow" placeholder="Search mod text" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="mod-list">
        {list.map((m) => (
          <button key={m.id} className={`secondary mod-option ${have.has(m.group) ? "taken" : ""}`} onClick={() => onAdd(m)} title={`${m.id} · group ${m.group}`}>
            <span>{m.text}</span>
            <span className="meta">
              {m.name && `${m.name} · `}lvl {m.level}
            </span>
          </button>
        ))}
        {list.length === 0 && <div className="meta">Nothing matches.</div>}
      </div>
    </div>
  );
}

/** Raw stat ids, for anything without a mod id (unique mods missing from game data, imports). */
function ExtraStats({ item, onChange }: { item: BuildItem; onChange: (s: Record<string, number> | undefined) => void }) {
  const [stat, setStat] = useState("");
  const [value, setValue] = useState(0);
  const extra = item.extraStats ?? {};
  return (
    <div className="extra">
      <h4>Manual stats <span className="meta">for mods the game data doesn't have (by stat id)</span></h4>
      {Object.entries(extra).map(([k, v]) => (
        <div key={k} className="row">
          <code className="grow">{k}</code>
          <span>{v}</span>
          <button
            className="secondary small"
            onClick={() => {
              const next = { ...extra };
              delete next[k];
              onChange(Object.keys(next).length ? next : undefined);
            }}
          >
            ✕
          </button>
        </div>
      ))}
      <div className="row">
        <input className="grow" placeholder="stat id, e.g. base_maximum_life" value={stat} onChange={(e) => setStat(e.target.value)} />
        <input type="number" className="tiny" value={value} onChange={(e) => setValue(Number(e.target.value))} />
        <button className="secondary small" disabled={!stat.trim()} onClick={() => { onChange({ ...extra, [stat.trim()]: value }); setStat(""); }}>
          Add
        </button>
      </div>
    </div>
  );
}

function newItem(b: PlannerBase): BuildItem {
  return { baseId: b.id, rarity: "Rare", itemLevel: 82, mods: b.implicits.map((id) => ({ id, kind: "implicit" as const })) };
}

function propSummary(b: PlannerBase): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(b.props)) {
    if (!/armour|evasion|energy_shield|physical_damage|attack_time|critical|block/.test(k)) continue;
    const val = typeof v === "number" ? v : v.min === v.max ? v.min : `${v.min}-${v.max}`;
    parts.push(`${k.replace(/_/g, " ")} ${val}`);
  }
  return parts.length ? `· ${parts.join(", ")}` : "";
}
