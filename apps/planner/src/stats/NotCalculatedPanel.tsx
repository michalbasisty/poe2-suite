import { useMemo, useState } from "react";
import { usePlanner } from "../context.tsx";

/**
 * Every stat in the build the engine doesn't use yet, so nothing silently counts as zero.
 * Grouped by stat (what to implement next) or by source (what on my build is ignored).
 */
export function NotCalculatedPanel() {
  const { result } = usePlanner();
  const [q, setQ] = useState("");
  const [by, setBy] = useState<"stat" | "source">("stat");
  const list = result?.notCalculated ?? [];
  const filtered = useMemo(() => {
    const query = q.toLowerCase();
    return list.filter((x) => !query || x.text.toLowerCase().includes(query) || x.stat.includes(query) || x.source.toLowerCase().includes(query));
  }, [list, q]);
  const groups = useMemo(() => {
    const m = new Map<string, typeof filtered>();
    for (const x of filtered) {
      const k = by === "stat" ? x.stat : x.source;
      m.set(k, [...(m.get(k) ?? []), x]);
    }
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [filtered, by]);

  const copy = () => {
    const text = groups.map(([k, xs]) => `${k}\t${xs.length}\t${xs[0]!.text}`).join("\n");
    void navigator.clipboard?.writeText(text);
  };

  return (
    <div className="notcalc">
      <div className="row">
        <h3 className="grow">
          Not calculated <span className="meta">{list.length} stat uses on this build</span>
        </h3>
        <select value={by} onChange={(e) => setBy(e.target.value as "stat" | "source")}>
          <option value="stat">By stat</option>
          <option value="source">By source</option>
        </select>
        <input placeholder="Filter" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="secondary small" onClick={copy} disabled={!groups.length}>Copy list</button>
      </div>
      {list.length === 0 && <div className="good">Everything on this build is calculated.</div>}
      <table className="nc-table">
        <thead>
          <tr>
            <th>{by === "stat" ? "Stat" : "Source"}</th>
            <th>Uses</th>
            <th>Game text</th>
            <th>{by === "stat" ? "From" : "Stats"}</th>
          </tr>
        </thead>
        <tbody>
          {groups.map(([k, xs]) => (
            <tr key={k}>
              <td><code>{k}</code></td>
              <td>{xs.length}</td>
              <td>{[...new Set(xs.map((x) => x.text))].slice(0, 3).join(" · ")}</td>
              <td className="meta">{[...new Set(xs.map((x) => (by === "stat" ? x.source : x.stat)))].slice(0, 4).join(", ")}{xs.length > 4 ? "…" : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
