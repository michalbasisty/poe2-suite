import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { Build, BuildResult } from "@poe2/engine/build";
import { calculate, retryEngine, type CalcMode } from "./calc/index.ts";
import { treeIndex } from "./calc/mock.ts";
import { ConfigPanel } from "./config/ConfigPanel.tsx";
import { PlannerContext, usePlanner, type Planner } from "./context.tsx";
import type { PlannerData } from "./data/types.ts";
import { ItemsPanel } from "./items/ItemsPanel.tsx";
import { MinionsPanel } from "./minions/MinionsPanel.tsx";
import { RotationPanel } from "./rotation/RotationPanel.tsx";
import { SkillsPanel } from "./skills/SkillsPanel.tsx";
import { fromShareCode, historyReducer, loadLibrary, loadSaved, newBuild, save, saveLibrary, toShareCode, type History, type SavedBuild } from "./state/build.ts";
import { readBuildFile } from "@poe2/import/buildfile";
import { exportPob } from "@poe2/import/pobexport";
import { NotCalculatedPanel } from "./stats/NotCalculatedPanel.tsx";
import { BreakdownDrawer, StatsSidebar } from "./stats/StatsSidebar.tsx";
import { TreePanel } from "./tree/TreePanel.tsx";

const TABS = ["Tree", "Items", "Skills", "Rotation", "Minions", "Config", "Not calculated"] as const;
type Tab = (typeof TABS)[number];

export function App() {
  const [data, setData] = useState<PlannerData>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    // Relative to the page: "/planner/" when the server serves the build, "/" under the dev server.
    fetch("data/planner-data.json")
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<PlannerData>;
      })
      .then(setData)
      .catch((e) => setError(String(e)));
  }, []);
  if (error)
    return (
      <div className="center">
        <h2>No planner data yet</h2>
        <p>Run this once in the repo, then reload:</p>
        <pre>pnpm --filter @poe2/planner data</pre>
        <p className="meta">It fetches the game data (if .cache/gamedata is empty) and writes apps/planner/public/data/planner-data.json. ({error})</p>
      </div>
    );
  if (!data) return <div className="center meta">Loading game data…</div>;
  return <Planner data={data} />;
}

/**
 * Saved and imported builds may carry an ascendancy name ("Infernalist") where the tree uses the
 * game id ("Witch3"). Map the name to the id so the selector and the ascendancy overlay work.
 */
function withAscendancy(b: Build, data: PlannerData): Build {
  if (!b.ascendancy) return b;
  const cls = data.classes.find((c) => c.name === b.className);
  if (!cls) return b;
  if (cls.ascendancies.some((a) => a.id === b.ascendancy)) return b;
  const byName = cls.ascendancies.find((a) => a.name.toLowerCase() === String(b.ascendancy).toLowerCase());
  return byName ? { ...b, ascendancy: byName.id } : b;
}

function initial(data: PlannerData): History {
  const cls = data.classes[0]!;
  const saved = loadSaved();
  const present = withAscendancy(saved && data.classes.some((c) => c.name === saved.className) ? saved : newBuild(data.version, cls.name, cls.start), data);
  return { past: [], present, future: [] };
}

function Planner({ data }: { data: PlannerData }) {
  const [history, dispatch] = useReducer(historyReducer, data, initial);
  const build = history.present;
  const [tab, setTab] = useState<Tab>("Tree");
  const [result, setResult] = useState<BuildResult>();
  const [mode, setMode] = useState<CalcMode>("mock");
  const [breakdown, setBreakdown] = useState<string>();
  const [shareOpen, setShareOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  // Import warnings outlive the panel that produced them: the panel closes on load.
  const [notice, setNotice] = useState<string>();
  const idx = useMemo(() => treeIndex(data), [data]);
  const cls = data.classes.find((c) => c.name === build.className) ?? data.classes[0]!;

  // Recalculate after edits settle; drop stale answers. While the engine is unreachable the page keeps
  // asking every few seconds, so starting the API while the planner is open switches it to real
  // numbers without a reload.
  const seq = useRef(0);
  const retryTimer = useRef<number>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    save(build);
    const n = ++seq.current;
    const t = setTimeout(() => {
      calculate(data, build).then((r) => {
        if (n !== seq.current) return;
        setResult(r.result);
        setMode(r.mode);
        if (r.mode === "mock") retryTimer.current = window.setTimeout(() => setRetry((x) => x + 1), 5000);
      });
    }, 60);
    return () => {
      clearTimeout(t);
      clearTimeout(retryTimer.current);
    };
  }, [data, build, retry]);

  // A share link carries the build in its hash: open it, then drop the hash so a reload keeps edits.
  useEffect(() => {
    const m = /^#b=(.+)$/.exec(location.hash);
    if (!m) return;
    window.history.replaceState(null, "", location.pathname + location.search);
    fromShareCode(decodeURIComponent(m[1]!))
      .then((b) => dispatch({ type: "replace", build: withAscendancy(b, data) }))
      .catch(() => {
        /* a broken link leaves the working build alone */
      });
  }, [data]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).tagName === "INPUT") return;
      if (e.key === "z" && !e.shiftKey) dispatch({ type: "undo" });
      else if (e.key === "y" || (e.key === "z" && e.shiftKey)) dispatch({ type: "redo" });
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const planner: Planner = { data, idx, build, cls, dispatch, result, mode, showBreakdown: setBreakdown };
  const ascNodes = (asc?: string) => build.tree.nodes.filter((id) => asc && idx.get(id)?.ascendancy === asc);

  return (
    <PlannerContext.Provider value={planner}>
      <nav className="suite-nav">
        <a className="suite-brand" href="/">
          PoE 2 tools
        </a>
        <a href="/">Price check</a>
        <a href="/#stash">Stash</a>
        <span className="active">Planner</span>
        <a href="/craft/">Craft</a>
      </nav>
      <header className="topbar">
        <input className="build-name" value={build.name} onChange={(e) => dispatch({ type: "meta", name: e.target.value })} />
        <select
          value={build.className}
          onChange={(e) => {
            const c = data.classes.find((x) => x.name === e.target.value)!;
            if (build.tree.nodes.length > 1 && !window.confirm(`Switch to ${c.name}? The tree and ascendancy will be reset.`)) return;
            dispatch({ type: "class", className: c.name, start: c.start });
          }}
        >
          {data.classes.map((c) => {
            // Two classes can begin at the same node; say which, so switching between them is not a
            // mystery ("nothing changed" is correct: same tree, different ascendancy).
            const shared = data.classes.filter((x) => x.start === c.start && x.name !== c.name).map((x) => x.name);
            return (
              <option key={c.name} value={c.name}>
                {c.name}
                {shared.length ? ` (with ${shared.join(", ")})` : ""}
              </option>
            );
          })}
        </select>
        <select
          value={build.ascendancy ?? ""}
          onChange={(e) => {
            const id = e.target.value || undefined;
            dispatch({ type: "ascendancy", ascendancy: id, drop: ascNodes(build.ascendancy), start: id ? idx.ascendancyStarts.get(id) : undefined });
          }}
        >
          <option value="">No ascendancy</option>
          {cls.ascendancies.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </select>
        <label className="inline">
          Level
          <input type="number" className="tiny" min={1} max={100} value={build.level} onChange={(e) => dispatch({ type: "meta", level: Number(e.target.value) })} />
        </label>
        <button className="secondary small" disabled={!history.past.length} onClick={() => dispatch({ type: "undo" })} title="Ctrl+Z">Undo</button>
        <button className="secondary small" disabled={!history.future.length} onClick={() => dispatch({ type: "redo" })} title="Ctrl+Y">Redo</button>
        <button className="secondary small" onClick={() => setLibraryOpen((x) => !x)}>Builds</button>
        <button className="secondary small" onClick={() => setShareOpen((x) => !x)}>Import / export</button>
        <span className="grow" />
        <span className="meta">Data {data.version} ({data.source})</span>
        {mode === "mock" ? (
          <span className="badge warn" title="calcBuild isn't served yet; numbers come from a stand-in">
            MOCK numbers <button className="link-btn" onClick={() => { retryEngine(); dispatch({ type: "meta" }); }}>retry engine</button>
          </span>
        ) : (
          <span className="badge good">Engine</span>
        )}
      </header>
      {libraryOpen && <BuildLibrary build={build} onLoad={(b) => dispatch({ type: "replace", build: withAscendancy(b, data) })} onClose={() => setLibraryOpen(false)} />}
      {shareOpen && <SharePanel build={build} onLoad={(b) => { dispatch({ type: "replace", build: withAscendancy(b, data) }); setShareOpen(false); }} onNote={setNotice} onNew={() => { dispatch({ type: "replace", build: newBuild(data.version, cls.name, cls.start) }); setShareOpen(false); }} />}
      {notice && (
        <div className="warn-bar">
          {notice}{" "}
          <button type="button" className="link-btn" onClick={() => setNotice(undefined)}>
            dismiss
          </button>
        </div>
      )}
      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t} className={`tab ${t === tab ? "active" : ""}`} onClick={() => setTab(t)}>
            {t}
            {t === "Not calculated" && result ? <span className="count">{result.notCalculated.length}</span> : null}
            {t === "Minions" && result ? <span className="count">{result.skills.reduce((a, s) => a + (s.minions?.reduce((b, m) => b + m.count, 0) ?? 0), 0)}</span> : null}
          </button>
        ))}
      </nav>
      <div className="layout">
        <main className={`content ${tab === "Tree" ? "full" : ""}`}>
          {tab === "Tree" && <TreePanel />}
          {tab === "Items" && <ItemsPanel />}
          {tab === "Skills" && <SkillsPanel />}
          {tab === "Rotation" && <RotationPanel />}
          {tab === "Minions" && <MinionsPanel />}
          {tab === "Config" && <ConfigPanel />}
          {tab === "Not calculated" && <NotCalculatedPanel />}
        </main>
        <StatsSidebar />
      </div>
      {breakdown && <BreakdownDrawer path={breakdown} onClose={() => setBreakdown(undefined)} />}
    </PlannerContext.Provider>
  );
}

function BuildLibrary({ build, onLoad, onClose }: { build: Build; onLoad: (b: Build) => void; onClose: () => void }) {
  const [list, setList] = useState<SavedBuild[]>(() => loadLibrary());
  const [name, setName] = useState(build.name);
  const persist = (next: SavedBuild[]) => {
    setList(next);
    saveLibrary(next);
  };
  const saveCurrent = () => {
    const label = name.trim() || build.name;
    const entry: SavedBuild = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, name: label, updated: new Date().toISOString(), build: { ...build, name: label } };
    persist([entry, ...list]);
  };
  return (
    <div className="card library">
      <div className="row">
        <label className="grow">
          Save current build as
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Build name" />
        </label>
        <button className="secondary small" onClick={saveCurrent}>
          Save
        </button>
        <button className="secondary small" onClick={onClose}>
          Close
        </button>
      </div>
      {list.length === 0 && <div className="meta">No saved builds yet. The working build autosaves separately.</div>}
      {list.map((s) => (
        <div key={s.id} className="row library-row">
          <span className="grow">
            {s.name} <span className="meta">{s.build.className} · level {s.build.level} · {new Date(s.updated).toLocaleString()}</span>
          </span>
          <button
            className="secondary small"
            onClick={() => {
              onLoad(s.build);
              onClose();
            }}
          >
            Load
          </button>
          <button className="secondary small" onClick={() => persist(list.filter((x) => x.id !== s.id))}>
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}

function SharePanel({ build, onLoad, onNote, onNew }: { build: Build; onLoad: (b: Build) => void; onNote?: (s: string) => void; onNew: () => void }) {
  const { data } = usePlanner();
  const [code, setCode] = useState("");
  const [pob, setPob] = useState("");
  const [input, setInput] = useState("");
  const [account, setAccount] = useState("");
  const [character, setCharacter] = useState("");
  const [err, setErr] = useState<string>();
  const [note, setNote] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void toShareCode(build).then((c) => live && setCode(c));
    return () => {
      live = false;
    };
  }, [build]);

  async function load(text: string) {
    const t = text.trim();
    if (!t) return;
    setErr(undefined);
    setNote(undefined);
    setBusy(true);
    try {
      if (t.startsWith("{")) {
        try {
          onLoad(readBuildFile(t));
        } catch (e) {
          // GGG's build planner file (poe.ninja's export) is JSON too, and the server has the tree to
          // read its node ids; only rethrow when it is not that shape either.
          if (!/"passives"\s*:\s*\[/.test(t)) throw e;
          report(await apiImport({ kind: "planner", text: t }));
        }
      } else if (t.startsWith("p2s1_")) onLoad(await fromShareCode(t));
      // Anything else is a PoB code, PoB XML or a pobb.in link: the server has the game data to read it.
      else report(await apiImport({ kind: "pob", text: t }));
    } catch (e) {
      setErr(`Couldn't read that: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  function report(res: { build: Build; warnings?: string[] }) {
    onLoad(res.build);
    const n = res.warnings?.length ?? 0;
    const msg = n ? `Imported with ${n} warning${n === 1 ? "" : "s"}: ${res.warnings!.slice(0, 3).join("; ")}${n > 3 ? "…" : ""}` : "Imported.";
    setNote(msg);
    // The panel closes on load, so the warnings also go to the page.
    onNote?.(msg);
  }

  /** PoB code: the format the community shares builds in, built from our own data, no service. */
  async function makePob() {
    setErr(undefined);
    try {
      const c = await exportPob(build, {
        base: (id) => data.bases.find((b) => b.id === id),
        mod: (id) => data.mods.find((m) => m.id === id),
        rune: (id) => data.runes.find((r) => r.id === id),
        ascendancyName: (id) => data.classes.flatMap((cl) => cl.ascendancies).find((a) => a.id === id)?.name,
      });
      setPob(c);
      setNote("PoB code ready: paste it into Path of Building's Import, or send it like any other build code.");
      await navigator.clipboard?.writeText(c).catch(() => {});
    } catch (e) {
      setErr(`Couldn't build a PoB code: ${(e as Error).message}`);
    }
  }

  /** A link that opens the planner with this build in the address; nothing is uploaded anywhere. */
  async function copyLink() {
    const url = `${location.origin}${location.pathname}#b=${code}`;
    try {
      await navigator.clipboard.writeText(url);
      setNote("Link copied. The whole build travels in the address; anyone who opens it gets this build.");
    } catch {
      setInput(url);
      setNote("Clipboard blocked: the link is in the import box below.");
    }
  }

  async function importCharacter() {
    setErr(undefined);
    setNote(undefined);
    setBusy(true);
    try {
      report(await apiImport({ kind: "ggg", account, character }));
    } catch (e) {
      setErr(`Couldn't import that character: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  const download = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(build, null, 2)], { type: "application/json" }));
    a.download = `${build.name.replace(/[^\w-]+/g, "_") || "build"}.json`;
    a.click();
  };
  return (
    <div className="share card">
      <div className="row">
        <label className="grow">
          Share code (poe2-suite format, p2s1_)
          <input readOnly value={code} onFocus={(e) => e.target.select()} />
        </label>
        <button className="secondary small" onClick={() => void navigator.clipboard?.writeText(code)}>Copy</button>
        <button className="secondary small" onClick={download}>Download JSON</button>
        <button className="secondary small" onClick={onNew}>New build</button>
      </div>
      <div className="row wrap">
        <button className="secondary small" onClick={() => void copyLink()}>Copy share link</button>
        <button className="secondary small" onClick={() => void makePob()}>Make PoB code</button>
      </div>
      {pob && (
        <div className="row">
          <input readOnly className="grow" value={pob} onFocus={(e) => e.target.select()} aria-label="Path of Building code" />
          <button className="secondary small" onClick={() => void navigator.clipboard?.writeText(pob)}>Copy</button>
        </div>
      )}
      <div className="row">
        <textarea className="grow" rows={2} placeholder="Share code, build JSON, PoB code / XML, or a pobb.in link" value={input} onChange={(e) => setInput(e.target.value)} />
        <button onClick={() => void load(input)} disabled={!input.trim() || busy}>Load</button>
        <label className="secondary small file-btn">
          Open file
          <input type="file" accept=".json,.txt" hidden onChange={(e) => e.target.files?.[0]?.text().then((t) => void load(t))} />
        </label>
      </div>
      <div className="row">
        <label className="grow">
          GGG account
          <input value={account} onChange={(e) => setAccount(e.target.value)} placeholder="Account name" />
        </label>
        <label className="grow">
          Character
          <input value={character} onChange={(e) => setCharacter(e.target.value)} placeholder="Character name" />
        </label>
        <button className="secondary" onClick={() => void importCharacter()} disabled={!account.trim() || !character.trim() || busy}>
          Import character
        </button>
      </div>
      {err && <div className="bad">{err}</div>}
      {note && <div className="meta">{note}</div>}
      <div className="meta">The profile and its characters tab must be public. PoB and character import use the local server (game data).</div>
    </div>
  );
}

async function apiImport(body: Record<string, string>): Promise<{ build: Build; warnings?: string[] }> {
  const r = await fetch("/api/planner/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json()) as { build?: Build; warnings?: string[]; error?: string };
  if (!r.ok || !j.build) throw new Error(j.error ?? `HTTP ${r.status}`);
  return { build: j.build, warnings: j.warnings };
}
