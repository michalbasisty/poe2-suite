import { useEffect, useMemo, useState } from "react";
import { usePlanner } from "../context.tsx";
import { ATTRIBUTE_CHOICE } from "../data/types.ts";
import { availablePoints, classesAtStart, countPoints, MAX_ASCENDANCY_POINTS, nodeView, orphans } from "./logic.ts";
import { TreeView } from "./TreeView.tsx";

export function TreePanel() {
  const { data, idx, build, cls, dispatch } = usePlanner();
  const [search, setSearch] = useState("");
  const [view, setView] = useState<"main" | "asc">("main");
  const main = cls.str >= cls.dex && cls.str >= cls.int ? ATTRIBUTE_CHOICE.str : cls.dex >= cls.int ? ATTRIBUTE_CHOICE.dex : ATTRIBUTE_CHOICE.int;
  const [pick, setPick] = useState<number>(main);
  const allocated = useMemo(() => new Set(build.tree.nodes), [build.tree.nodes]);
  const points = countPoints(idx, build.tree.nodes, build.tree.weaponSet1, build.tree.weaponSet2);
  const [assignSet, setAssignSet] = useState<0 | 1 | 2>(0);
  const activeSet = build.config.counters?.weaponSet === 2 ? 2 : 1;
  const available = availablePoints(build.level);
  // A cleared ascendancy must not leave the ascendancy tree on screen.
  useEffect(() => {
    if (!build.ascendancy) setView("main");
  }, [build.ascendancy]);
  const lost = useMemo(() => orphans(idx, cls, allocated), [idx, cls, allocated]);
  const missing = build.tree.nodes.filter((id) => !idx.has(id));
  // Two classes can share one start; say so instead of letting a class switch look like a no-op.
  const sharedStart = classesAtStart(data, cls.start).filter((n) => n !== cls.name);
  const attrs = { str: 0, dex: 0, int: 0, open: 0 };
  for (const id of build.tree.nodes) {
    const n = idx.get(id);
    if (!n?.attribute) continue;
    const c = build.tree.choices?.[id];
    if (c === ATTRIBUTE_CHOICE.str) attrs.str++;
    else if (c === ATTRIBUTE_CHOICE.dex) attrs.dex++;
    else if (c === ATTRIBUTE_CHOICE.int) attrs.int++;
    else attrs.open++;
  }
  // Taken notables and keystones, read as the selected class reads them: some nodes carry a
  // class-specific name and stats (Witch's start area), and the chip must show that version.
  const big = build.tree.nodes.flatMap((id) => {
    const n = idx.get(id);
    if (!n || n.ascendancy || (n.kind !== "notable" && n.kind !== "keystone")) return [];
    return [nodeView(n, cls.name, build.ascendancy)];
  });

  return (
    <div className="tree-panel">
      <div className="toolbar">
        <input className="grow" placeholder="Search nodes (name or text)" value={search} onChange={(e) => setSearch(e.target.value)} />
        <span className={points.main > available ? "bad" : ""}>
          Points {points.main} / {available}
        </span>
        <span className={points.ascendancy > MAX_ASCENDANCY_POINTS ? "bad" : ""}>
          Ascendancy {points.ascendancy} / {MAX_ASCENDANCY_POINTS}
        </span>
        <label className="inline">
          Clicks
          <select value={assignSet} onChange={(e) => setAssignSet(Number(e.target.value) as 0 | 1 | 2)}>
            <option value={0}>Tree</option>
            <option value={1}>Set 1 ({points.weaponSet1})</option>
            <option value={2}>Set 2 ({points.weaponSet2})</option>
          </select>
        </label>
        <label className="inline">
          Active set
          <select value={activeSet} onChange={(e) => dispatch({ type: "weaponSet", set: Number(e.target.value) === 2 ? 2 : 1 })}>
            <option value={1}>1</option>
            <option value={2}>2</option>
          </select>
        </label>
        <label className="inline">
          New attribute nodes
          <select value={pick} onChange={(e) => setPick(Number(e.target.value))}>
            <option value={ATTRIBUTE_CHOICE.str}>Str</option>
            <option value={ATTRIBUTE_CHOICE.dex}>Dex</option>
            <option value={ATTRIBUTE_CHOICE.int}>Int</option>
          </select>
        </label>
        <span className="meta">
          Attributes S{attrs.str} D{attrs.dex} I{attrs.int}
          {attrs.open > 0 && (
            <span className="bad">
              {" "}· {attrs.open} unpicked{" "}
              <button className="link-btn" onClick={() => dispatch({ type: "allocate", nodes: [], choices: Object.fromEntries(build.tree.nodes.filter((id) => idx.get(id)?.attribute && build.tree.choices?.[id] === undefined).map((id) => [id, pick])) })}>
                set all to {pick === ATTRIBUTE_CHOICE.str ? "Str" : pick === ATTRIBUTE_CHOICE.dex ? "Dex" : "Int"}
              </button>
            </span>
          )}
        </span>
        {/* A class has two trees: the shared passive tree from its start, and its ascendancy's own. */}
        {build.ascendancy ? (
          <span className="tree-views" role="tablist" aria-label="Which tree">
            <button role="tab" aria-selected={view === "main"} className={view === "main" ? "active" : ""} onClick={() => setView("main")}>
              Passive tree
            </button>
            <button role="tab" aria-selected={view === "asc"} className={view === "asc" ? "active" : ""} onClick={() => setView("asc")}>
              {cls.ascendancies.find((a) => a.id === build.ascendancy)?.name ?? "Ascendancy"} tree
            </button>
          </span>
        ) : (
          <span className="meta" title="The ascendancy picker is in the header">No ascendancy: the class's second tree is hidden until you pick one</span>
        )}
        <button className="secondary small" onClick={() => confirmReset() && dispatch({ type: "resetTree", keep: [cls.start, ...(build.ascendancy ? [idx.ascendancyStarts.get(build.ascendancy)!] : [])] })}>
          Reset tree
        </button>
      </div>
      {sharedStart.length > 0 && (
        <p className="note-bar">
          {cls.name} starts at the same tree node as {sharedStart.join(" and ")}: one graph with six starts
          for the twelve classes, so the path and the point cost are the same. The passives are not always
          the same — some nodes read differently per class (Witch, Huntress and Druid have several), and the
          tree shows the version of the class you play.
        </p>
      )}
      {(lost.length > 0 || missing.length > 0) && (
        <div className="warn-bar">
          {lost.length > 0 && (
            <>
              {lost.length} taken node{lost.length === 1 ? " doesn't" : "s don't"} link to your start.{" "}
              <button className="secondary small" onClick={() => dispatch({ type: "deallocate", nodes: lost })}>Remove them</button>
            </>
          )}
          {missing.length > 0 && <> {missing.length} node{missing.length === 1 ? " is" : "s are"} not in this tree version ({missing.slice(0, 5).join(", ")}).</>}
        </div>
      )}
      <div className="tree-area">
        <TreeView
          areaKey={view === "asc" && build.ascendancy ? build.ascendancy : "main"}
          search={search}
          height="100%"
          attributePick={pick}
          assignSet={assignSet}
        />
      </div>
      <details className="tree-help">
        <summary>How the tree works</summary>
        <p className="meta">
          Click a node to take it with the shortest path, click a taken node to remove it and what hangs off it. Right-click a
          taken attribute node to pick Str/Dex/Int, or a pick-one notable to change its option. Scroll to zoom, drag to move.
          With Clicks set to Set 1 or Set 2, clicking a taken node toggles it into that weapon set (blue / red ring); the
          Active set decides which one the calculations use. Every class shares one passive tree and starts at its own
          root, but a few nodes read differently per class (Witch, Huntress, Druid), so the tree shows the version of the
          class you play; the ascendancy is a second, smaller tree of its own, and the two buttons above switch between them.
        </p>
      </details>
      {big.length > 0 && (
        <div className="chips">
          {big.map((n) => (
            <span key={n.id} className={`chip ${n.kind}`} title={n.lines.join("\n")}>
              {n.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function confirmReset(): boolean {
  return window.confirm("Remove every allocated node?");
}
