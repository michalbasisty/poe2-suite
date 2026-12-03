import { useEffect, useMemo, useState } from "react";
import { parseItemText } from "@poe2/core";
import { affixState, craftOutcomes, groupMods, stateFromParsed, type CraftData, type CraftOutcome } from "@poe2/craft";

interface OverlayApi {
  onClipboard: (cb: (text: string) => void) => void;
  onClickThrough: (cb: (on: boolean) => void) => void;
  readClipboard: () => Promise<string>;
  toggleClickThrough: () => void;
  close: () => void;
  hide: () => void;
}
declare global {
  interface Window {
    overlay?: OverlayApi;
  }
}

export function App() {
  const [data, setData] = useState<CraftData>();
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [open, setOpen] = useState<string | null>("exalted");
  const [clickThrough, setClickThrough] = useState(false);

  useEffect(() => {
    fetch("./craft-data.json")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(setData)
      .catch((e) => setError(`No craft data: ${e.message}. Run "pnpm --filter @poe2/overlay data".`));
    window.overlay?.onClipboard(setText);
    window.overlay?.onClickThrough(setClickThrough);
  }, []);

  const parsed = useMemo(() => {
    if (!text.trim()) return undefined;
    try {
      return parseItemText(text);
    } catch {
      return undefined;
    }
  }, [text]);

  const state = useMemo(() => (parsed && data ? stateFromParsed(data, parsed) : undefined), [data, parsed]);
  const base = useMemo(() => (state && data ? data.bases.find((b) => b.id === state.baseId) : undefined), [data, state]);
  const affixes = useMemo(() => (state ? affixState(state) : undefined), [state]);
  const outcomes = useMemo<CraftOutcome[]>(() => (data && base && state ? craftOutcomes(data, base, state) : []), [data, base, state]);

  const pick = async () => {
    const t = (await window.overlay?.readClipboard()) ?? "";
    if (t) setText(t);
  };

  return (
    <div className="app">
      <header className="bar">
        <span className="dot" />
        <strong>Crafter</strong>
        <span className="grow" />
        <button className={`chip-btn ${clickThrough ? "on" : ""}`} onClick={() => window.overlay?.toggleClickThrough()} title="Click-through (Alt+Z)">
          {clickThrough ? "click-through" : "catch clicks"}
        </button>
        <button className="icon" onClick={() => window.overlay?.hide()} title="Hide (Alt+X)">–</button>
        <button className="icon" onClick={() => window.overlay?.close()} title="Close">×</button>
      </header>

      {error && <p className="err">{error}</p>}

      {!parsed && (
        <div className="empty">
          <h2>Copy an item in game</h2>
          <p>Hover it and press <b>Ctrl+C</b> (or <b>Ctrl+Alt+C</b> for affix headers). The overlay reads the clipboard automatically.</p>
          <button className="btn" onClick={pick}>Read clipboard now</button>
        </div>
      )}

      {parsed && !base && (
        <div className="empty">
          <h2>{parsed.name || parsed.baseType}</h2>
          <p>That base is not in the game data bundle ({parsed.baseType}).</p>
        </div>
      )}

      {parsed && base && state && affixes && (
        <>
          <section className="item">
            <h2>
              {parsed.name && <span>{parsed.name} </span>}
              <em>{parsed.baseType}</em>
            </h2>
            <div className="meta">
              {parsed.rarity} · {base.itemClass} · ilvl {state.ilvl}
              {parsed.corrupted ? " · corrupted" : ""}
            </div>
            <div className="affixes">
              <span className={affixes.openPrefixes ? "affix open" : "affix"}>P {affixes.prefixes}/{affixes.maxPrefixes}</span>
              <span className={affixes.openSuffixes ? "affix open" : "affix"}>S {affixes.suffixes}/{affixes.maxSuffixes}</span>
              {affixes.unmatched > 0 && <span className="affix warn">{affixes.unmatched} unmatched → slots may be off</span>}
            </div>
          </section>

          <section className="outcomes">
            {outcomes.map((o) => (
              <article key={o.id} className={`card ${open === o.id ? "open" : ""}`}>
                <button className="card-head" onClick={() => setOpen(open === o.id ? null : o.id)}>
                  <span>{o.label}</span>
                  <span className="meta">
                    {o.adds ? `${o.adds.length} possible` : o.removes ? `${o.removes.length} removable` : "reroll"}
                  </span>
                </button>
                {open === o.id && (
                  <div className="card-body">
                    {o.note && <p className="note">{o.note}</p>}
                    {o.removes && (
                      <>
                        <h4>Removes (random)</h4>
                        {o.removes.map((r) => (
                          <div key={r.text} className="row">
                            <span className="pct">{r.chance.toFixed(1)}%</span>
                            <span className="text">{r.text}</span>
                          </div>
                        ))}
                      </>
                    )}
                    {o.adds && o.adds.length > 0 && (
                      <>
                        <h4>Can add</h4>
                        {groupMods(o.adds)
                          .slice(0, 40)
                          .map((m) => (
                            <div key={m.group} className="row">
                              <span className="pct">{m.chance.toFixed(2)}%</span>
                              <span className="text">{m.tier.text}</span>
                              <span className="lvl">
                                i{m.tier.level}
                                {m.tiers > 1 ? ` · ${m.tiers} tiers` : ""}
                              </span>
                            </div>
                          ))}
                        {groupMods(o.adds).length > 40 && <p className="note">+{groupMods(o.adds).length - 40} more</p>}
                      </>
                    )}
                  </div>
                )}
              </article>
            ))}
          </section>
        </>
      )}

      <footer className="foot">Alt+X hide · Alt+Z click-through · chances are weight shares</footer>
    </div>
  );
}
