import { useEffect, useMemo, useState } from "react";
import { parseItemText } from "@poe2/core";
import { affixState, craftOutcomes, groupMods, stateFromParsed, type CraftData, type CraftOutcome } from "@poe2/craft";

interface OverlayApi {
  mode?: "overlay" | "hub";
  showOverlay?: () => void;
  onClipboard: (cb: (text: string) => void) => void;
  onClickThrough: (cb: (on: boolean) => void) => void;
  onSelectCurrency?: (cb: (id: string) => void) => void;
  readClipboard: () => Promise<string>;
  economy?: (league: string, type: string) => Promise<Economy>;
  price?: (text: string, league: string) => Promise<PriceResult>;
  leagues?: () => Promise<string[]>;
  stash?: () => Promise<StashPayload>;
  valueStash?: (opts?: { baseCurrency?: string; tradeLookups?: number; minSell?: number }) => Promise<StashValue>;
  toggleClickThrough: () => void;
  close: () => void;
  hide: () => void;
}

interface PriceResult {
  total?: number;
  relaxed?: boolean;
  tradeLink?: string;
  summary?: {
    suggested?: { amount: number; currency: string; confidence: string };
    listings?: { amount: number; currency: string; account: string; outlier?: boolean }[];
  };
}

interface StashTabInfo {
  id: string;
  name: string;
  items: number;
}
interface StashSnapshot {
  at: string;
  league: string;
  baseCurrency: string;
  total: number;
  tabs: { tabId: string; name: string; value: number }[];
}
interface StashPayload {
  stash: { league?: string; tabs: StashTabInfo[] } | null;
  snapshots: StashSnapshot[];
}
interface StashValue {
  valuation: { total: number; baseCurrency: string; unpriced: number; tabs: { name: string; value: number }[]; at: string };
}
interface Economy {
  core?: { primary?: string };
  items?: { id: string; name: string }[];
  lines?: { id: string; primaryValue: number }[];
}
declare global {
  interface Window {
    overlay?: OverlayApi;
  }
}

const SHORT: Record<string, string> = {
  transmutation: "Transmute",
  augmentation: "Augment",
  alteration: "Alteration",
  regal: "Regal",
  exalted: "Exalt",
  chaos: "Chaos",
  annulment: "Annul",
  scouring: "Scour",
  divine: "Divine",
  alchemy: "Alchemy",
};

const fmtPct = (n: number) => (n >= 1 ? n.toFixed(1) : n.toFixed(2)) + "%";

export function App() {
  const [data, setData] = useState<CraftData>();
  const [error, setError] = useState("");
  const inHub = window.overlay?.mode === "hub";
  const [view, setView] = useState<"craft" | "price" | "stash">("craft");
  const [text, setText] = useState("");
  const [selected, setSelected] = useState<string>();
  const [filter, setFilter] = useState("");
  const [clickThrough, setClickThrough] = useState(false);
  // Remember the league: it is the one setting a player changes and then expects to stay put.
  const [league, setLeague] = useState(() => {
    try {
      return localStorage.getItem("poe2.overlay.league") || "Standard";
    } catch {
      return "Standard";
    }
  });
  const [leagues, setLeagues] = useState<string[]>(["Standard", "Hardcore"]);
  const [prices, setPrices] = useState<Map<string, number>>(new Map());
  const [priceError, setPriceError] = useState("");
  const [target, setTarget] = useState<{ currency: string; text: string; chance: number }>();
  const [priceState, setPriceState] = useState<{
    busy?: boolean;
    suggested?: { amount: number; currency: string; confidence: string };
    total?: number;
    relaxed?: boolean;
    error?: string;
  }>({});

  useEffect(() => {
    fetch("./craft-data.json")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(setData)
      .catch((e) => setError(`Craft data missing (${e.message}). Run "pnpm --filter @poe2/overlay data".`));
    window.overlay?.onClipboard(setText);
    window.overlay?.onClickThrough(setClickThrough);
    window.overlay?.onSelectCurrency?.((id) => setSelected(id));
    // The league list is whatever the local API knows (trade site, or its fallback); the field still
    // takes any name, so a new league works before the list catches up.
    window.overlay
      ?.leagues?.()
      .then((ids) => {
        if (ids.length) setLeagues((old) => [...new Set([...ids, ...old])]);
      })
      .catch(() => {});
  }, []);

  // Currency and essence prices in divine, from poe.ninja (fetched in the main process).
  useEffect(() => {
    try {
      localStorage.setItem("poe2.overlay.league", league);
    } catch {
      /* a locked-down profile: the league just is not remembered */
    }
  }, [league]);

  useEffect(() => {
    let live = true;
    const load = async () => {
      setPriceError("");
      try {
        const [currency, essences] = await Promise.all([window.overlay?.economy?.(league, "Currency"), window.overlay?.economy?.(league, "Essences")]);
        const map = new Map<string, number>();
        for (const data of [currency, essences]) {
          if (!data) continue;
          const names = new Map((data.items ?? []).map((i) => [i.id, i.name]));
          for (const line of data.lines ?? []) {
            const name = names.get(line.id);
            if (name && line.primaryValue > 0) map.set(name, line.primaryValue);
          }
        }
        if (live) setPrices(map);
      } catch (e) {
        if (live) setPriceError(`Prices unavailable (${(e as Error).message})`);
      }
    };
    void load();
    return () => {
      live = false;
    };
  }, [league]);

  const parsed = useMemo(() => {
    if (!text.trim()) return undefined;
    try {
      return parseItemText(text);
    } catch {
      return undefined;
    }
  }, [text]);

  const state = useMemo(() => (parsed && data ? stateFromParsed(data, parsed, text) : undefined), [data, parsed, text]);
  const base = useMemo(() => (state && data ? data.bases.find((b) => b.id === state.baseId) : undefined), [data, state]);
  const affixes = useMemo(() => (state ? affixState(state) : undefined), [state]);
  const outcomes = useMemo<CraftOutcome[]>(() => (data && base && state ? craftOutcomes(data, base, state) : []), [data, base, state]);

  useEffect(() => {
    if (!outcomes.length) return;
    if (!selected || !outcomes.some((o) => o.id === selected)) setSelected(outcomes[0]!.id);
  }, [outcomes, selected]);

  const outcome = outcomes.find((o) => o.id === selected) ?? outcomes[0];

  const checkPrice = async () => {
    if (!parsed) return;
    setPriceState({ busy: true });
    try {
      const r = await window.overlay?.price?.(text, league);
      setPriceState({ suggested: r?.summary?.suggested, total: r?.total ?? 0, relaxed: r?.relaxed });
    } catch (e) {
      setPriceState({ error: `${(e as Error).message} — is the local API running (pnpm dev)?` });
    }
  };

  // A new item is priced the moment it lands: the verdict is the reason the panel exists, and the
  // clipboard only changes on a key press, so this is still one request per press on the rate-limited path.
  useEffect(() => {
    if (text.trim() && parsed) void checkPrice();
  }, [text, league]);

  // 1-9 switch currency, so the panel can be used without the mouse.
  useEffect(() => {
    if (view !== "craft") return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el?.tagName === "INPUT" || el?.tagName === "TEXTAREA" || el?.tagName === "SELECT") return;
      const n = Number(e.key);
      if (!Number.isInteger(n) || n < 1 || n > outcomes.length) return;
      setSelected(outcomes[n - 1]!.id);
      setFilter("");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [outcomes, view]);

  return (
    <div className={`app${inHub ? " hub" : ""}`}>
      {inHub && (
        <nav className="suite-nav">
          <a className="suite-brand" href="/">
            PoE 2 tools
          </a>
          <a href="/">Price check</a>
          <a href="/#stash">Stash</a>
          <a href="/planner/">Planner</a>
          <span className="active">Craft</span>
        </nav>
      )}
      <header className="top">
        {!inHub && <span className="mark" aria-hidden="true" />}
        {!inHub && <span className="title">PoE 2 tools</span>}
        <span className="grow" />
        {data && <span className="data-version" title="Game data version">data {data.version}</span>}
        <select
          className="league"
          value={league}
          onChange={(e) => setLeague(e.target.value)}
          title="Prices league"
          aria-label="Prices league"
        >
          {[league, ...leagues]
            .filter(Boolean)
            .filter((l, i, all) => all.indexOf(l) === i)
            .map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
        </select>
        {!inHub && (
          <>
            <button
              className={`ghost ${clickThrough ? "on" : ""}`}
              onClick={() => window.overlay?.toggleClickThrough()}
              title="Stop the overlay from catching mouse clicks (Alt+Z)"
            >
              {clickThrough ? "click-through" : "catch clicks"}
            </button>
            <button className="ghost square" onClick={() => window.overlay?.hide()} title="Hide (Alt+X)">
              –
            </button>
            <button className="ghost square" onClick={() => window.overlay?.close()} title="Quit">
              ×
            </button>
          </>
        )}
        {inHub && (
          <button className="ghost" onClick={() => window.overlay?.showOverlay?.()} title="Open the always-on-top panel (Alt+X)">
            Open overlay
          </button>
        )}
      </header>

      {!inHub && (
        <nav className="views" role="tablist">
          {(["craft", "price", "stash"] as const).map((v) => (
            <button
              key={v}
              className={`view-tab ${view === v ? "active" : ""}`}
              data-view={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
            >
              {v === "craft" ? "Craft" : v === "price" ? "Price" : "Stash"}
            </button>
          ))}
        </nav>
      )}

      {error && <p className="error">{error}</p>}

      {view === "craft" && !parsed && (
        <section className="onboard">
          <h1>Copy an item to see what can roll on it</h1>
          <ol>
            <li>
              Hover an item in game and press <kbd>Ctrl</kbd> <kbd>C</kbd>.
            </li>
            <li>
              For exact affix slots use <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>C</kbd> instead.
            </li>
            <li>
              Press <kbd>Alt</kbd> <kbd>D</kbd>: the panel copies the hovered item and prices it. <kbd>Alt</kbd> <kbd>X</kbd> just
              reads what is already on the clipboard.
            </li>
          </ol>
          <button className="primary" onClick={async () => setText((await window.overlay?.readClipboard()) ?? "")}>
            Read clipboard now
          </button>
          <p className="hint">
            {inHub
              ? "Hover an item in game and press Alt+D: the panel copies and prices it (one clipboard read per press, GGG's overlay rules). Alt+X only reads what you already copied. The always-on-top panel is under Overlay → Open or hide."
              : (
                <>
                  The game must be in windowed or borderless mode. <kbd>Alt</kbd> <kbd>X</kbd> hides the panel,{" "}
                  <kbd>Alt</kbd> <kbd>Z</kbd> lets clicks pass through to the game.
                </>
              )}
          </p>
        </section>
      )}

      {view === "craft" && parsed && data && !base && (
        <section className="onboard">
          <h1>{parsed.name || parsed.baseType}</h1>
          <p>
            This base is not in the data bundle: <b>{parsed.baseType}</b>. Copy an item whose base exists in the
            installed game, or refresh the data with <code>pnpm --filter @poe2/overlay data</code>.
          </p>
        </section>
      )}

      {view === "craft" && parsed && base && state && affixes && (
        <div className={`craft-body${inHub ? " split" : ""}`}>
          <div className="craft-main">
            <section className="item">
            <div className="rule" style={{ marginTop: 0 }} />
            <div className="item-head">
              <h1 className={`rarity-${(parsed.rarity ?? "normal").toLowerCase()}`}>
                {parsed.name && <span className="name">{parsed.name}</span>}
                <span className="base">{parsed.baseType}</span>
              </h1>
            </div>
            <div className="rule" />
            <div className="item-meta">
              <span className={`r-${(parsed.rarity ?? "normal").toLowerCase()}`}>{parsed.rarity ?? "normal"}</span>
              <span>{base.itemClass}</span>
              <span title="Item level">ilvl {state.ilvl}</span>
              {parsed.corrupted && <span className="corrupt">corrupted</span>}
            </div>

            {/* The verdict: the one number the panel exists for, with what backs it. */}
            <div className="verdict">
              <div className="verdict-price">
                {priceState.busy ? (
                  <span className="verdict-wait">pricing…</span>
                ) : priceState.suggested ? (
                  <>
                    <span className="verdict-amount">~{Number(priceState.suggested.amount.toPrecision(3))}</span>
                    <small>{priceState.suggested.currency}</small>
                  </>
                ) : (
                  <span className="verdict-wait">{priceState.error ? "no price" : "—"}</span>
                )}
              </div>
              <div className="verdict-side">
                {priceState.suggested && (
                  <span className={`badge conf-${priceState.suggested.confidence}`}>{priceState.suggested.confidence}</span>
                )}
                <span className="verdict-meta" title={priceState.error ?? ""}>
                  {priceState.error
                    ? "API offline"
                    : priceState.busy || !priceState.suggested
                      ? "asking prices"
                      : `${priceState.total ?? 0} listings${priceState.relaxed ? " · relaxed" : ""}`}
                </span>
              </div>
              <button className="ghost verdict-btn" onClick={() => void checkPrice()} disabled={priceState.busy} title="Price this item again">
                {priceState.busy ? "…" : priceState.suggested ? "Re-check" : "Check price"}
              </button>
            </div>

            <div className="slots">
              <SlotGroup label="Prefix" used={affixes.prefixes} max={affixes.maxPrefixes} />
              <SlotGroup label="Suffix" used={affixes.suffixes} max={affixes.maxSuffixes} />
              <span className={`mods-read ${affixes.unmatched ? "warn" : ""}`} title="Copied modifiers matched to the game data">
                {affixes.matched} matched{affixes.unmatched ? ` · ${affixes.unmatched} unmatched` : ""}
              </span>
            </div>
            {state.mods.length > 0 && (
              <div className="item-mods" title="Modifiers copied from the item">
                {state.mods.map((m, i) => (
                  <div key={`${m.text}-${i}`} className={`item-mod ${m.matched ? "" : "unmatched"}`}>
                    <span className={`side ${m.gen === "prefix" ? "p" : m.gen === "suffix" ? "s" : ""}`}>
                      {m.gen === "prefix" ? "P" : m.gen === "suffix" ? "S" : "?"}
                    </span>
                    <span>{m.text}</span>
                    <span className="item-mod-state">{m.matched ? "matched" : "not on any mod"}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <div className="rule" />
          <nav className="currencies" aria-label="Currency">
            {outcomes.map((o, i) => (
              <button
                key={o.id}
                className={`currency ${o.id === outcome?.id ? "active" : ""}`}
                aria-pressed={o.id === outcome?.id}
                title={`${o.label}${i < 9 ? ` (${i + 1})` : ""}`}
                onClick={() => {
                  setSelected(o.id);
                  setFilter("");
                  setTarget(undefined);
                }}
              >
                <span className="currency-code">{(SHORT[o.id] ?? o.label.replace(/ Orb$/, "")).slice(0, 3)}</span>
                <span className="currency-count">
                  {o.adds ? groupMods(o.adds).length : o.essences ? o.essences.length : o.removes ? o.removes.length : "—"}
                </span>
                {i < 9 && <span className="currency-key">{i + 1}</span>}
              </button>
            ))}
          </nav>
          </div>

          {outcome && (
            <OutcomePanel
              outcome={outcome}
              filter={filter}
              setFilter={setFilter}
              prices={prices}
              priceError={priceError}
              target={target}
              onTarget={setTarget}
              onClearTarget={() => setTarget(undefined)}
            />
          )}
        </div>
      )}

      {view === "price" && <PriceView text={text} league={league} parsed={parsed} />}
      {view === "stash" && <StashView league={league} />}

      <footer className="foot">
        <span className="foot-note">
          {view === "craft" ? "weight shares" : view === "price" ? "trade prices, rate limited" : "same store as the browser page"}
        </span>
        {inHub ? (
          <span className="foot-key">Overlay → Open or hide</span>
        ) : (
          <>
            <span className="foot-key">
              <kbd>Alt</kbd>
              <kbd>D</kbd> price
            </span>
            <span className="foot-key">
              <kbd>Alt</kbd>
              <kbd>X</kbd> hide
            </span>
            <span className="foot-key">
              <kbd>Alt</kbd>
              <kbd>Z</kbd> clicks
            </span>
            {view === "craft" && <span className="foot-key">1–9 currency</span>}
          </>
        )}
      </footer>
    </div>
  );
}

/** The copied item, priced: the full answer, not only the one-line peek the craft view shows. */
function PriceView({ text, league, parsed }: { text: string; league: string; parsed?: ReturnType<typeof parseItemText> }) {
  const [state, setState] = useState<{ busy?: boolean; error?: string; result?: PriceResult }>({});

  // A different item or league makes an old answer wrong, so drop it instead of showing it.
  useEffect(() => setState({}), [text, league]);

  const run = async () => {
    setState({ busy: true });
    try {
      setState({ result: await window.overlay?.price?.(text, league) });
    } catch (e) {
      setState({ error: `${(e as Error).message}. Is the local API running (pnpm dev)?` });
    }
  };

  // Shipping the tab with a copied item prices it straight away: in game, one fewer click is the point.
  useEffect(() => {
    if (text.trim() && parsed) void run();
  }, [text, league]);

  if (!text.trim()) {
    return (
      <section className="onboard">
        <h1>Price the item you hover</h1>
        <p className="hint">
          Hover an item in game and press <kbd>Alt</kbd> <kbd>D</kbd>: the panel copies and prices it. Or copy it yourself with{" "}
          <kbd>Ctrl</kbd> <kbd>C</kbd> and press <kbd>Alt</kbd> <kbd>X</kbd>. The clipboard is read once per press, never in the
          background; the craft and price views share the item.
        </p>
      </section>
    );
  }

  const suggested = state.result?.summary?.suggested;
  const listings = (state.result?.summary?.listings ?? []).slice(0, 5);
  return (
    <section className="panel-view">
      <header className="view-head">
        <h1 className={`rarity-${(parsed?.rarity ?? "normal").toLowerCase()}`}>
          {parsed?.name && <span className="name">{parsed.name}</span>}
          <span className="base">{parsed?.baseType ?? "item"}</span>
        </h1>
        <span className="ilvl" title="Item level">
          i{parsed?.itemLevel ?? "?"}
        </span>
      </header>
      <p className="item-meta">
        <span>{parsed?.rarity}</span>
        <span>{parsed?.itemClass}</span>
      </p>
      <div className="price-row">
        <button className="primary price-run" onClick={() => void run()} disabled={state.busy}>
          {state.busy ? "Pricing…" : "Price this item"}
        </button>
        <span className="meta">{league}</span>
      </div>
      {state.error && <p className="price-error">{state.error}</p>}
      {state.result && (
        <>
          <div className="quote">
            {suggested ? (
              <>
                <div className="quote-amount">
                  ~{Number(suggested.amount.toPrecision(3))} <small>{suggested.currency}</small>
                </div>
                <div className="quote-meta">
                  {suggested.confidence} confidence · {state.result.total ?? 0} listings
                  {state.result.relaxed ? " · relaxed to 60% of the mods" : ""}
                </div>
              </>
            ) : (
              <div className="quote-none">{state.result.total === 0 ? "No listings match these filters" : "Listings found, none priced"}</div>
            )}
          </div>
          {listings.length > 0 && (
            <ol className="listing-mini">
              {listings.map((l, i) => (
                <li key={i} className={l.outlier ? "outlier" : ""}>
                  <span className="amount">
                    {l.amount} {l.currency}
                  </span>
                  <span className="seller">{l.account}</span>
                </li>
              ))}
            </ol>
          )}
          {state.result.tradeLink && (
            <a className="trade-link" href={state.result.tradeLink} target="_blank" rel="noreferrer">
              Open the search on the trade site
            </a>
          )}
        </>
      )}
    </section>
  );
}

/** Stash totals from the local API: last valuation, or price it again from here. */
function StashView({ league }: { league: string }) {
  const [state, setState] = useState<{ loading?: boolean; busy?: boolean; error?: string; payload?: StashPayload; value?: StashValue["valuation"] }>({});

  const load = async () => {
    setState((s) => ({ ...s, loading: true, error: undefined }));
    try {
      const payload = await window.overlay?.stash?.();
      setState((s) => ({ ...s, payload, loading: false }));
    } catch (e) {
      setState((s) => ({ ...s, loading: false, error: `${(e as Error).message}. Is the local API running (pnpm dev)?` }));
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const value = async () => {
    setState((s) => ({ ...s, busy: true, error: undefined }));
    try {
      const r = await window.overlay?.valueStash?.();
      setState((s) => ({ ...s, value: r?.valuation, busy: false }));
    } catch (e) {
      setState((s) => ({ ...s, busy: false, error: (e as Error).message }));
    }
  };

  const snapshots = state.payload?.snapshots ?? [];
  const latest = state.value ?? [...snapshots].filter((s) => s.league === league).sort((a, b) => b.at.localeCompare(a.at))[0];
  const tabs = latest?.tabs ?? state.payload?.stash?.tabs.map((t) => ({ name: t.name, value: 0 })) ?? [];
  const itemCount = state.payload?.stash?.tabs.reduce((a, t) => a + t.items, 0) ?? 0;

  return (
    <section className="panel-view">
      <header className="view-head">
        <h1>Stash</h1>
        <span className="ilvl" title="Items stored">
          {itemCount}
        </span>
      </header>
      {state.error && <p className="price-error">{state.error}</p>}
      {!state.payload && <p className="hint">{state.loading ? "Reading the stash store…" : "Nothing stored yet: import tabs in the browser page."}</p>}
      {state.payload && (
        <>
          <div className="quote">
            {latest ? (
              <>
                <div className="quote-amount">
                  {Math.round(latest.total).toLocaleString()} <small>{state.value?.baseCurrency ?? "exalted"}</small>
                </div>
                <div className="quote-meta">
                  {state.value ? `${state.value.unpriced} unpriced · just priced` : `valued ${new Date(latest.at).toLocaleString()}`}
                  {latest.tabs.length ? ` · ${latest.tabs.length} tabs` : ""}
                </div>
              </>
            ) : (
              <div className="quote-none">No valuation yet</div>
            )}
          </div>
          {tabs.length > 0 && (
            <div className="stash-tabs">
              {tabs.map((t) => (
                <div key={t.name} className="stash-row">
                  <span className="stash-name">{t.name}</span>
                  <span className="stash-value">{t.value ? Math.round(t.value).toLocaleString() : "—"}</span>
                </div>
              ))}
            </div>
          )}
          <div className="price-row">
            <button className="primary stash-run" onClick={() => void value()} disabled={state.busy}>
              {state.busy ? "Pricing… rate limited" : "Price stash"}
            </button>
            <button className="ghost" onClick={() => void load()} disabled={state.loading}>
              Reload
            </button>
          </div>
          <p className="hint">Same numbers as the browser page; imports and manual prices stay there.</p>
        </>
      )}
    </section>
  );
}

function SlotGroup({ label, used, max }: { label: string; used: number; max: number }) {
  return (
    <span className="slot-group" title={`${used} of ${max} ${label.toLowerCase()} modifiers`}>
      <span className="slot-label">{label}</span>
      <span className="pips" aria-hidden="true">
        {Array.from({ length: max }, (_, i) => (
          <i key={i} className={i < used ? "pip used" : "pip"} />
        ))}
      </span>
    </span>
  );
}

function OutcomePanel({
  outcome,
  filter,
  setFilter,
  prices,
  priceError,
  target,
  onTarget,
  onClearTarget,
}: {
  outcome: CraftOutcome;
  filter: string;
  setFilter: (v: string) => void;
  prices: Map<string, number>;
  priceError: string;
  target?: { currency: string; text: string; chance: number };
  onTarget: (t: { currency: string; text: string; chance: number }) => void;
  onClearTarget: () => void;
}) {
  const grouped = useMemo(() => groupMods(outcome.adds ?? []), [outcome.adds]);
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? grouped.filter((g) => g.tier.text.toLowerCase().includes(q)) : grouped;
  }, [grouped, filter]);
  const top = Math.max(1, ...shown.slice(0, 40).map((g) => g.chance));
  const rule = outcome.note ?? "";
  const uses = target ? Math.ceil(100 / Math.max(0.01, target.chance)) : 0;
  const unit = target ? prices.get(target.currency) : undefined;

  return (
    <section className="detail">
      <header className="detail-head">
        <h2>{outcome.label}</h2>
        {outcome.adds && (
          <span className="detail-count">
            {shown.length === grouped.length ? `${grouped.length} affixes` : `${shown.length} of ${grouped.length}`}
          </span>
        )}
      </header>
      {rule && <p className="rule">{rule}</p>}
      {target && (
        <div className="cost">
          <div className="cost-row">
            <span className="cost-label">Target</span>
            <span className="cost-text">{target.text}</span>
            <button className="ghost square" onClick={onClearTarget} title="Clear target">
              ×
            </button>
          </div>
          <div className="cost-row meta">
            {target.chance.toFixed(2)}% per use · about {uses}× {target.currency}
            {unit !== undefined ? ` · ≈ ${(uses * unit).toFixed(2)} divine` : priceError ? ` · ${priceError}` : " · loading price…"}
          </div>
        </div>
      )}

      {outcome.removes && (
        <div className="removals">
          <h3>Removes one, at random</h3>
          {outcome.removes.map((r) => (
            <div key={r.text} className="removal">
              <span className="removal-pct">{fmtPct(r.chance)}</span>
              <span className="removal-text">{r.text}</span>
            </div>
          ))}
        </div>
      )}

      {outcome.essences && (
        <div className="essences">
          <h3>Guarantees one modifier</h3>
          {outcome.essences.map((e) => (
            <div key={e.name} className="essence pickable" title={e.description ?? ""} onClick={() => onTarget({ currency: e.name, text: e.text, chance: 100 })}>
              <span className="essence-name">
                {e.name}
                {e.perfect ? " (Perfect)" : ""}
              </span>
              <span className="essence-text">{e.text}</span>
            </div>
          ))}
        </div>
      )}

      {outcome.omens && (
        <div className="omens">
          <h3>Omens that change this</h3>
          {outcome.omens.map((o) => (
            <div key={o.name} className="omen">
              <span className="omen-name">{o.name}</span>
              <span className="omen-text">{o.description}</span>
            </div>
          ))}
        </div>
      )}

      {outcome.adds && outcome.adds.length > 0 && (
        <>
          <div className="list-head">
            <h3>Can add</h3>
            {grouped.length > 10 && (
              <input
                className="filter"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter modifiers"
                aria-label="Filter modifiers"
              />
            )}
          </div>
          {shown.length === 0 && <p className="hint">Nothing matches “{filter}”.</p>}
          <div className="mods-head" aria-hidden="true">
            <span>Chance</span>
            <span />
            <span />
            <span>Modifier</span>
            <span>ilvl</span>
          </div>
          <ol className="mods">
            {shown.slice(0, 40).map((g) => (
              <li
                key={g.group}
                className="mod pickable"
                title="Click to use this as the crafting target"
                onClick={() => onTarget({ currency: outcome.label, text: g.tier.text, chance: g.chance })}
              >
                <span className="chance">{fmtPct(g.chance)}</span>
                <span className="bar" aria-hidden="true">
                  <i style={{ width: `${Math.max(2, (g.chance / top) * 100)}%` }} />
                </span>
                <span className={`side ${g.tier.gen === "prefix" ? "p" : "s"}`} title={g.tier.gen}>
                  {g.tier.gen === "prefix" ? "P" : "S"}
                </span>
                <span className="mod-text">{g.tier.text}</span>
                <span className="mod-tier" title={`Requires item level ${g.tier.level}`}>
                  i{g.tier.level}
                  {g.tiers > 1 ? ` · ${g.tiers}t` : ""}
                </span>
              </li>
            ))}
          </ol>
          {shown.length > 40 && <p className="hint">Showing 40 of {shown.length}. Filter to narrow it down.</p>}
        </>
      )}

      {!outcome.adds && !outcome.removes && !outcome.essences && <p className="hint">This currency only rerolls existing values.</p>}
    </section>
  );
}
