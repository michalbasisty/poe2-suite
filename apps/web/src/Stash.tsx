import { useEffect, useMemo, useState } from "react";
import type { PricedItem, Snapshot, StashValuation } from "@poe2/core";
import { api, fmt, post } from "./api.ts";
import { loadSettings, saveSettings } from "./settings.ts";

type TabInfo = { id: string; name: string; index: number; type?: string; items: number };
type StashSummary = { stash: null | { league: string; importedAt: string; source: string; tabs: TabInfo[] } };
type ValuedItem = PricedItem & { key: string; reason?: string };
type Valued = {
  valuation: Omit<StashValuation, "items"> & { items: ValuedItem[] };
  sell: { id: string; note: string; value: number }[];
  change: null | { from: string; total: number; tabs: { tabId: string; name: string; change: number }[] };
  warnings: string[];
};

function itemLabel(i: PricedItem) {
  return i.item.name ? `${i.item.name} (${i.item.baseType})` : i.item.baseType;
}

function Sparkline({ points }: { points: number[] }) {
  if (points.length < 2) return null;
  const w = 240;
  const h = 48;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const d = points.map((p, i) => `${i ? "L" : "M"}${(i / (points.length - 1)) * w},${h - 4 - ((p - min) / span) * (h - 8)}`).join(" ");
  return (
    <svg width={w} height={h} className="spark" aria-label="Stash value over time">
      <path d={d} fill="none" stroke="currentColor" strokeWidth={2} />
    </svg>
  );
}

export function StashPage() {
  const saved = loadSettings();
  const [summary, setSummary] = useState<StashSummary["stash"]>(null);
  const [input, setInput] = useState("");
  const [tabName, setTabName] = useState("");
  const [league, setLeague] = useState("");
  const [leagues, setLeagues] = useState<string[]>([]);
  const [base, setBase] = useState(saved.stashBase ?? "exalted");
  const [lookups, setLookups] = useState(saved.stashLookups ?? 10);
  const [minSell, setMinSell] = useState(saved.stashMinSell ?? 5);
  const [result, setResult] = useState<Valued | null>(null);
  const [history, setHistory] = useState<Snapshot[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [tabFilter, setTabFilter] = useState("all");
  const [mock, setMock] = useState(false);
  const [copied, setCopied] = useState("");
  // Which settings produced the prices on screen, so changing them can't leave an old total
  // looking like the answer to the new ones.
  const [pricedWith, setPricedWith] = useState("");
  const settingsSig = JSON.stringify([base, lookups, minSell]);

  useEffect(() => saveSettings({ stashBase: base, stashLookups: lookups, stashMinSell: minSell }), [base, lookups, minSell]);

  const load = async () => {
    const [s, h, health] = await Promise.all([
      api<StashSummary>("/api/stash"),
      api<{ snapshots: Snapshot[] }>("/api/stash/snapshots"),
      api<{ defaultLeague: string; mock: boolean }>("/api/health"),
    ]);
    setSummary(s.stash);
    setHistory(h.snapshots);
    setLeague((l) => l || s.stash?.league || health.defaultLeague);
    setMock(health.mock);
  };
  useEffect(() => {
    load().catch(() => setError("Can't reach the local server. Is `pnpm dev` running?"));
    // The league list can be rate limited or offline; the field takes any name anyway.
    api<{ leagues: { id: string }[] }>("/api/leagues")
      .then((r) => setLeagues(r.leagues.map((l) => l.id)))
      .catch(() => {});
  }, []);

  async function run<T>(label: string, fn: () => Promise<T>) {
    setBusy(label);
    setError("");
    try {
      return await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  const doImport = () =>
    run("Importing…", async () => {
      const t = input.trim();
      const isJson = t.startsWith("{") || t.startsWith("[");
      const body = isJson ? { json: JSON.parse(t), league, tabName } : { text: t, league, tabName };
      const r = await post<StashSummary>("/api/stash/import", body);
      setSummary(r.stash);
      // The old total belongs to the old tabs.
      setResult(null);
      setInput("");
    });

  const removeTab = (id: string) =>
    run("Removing…", async () => {
      const r = await api<StashSummary>(`/api/stash/tabs/${encodeURIComponent(id)}`, { method: "DELETE" });
      setSummary(r.stash);
      setResult(null);
    });

  const value = () =>
    run("Pricing… trade lookups are rate limited, this can take a minute", async () => {
      const r = await post<Valued>("/api/stash/value", { baseCurrency: base, tradeLookups: lookups, minSell });
      setResult(r);
      setPricedWith(settingsSig);
      setHistory((await api<{ snapshots: Snapshot[] }>("/api/stash/snapshots")).snapshots);
    });

  const setOverride = (key: string, label: string, current?: number) => {
    const v = window.prompt(`Your price per unit for ${label} in ${base} (empty to clear)`, current ? fmt(current) : "");
    if (v === null) return;
    run("Saving…", async () => {
      await post("/api/stash/overrides", { key, amount: Number(v) || 0, currency: base, league: summary?.league ?? league }, "PUT");
      await value();
    });
  };

  const items = useMemo<Valued["valuation"]["items"]>(
    () => (result?.valuation.items ?? []).filter((i) => tabFilter === "all" || i.tabId === tabFilter),
    [result, tabFilter],
  );
  const tabNames = Object.fromEntries((summary?.tabs ?? []).map((t) => [t.id, t.name]));
  const sellIds = new Map((result?.sell ?? []).map((s) => [s.id, s.note]));
  const historyPoints = history.filter((s) => s.baseCurrency === base && s.league === (summary?.league ?? league)).map((s) => s.total);

  return (
    <main>
      <header>
        <h1>Stash</h1>
        {mock && <span className="badge warn">Mock data, not real prices</span>}
      </header>

      <section className="panel">
        <h3>Add items</h3>
        <p className="meta">
          Paste several items copied in game with Ctrl+C (one after another), or paste stash tab JSON. A tab with the same id
          replaces the old one.
        </p>
        <textarea value={input} onChange={(e) => setInput(e.target.value)} placeholder="Item texts or stash JSON" spellCheck={false} />
        <div className="controls">
          <label>
            Tab name
            <input value={tabName} onChange={(e) => setTabName(e.target.value)} placeholder="Pasted items" />
          </label>
          <label>
            League
            <select value={league} onChange={(e) => setLeague(e.target.value)}>
              {[league, ...leagues]
                .filter(Boolean)
                .filter((l, i, all) => all.indexOf(l) === i)
                .map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
            </select>
          </label>
          <button type="button" onClick={doImport} disabled={!!busy || !input.trim()}>
            Import
          </button>
        </div>
      </section>

      {summary && (
        <section className="panel">
          <h3>
            Tabs · {summary.league}
          </h3>
          <div className="chips">
            {summary.tabs.map((t) => (
              <span key={t.id} className="chip">
                {t.name} <small>{t.items} items</small>
                <button type="button" className="x" title="Remove tab" onClick={() => removeTab(t.id)}>
                  ×
                </button>
              </span>
            ))}
          </div>
          <div className="controls">
            <label>
              Show totals in
              <select value={base} onChange={(e) => setBase(e.target.value)}>
                <option value="exalted">exalted</option>
                <option value="divine">divine</option>
                <option value="chaos">chaos</option>
              </select>
            </label>
            <label>
              Trade lookups for rares
              <input type="number" min={0} max={50} value={lookups} onChange={(e) => setLookups(+e.target.value)} />
            </label>
            <label>
              Sell list from
              <input type="number" min={0} value={minSell} onChange={(e) => setMinSell(+e.target.value)} />
            </label>
            <button type="button" onClick={value} disabled={!!busy}>
              Price stash
            </button>
          </div>
        </section>
      )}

      {busy && <p className="meta">{busy}</p>}
      {error && <p className="error">{error}</p>}

      {result && pricedWith !== settingsSig && (
        <div className="warn-bar">
          These prices were made with other settings.{" "}
          <button type="button" className="link-btn" onClick={value} disabled={!!busy}>
            price the stash again
          </button>{" "}
          to compare like with like.
        </div>
      )}

      {result && (
        <>
          <section className="cards">
            <div className="panel">
              <div className="meta">Total</div>
              <div className="price">
                {fmt(result.valuation.total)} <small>{result.valuation.baseCurrency}</small>
              </div>
              {result.change && (
                <div className={result.change.total >= 0 ? "up" : "down"}>
                  {result.change.total >= 0 ? "+" : ""}
                  {fmt(result.change.total)} since {new Date(result.change.from).toLocaleString()}
                </div>
              )}
              <Sparkline points={historyPoints} />
            </div>
            <div className="panel">
              <div className="meta">By tab</div>
              {result.valuation.tabs.map((t) => (
                <div key={t.tabId} className="bar">
                  <span>{t.name}</span>
                  <span className="track">
                    <span style={{ width: `${result.valuation.total ? (t.value / result.valuation.total) * 100 : 0}%` }} />
                  </span>
                  <span className="num">{fmt(t.value)}</span>
                </div>
              ))}
              <p className="meta">
                {result.valuation.items.length - result.valuation.unpriced} of {result.valuation.items.length} items priced
              </p>
              {result.valuation.unpriced > 0 && (
                <p className="meta">
                  The total is a floor, not the stash value: {result.valuation.unpriced} item
                  {result.valuation.unpriced === 1 ? " has" : "s have"} no price. The list below says why.
                </p>
              )}
            </div>
          </section>

          {result.warnings.map((w) => (
            <p key={w} className="error">
              {w}
            </p>
          ))}

          {result.sell.length > 0 && (
            <section className="panel">
              <h3>Worth listing ({result.sell.length})</h3>
              <div className="table-scroll">
              <table>
                <tbody>
                  {result.sell.map((s) => {
                    const it = result.valuation.items.find((i) => i.id === s.id)!;
                    return (
                      <tr key={s.id}>
                        <td>{itemLabel(it)}</td>
                        <td className="meta">{tabNames[it.tabId]}</td>
                        <td>
                          <code>{s.note}</code>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="secondary small"
                            onClick={async () => {
                              try {
                                await navigator.clipboard?.writeText(s.note);
                                setCopied(s.id);
                                setTimeout(() => setCopied(""), 1500);
                              } catch {
                                setError("Clipboard access was blocked; select the note and copy it yourself.");
                              }
                            }}
                          >
                            {copied === s.id ? "Copied" : "Copy note"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </section>
          )}

          <section className="panel">
            <h3>
              Items{" "}
              <select value={tabFilter} onChange={(e) => setTabFilter(e.target.value)}>
                <option value="all">all tabs</option>
                {summary?.tabs.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </h3>
            <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Qty</th>
                  <th>Each</th>
                  <th>Source</th>
                  <th>Value</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.id} className={i.value === undefined ? "unpriced" : ""}>
                    <td>
                      <span className={`r-${i.item.rarity.toLowerCase()}`}>{itemLabel(i)}</span>
                      {sellIds.has(i.id) && <span className="badge high"> sell</span>}
                    </td>
                    <td>{i.quantity}</td>
                    <td>{i.price ? `${fmt(i.price.amount)} ${i.price.currency}` : "—"}</td>
                    <td className="meta">
                      {i.price?.detail?.startsWith("http") ? (
                        <a href={i.price.detail} target="_blank" rel="noreferrer">
                          {i.price.source}
                        </a>
                      ) : (
                        (i.price?.source ?? "")
                      )}
                      {i.value === undefined && i.reason && <div className="why">{i.reason}</div>}
                    </td>
                    <td>{i.value !== undefined ? fmt(i.value) : ""}</td>
                    <td>
                      <button
                        type="button"
                        className="secondary small"
                        title="Set this exact item's price yourself"
                        onClick={() => setOverride(i.key, itemLabel(i), i.value !== undefined ? i.value / i.quantity : undefined)}
                      >
                        Set price
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </section>
        </>
      )}
    </main>
  );
}
