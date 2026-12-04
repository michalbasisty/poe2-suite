import { useEffect, useState } from "react";
import { api, fmt } from "./api.ts";
import { loadSettings, saveSettings } from "./settings.ts";
import type { PreparedSearch, PriceCheckResult } from "@poe2/core";

type Result = (PreparedSearch & Partial<PriceCheckResult>) & { mock: boolean };

const STRATEGY: Record<string, string> = { unique: "by unique name", "by-type": "by base type", "by-mods": "by modifiers" };

export function PriceCheckPage() {
  const saved = loadSettings();
  const [text, setText] = useState("");
  const [league, setLeague] = useState(saved.league ?? "");
  const [leagues, setLeagues] = useState<string[]>([]);
  const [modRange, setModRange] = useState(saved.modRange ?? 85);
  const [enabled, setEnabled] = useState<Record<string, boolean>>({});
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [mock, setMock] = useState(false);
  const [direct, setDirect] = useState(false);
  const [sameBase, setSameBase] = useState(saved.sameBase ?? false);
  const [sameIlvl, setSameIlvl] = useState(saved.sameIlvl ?? false);
  // Which inputs produced the result on screen: editing anything above makes it stale, so an old
  // price can't sit under new text looking like an answer to it.
  const [checked, setChecked] = useState("");
  const signature = JSON.stringify([text, league, modRange, sameBase, sameIlvl, direct]);
  const stale = !!result && checked !== signature;

  // Remember the controls, so the next visit opens on the league and thresholds you use.
  useEffect(() => saveSettings({ league, modRange, sameBase, sameIlvl }), [league, modRange, sameBase, sameIlvl]);

  useEffect(() => {
    api<{ defaultLeague: string; mock: boolean; directLookup: boolean }>("/api/health")
      .then((h) => {
        setLeague((l) => l || h.defaultLeague);
        setMock(h.mock);
        setDirect(h.directLookup);
      })
      .catch(() => setError("Can't reach the local server. Is `pnpm dev` running?"));
    api<{ leagues: { id: string }[] }>("/api/leagues")
      .then((r) => setLeagues(r.leagues.map((l) => l.id)))
      .catch(() => {});
  }, []);

  async function check(keepToggles = false) {
    setBusy(true);
    setError("");
    try {
      const enabledStatIds = keepToggles ? Object.keys(enabled).filter((k) => enabled[k]) : undefined;
      const r = await api<Result>(direct ? "/api/price-check" : "/api/search-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, league, modRange: modRange / 100, enabledStatIds, matchBaseType: sameBase, matchItemLevel: sameIlvl }),
      });
      setResult(r);
      setChecked(signature);
      if (!keepToggles) setEnabled(Object.fromEntries(r.matchedMods.map((m) => [m.statId, m.enabled])));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function pasteAndCheck() {
    try {
      setText(await navigator.clipboard.readText());
    } catch {
      setError("Clipboard access was blocked. Paste with Ctrl+V instead.");
    }
  }

  const s = result?.summary;
  return (
    <main>
      <header>
        <h1>Price check</h1>
        {mock && <span className="badge warn">Mock data, not real prices</span>}
      </header>
      <p className="lead">Paste an item and see what the league asks for it — the price, the sellers behind it, and the search it came from.</p>

      <section className="input">
        <textarea
          placeholder="Hover an item in game, press Ctrl+C, paste here (Ctrl+V)"
          value={text}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
        />
        <div className="controls">
          <label>
            League
            <input list="league-options" value={league} onChange={(e) => setLeague(e.target.value)} placeholder="Standard" spellCheck={false} />
            <datalist id="league-options">
              {[league, ...leagues].filter(Boolean).filter((l, i, all) => all.indexOf(l) === i).map((l) => (
                <option key={l} value={l} />
              ))}
            </datalist>
          </label>
          <label>
            Mod values ≥ {modRange}%
            <input type="range" min={50} max={100} step={5} value={modRange} onChange={(e) => setModRange(+e.target.value)} />
          </label>
          <label className="check">
            <input type="checkbox" checked={sameBase} onChange={(e) => setSameBase(e.target.checked)} /> same base
          </label>
          <label className="check">
            <input type="checkbox" checked={sameIlvl} onChange={(e) => setSameIlvl(e.target.checked)} /> same ilvl+
          </label>
          <button onClick={pasteAndCheck} type="button" className="secondary">
            Paste from clipboard
          </button>
          <button onClick={() => check(false)} disabled={busy || !text.trim()} type="button">
            {busy ? "Checking…" : direct ? "Price check" : "Build search"}
          </button>
        </div>
        <p className="meta">League, thresholds and the two toggles are remembered on this device.</p>
      </section>

      {error && <p className="error">{error}</p>}

      {!result && !error && (
        <section className="empty">
          <h3>How it works</h3>
          <ol>
            <li>
              Hover an item in game and press <kbd>Ctrl</kbd> <kbd>C</kbd>.
            </li>
            <li>
              Paste it above with <kbd>Ctrl</kbd> <kbd>V</kbd>, or press <strong>Paste from clipboard</strong>.
            </li>
            <li>
              Check the league and the mod threshold, then <strong>{direct ? "Price check" : "Build search"}</strong>. Every price
              comes with the listings it was read from.
            </li>
          </ol>
          <p className="meta">
            In game, the overlay does the same in one key: <kbd>Alt</kbd> <kbd>D</kbd> prices whatever you hover, <kbd>Alt</kbd>{" "}
            <kbd>X</kbd> reads an item you already copied.
          </p>
        </section>
      )}

      {result && (
        <section className={`result ${stale ? "stale" : ""}`}>
          {stale && (
            <div className="warn-bar">
              These prices are for the item and settings you last checked. Change something above, then{" "}
              <button type="button" className="link-btn" onClick={() => check(false)} disabled={busy || !text.trim()}>
                check again
              </button>
              .
            </div>
          )}
          <div className="item">
            <h2>
              {result.item.name && <span className={`r-${result.item.rarity.toLowerCase()}`}>{result.item.name} </span>}
              <span className="base">{result.item.baseType}</span>
            </h2>
            <p className="meta">
              {result.item.rarity} · {result.item.itemClass}
              {result.item.itemLevel ? ` · ilvl ${result.item.itemLevel}` : ""}
              {result.item.corrupted ? " · corrupted" : ""}
            </p>
          </div>

          <div className="verdict">
            {s ? (
              s.suggested ? (
                <>
                  <div className="price">
                    ~{fmt(s.suggested.amount)} <small>{s.suggested.currency}</small>
                  </div>
                  <div className={`badge ${s.suggested.confidence}`}>{s.suggested.confidence} confidence</div>
                  {result.relaxed && (
                    <p className="meta">
                      Exact search found nothing. These prices are for items sharing at least 60% of the modifiers, so
                      they are a comparable-item estimate, not this item's price.
                    </p>
                  )}
                </>
              ) : (
                <>
                  <div className="price none">
                    {result.total === 0 ? "No listings match these filters" : "Listings found, none with a usable price"}
                  </div>
                  <p className="meta">
                    {result.total === 0
                      ? "The search itself is fine; the league has nothing with these filters right now. Loosen it: untick same base / same ilvl+, lower the mod range, or open the search and edit it on the trade site."
                      : "The listings are bait or unpriced. Open the search on the trade site to look at them yourself."}
                  </p>
                </>
              )
            ) : (
              <p className="meta">In-app prices are off. The search opens on the official trade site.</p>
            )}
            <p className="meta">
              {result.total !== undefined && <>{result.total} matching listings · </>}
              <a href={result.relaxed ? result.searchUrl : result.tradeLink} target="_blank" rel="noreferrer">
                {result.relaxed ? "Open the search that was priced ↗" : "Open on trade site ↗"}
              </a>
            </p>
            <p className="meta">
              Searched: {result.relaxed ? "at least 60% of the modifiers" : STRATEGY[result.strategy] ?? result.strategy}
              {result.matchedMods.length > 0 && ` · ${result.matchedMods.filter((m) => enabled[m.statId] ?? true).length} of ${result.matchedMods.length} modifiers`}
            </p>
          </div>

          {(result.matchedMods.length > 0 || result.unmatchedMods.length > 0) && (
            <div className="mods">
              {result.matchedMods.length === 0 && (
                <p className="warn-bar">
                  None of this item's lines match a trade stat, so the search is by {STRATEGY[result.strategy]?.replace("by ", "") ?? "type"} only
                  and the price is a base price, not this item's.
                </p>
              )}
              {result.matchedMods.length > 0 && <h3>Searched mods</h3>}
              {result.matchedMods.map((m) => (
                <label key={m.statId} className="mod">
                  <input
                    type="checkbox"
                    checked={enabled[m.statId] ?? true}
                    onChange={(e) => setEnabled({ ...enabled, [m.statId]: e.target.checked })}
                  />
                  <span>{m.text}</span>
                  <span className="range">{m.min !== undefined ? `≥ ${m.min}` : m.max !== undefined ? `≤ ${m.max}` : ""}</span>
                </label>
              ))}
              {result.unmatchedMods.map((m) => (
                <div key={m} className="mod unmatched" title="No matching trade stat; not part of the search">
                  <span>✗</span>
                  <span>{m}</span>
                </div>
              ))}
              {result.matchedMods.length > 0 && (
                <button type="button" className="secondary" onClick={() => check(true)} disabled={busy}>
                  Search again with selected mods
                </button>
              )}
            </div>
          )}

          {s && s.listings.length > 0 && (
          <div className="listings">
            <h3>Cheapest listings</h3>
            <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Price</th>
                  <th>Per unit</th>
                  <th>Seller</th>
                  <th>Listed</th>
                </tr>
              </thead>
              <tbody>
                {s.listings.map((l) => (
                  <tr key={l.listingId} className={l.outlier ? "outlier" : ""} title={l.outlier ? "Looks like a bait/price-fix listing; ignored" : ""}>
                    <td>
                      {fmt(l.amount)} {l.currency}
                    </td>
                    <td>{l.perUnit !== l.amount ? fmt(l.perUnit) : ""}</td>
                    <td>{l.account}</td>
                    <td>{new Date(l.indexed).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
          )}
        </section>
      )}
    </main>
  );
}
