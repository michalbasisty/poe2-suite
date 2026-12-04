import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { calculate } from "../calc/index.ts";
import { usePlanner } from "../context.tsx";
import { ATTRIBUTE_CHOICE, type TreeNode } from "../data/types.ts";
import { reduce } from "../state/build.ts";
import { deltaRows, formatDelta, type DeltaRow } from "./delta.ts";
import { area, classesAtStart, jewelRadius, nodeView, pathTo, removalSet, startLabel } from "./logic.ts";

/**
 * Canvas tree viewer for one area: the main tree, or one ascendancy.
 * Drag to pan, wheel to zoom, click to take a node (with the shortest path) or to remove it
 * (with whatever it orphans), right-click an attribute or pick-one node to change its choice.
 */

const RADIUS: Record<TreeNode["kind"], number> = { normal: 28, notable: 46, keystone: 64, jewel: 44, ascendancyStart: 40, classStart: 80, mastery: 40 };
const ATTR_NAMES: Record<number, string> = { [ATTRIBUTE_CHOICE.str]: "Strength", [ATTRIBUTE_CHOICE.dex]: "Dexterity", [ATTRIBUTE_CHOICE.int]: "Intelligence" };

interface View {
  scale: number;
  x: number;
  y: number;
}

export function TreeView({ areaKey, search, height, attributePick, assignSet = 0 }: { areaKey: string; search: string; height: number | string; attributePick?: number; assignSet?: 0 | 1 | 2 }) {
  const { data, idx, build, cls, dispatch, result } = usePlanner();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [view, setView] = useState<View | null>(null);
  const [hover, setHover] = useState<{ node: TreeNode; sx: number; sy: number } | null>(null);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);
  const set1 = useMemo(() => new Set(build.tree.weaponSet1 ?? []), [build.tree.weaponSet1]);
  const set2 = useMemo(() => new Set(build.tree.weaponSet2 ?? []), [build.tree.weaponSet2]);

  // The tree as the selected class sees it: some nodes carry a class-specific name and stats.
  const nodes = useMemo(
    () => data.tree.nodes.filter((n) => area(n) === areaKey && !n.choiceOption).map((n) => nodeView(n, cls.name, build.ascendancy)),
    [data, areaKey, cls.name, build.ascendancy],
  );
  const bounds = useMemo(() => {
    if (areaKey === "main") return data.tree.bounds;
    const xs = nodes.map((n) => n.x);
    const ys = nodes.map((n) => n.y);
    return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
  }, [data, nodes, areaKey]);
  const allocated = useMemo(() => new Set(build.tree.nodes), [build.tree.nodes]);
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q.length < 2) return new Set<number>();
    return new Set(nodes.filter((n) => n.name.toLowerCase().includes(q) || n.lines.some((l) => l.toLowerCase().includes(q))).map((n) => n.id));
  }, [nodes, search]);

  const preview = useMemo(() => {
    if (!hover) return { add: new Set<number>(), remove: new Set<number>() };
    if (allocated.has(hover.node.id)) return { add: new Set<number>(), remove: new Set(removalSet(idx, cls, allocated, hover.node.id)) };
    return { add: new Set(pathTo(idx, cls, allocated, hover.node.id)), remove: new Set<number>() };
  }, [hover, allocated, idx, cls]);

  // What taking (or removing) the hovered node would change, calculated on the same engine as the
  // sidebar. The candidate build is made by the same reducer the click uses, so the number in the
  // tooltip is the number you get after clicking (attribute picks and weapon-set clicks included).
  const candidate = useMemo(() => {
    if (!hover || !result) return undefined;
    if (allocated.has(hover.node.id)) {
      const nodes = removalSet(idx, cls, allocated, hover.node.id);
      return { id: hover.node.id, build: reduce(build, { type: "deallocate", nodes }) };
    }
    const path = pathTo(idx, cls, allocated, hover.node.id);
    if (!path.length) return undefined;
    const choices = attributePick ? Object.fromEntries(path.filter((id) => idx.get(id)?.attribute).map((id) => [id, attributePick])) : undefined;
    let next = reduce(build, { type: "allocate", nodes: path, choices });
    if (assignSet) next = reduce(next, { type: "weaponSetNode", set: assignSet, nodes: path, on: true });
    return { id: hover.node.id, build: next };
  }, [hover, result, allocated, preview, idx, cls, build, attributePick, assignSet]);

  const [delta, setDelta] = useState<{ id: number; rows: DeltaRow[] } | null>(null);
  useEffect(() => {
    setDelta(null);
    if (!candidate || !result) return;
    let live = true;
    const t = setTimeout(() => {
      calculate(data, candidate.build)
        .then((r) => {
          if (live) setDelta({ id: candidate.id, rows: deltaRows(result, r.result) });
        })
        .catch(() => {});
    }, 120);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [candidate, data, result]);

  // Size to the container.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const fit = useCallback((): View => {
    const pad = 200;
    const w = bounds.maxX - bounds.minX + pad * 2;
    const h = bounds.maxY - bounds.minY + pad * 2;
    const scale = Math.min(size.w / w, size.h / h);
    return { scale, x: size.w / 2 - ((bounds.minX + bounds.maxX) / 2) * scale, y: size.h / 2 - ((bounds.minY + bounds.maxY) / 2) * scale };
  }, [bounds, size]);

  useEffect(() => setView(null), [areaKey]);
  const v = view ?? fit();

  // Centre on the class start the first time the main tree shows.
  const centred = useRef<string>("");
  useEffect(() => {
    // Re-centre when the class or the canvas size changes (the canvas often measures its real size
    // one render after mount; centring only once would draw the tree off-screen in small windows).
    const key = `${cls.name}@${size.w}x${size.h}`;
    if (areaKey !== "main" || centred.current === key || size.w < 50) return;
    centred.current = key;
    const s = idx.get(cls.start);
    if (!s) return;
    const scale = Math.min(size.w, size.h) / 9000;
    setView({ scale, x: size.w / 2 - s.x * scale, y: size.h / 2 - s.y * scale });
  }, [areaKey, cls, idx, size]);

  // Draw.
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = size.w * dpr;
    c.height = size.h * dpr;
    const g = c.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size.w, size.h);
    const sx = (x: number) => x * v.scale + v.x;
    const sy = (y: number) => y * v.scale + v.y;
    const inView = (n: TreeNode) => sx(n.x) > -50 && sx(n.x) < size.w + 50 && sy(n.y) > -50 && sy(n.y) < size.h + 50;

    // Jewel radius: show the area an equipped jewel affects, from its own radius stat.
    for (const [socket, slot] of Object.entries(build.tree.jewels ?? {})) {
      const node = idx.get(Number(socket));
      const item = build.items[slot as keyof typeof build.items];
      if (!node || !item || !allocated.has(node.id)) continue;
      const radius = jewelRadius(data, item);
      if (!radius) continue;
      g.beginPath();
      g.arc(sx(node.x), sy(node.y), radius * v.scale, 0, Math.PI * 2);
      g.fillStyle = "rgba(216,180,106,0.07)";
      g.fill();
      g.strokeStyle = "rgba(216,180,106,0.4)";
      g.lineWidth = 1.5;
      g.stroke();
    }

    // Links
    const seen = new Set<string>();
    g.lineCap = "round";
    for (const n of nodes) {
      for (const l of n.links) {
        const m = idx.get(l);
        if (!m || area(m) !== areaKey || m.choiceOption) continue;
        const key = n.id < l ? `${n.id}-${l}` : `${l}-${n.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (!inView(n) && !inView(m)) continue;
        // Class starts link to their neighbours; don't draw start-to-start spokes.
        if (n.kind === "classStart" && m.kind === "classStart") continue;
        const both = allocated.has(n.id) && allocated.has(m.id);
        const adding = (preview.add.has(n.id) || allocated.has(n.id)) && (preview.add.has(m.id) || allocated.has(m.id)) && (preview.add.has(n.id) || preview.add.has(m.id));
        const removing = both && (preview.remove.has(n.id) || preview.remove.has(m.id));
        g.strokeStyle = removing ? "#d0645a" : adding ? "#6aa6d8" : both ? "#c8a45a" : "#3b3540";
        g.lineWidth = Math.max(1, (both || adding ? 10 : 6) * v.scale);
        g.beginPath();
        g.moveTo(sx(n.x), sy(n.y));
        g.lineTo(sx(m.x), sy(m.y));
        g.stroke();
      }
    }

    // Nodes
    for (const n of nodes) {
      if (!inView(n)) continue;
      const r = Math.max(n.kind === "normal" ? 1.5 : 3, RADIUS[n.kind] * v.scale);
      const on = allocated.has(n.id);
      const x = sx(n.x);
      const y = sy(n.y);
      let fill = "#4a4350";
      if (n.kind === "notable") fill = "#6b5f73";
      if (n.kind === "keystone") fill = "#8a6f9c";
      if (n.kind === "jewel") fill = "#3d6b6b";
      if (n.kind === "classStart") fill = n.id === cls.start ? "#c8a45a" : "#2a252e";
      if (n.kind === "ascendancyStart") fill = "#8a7a50";
      if (!n.name && n.ascendancy) fill = "#2f2a33";
      if (on) fill = "#e2c070";
      if (preview.add.has(n.id)) fill = "#6aa6d8";
      if (preview.remove.has(n.id)) fill = "#d0645a";
      g.fillStyle = fill;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
      if (n.kind === "keystone" || n.kind === "notable") {
        g.strokeStyle = on ? "#fff3d0" : "#9a9187";
        g.lineWidth = 1;
        g.stroke();
      }
      if (matches.has(n.id)) {
        g.strokeStyle = "#7fe36a";
        g.lineWidth = 2.5;
        g.beginPath();
        g.arc(x, y, r + 4, 0, Math.PI * 2);
        g.stroke();
      }
      // Weapon sets: a blue ring for set 1, a red ring for set 2.
      if (on && (set1.has(n.id) || set2.has(n.id))) {
        g.strokeStyle = set1.has(n.id) ? "#5f9ee0" : "#d0645a";
        g.lineWidth = 2;
        g.beginPath();
        g.arc(x, y, r + 6.5, 0, Math.PI * 2);
        g.stroke();
      }
      // Attribute picks: a letter on taken attribute nodes once zoomed in.
      if (on && n.attribute && r > 6) {
        const pick = build.tree.choices?.[n.id];
        g.fillStyle = "#1a1408";
        g.font = `${Math.round(r * 1.1)}px system-ui`;
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.fillText(pick === ATTRIBUTE_CHOICE.dex ? "D" : pick === ATTRIBUTE_CHOICE.int ? "I" : pick === ATTRIBUTE_CHOICE.str ? "S" : "?", x, y + 1);
      }
      if ((n.kind === "keystone" || n.kind === "classStart" || (n.kind === "notable" && !n.ascendancy && v.scale > 0.09) || (n.ascendancy && n.kind === "notable" && v.scale > 0.08)) && v.scale > 0.035) {
        g.fillStyle = on ? "#f3e2b0" : "#b8afa4";
        g.font = `${n.kind === "classStart" ? 13 : 11}px system-ui`;
        g.textAlign = "center";
        g.textBaseline = "top";
        g.fillText(n.kind === "classStart" ? startLabel(data, n.id, cls) || n.name : n.name, x, y + r + 3);
      }
    }
  }, [nodes, size, v, allocated, preview, matches, idx, areaKey, cls, build.tree.choices, set1, set2, build.tree.jewels, build.items, data]);

  const nodeAt = (sx: number, sy: number): TreeNode | undefined => {
    let best: TreeNode | undefined;
    let bestD = Infinity;
    for (const n of nodes) {
      const dx = n.x * v.scale + v.x - sx;
      const dy = n.y * v.scale + v.y - sy;
      const d = dx * dx + dy * dy;
      const r = Math.max(8, RADIUS[n.kind] * v.scale + 4);
      if (d < r * r && d < bestD) {
        best = n;
        bestD = d;
      }
    }
    return best;
  };

  const local = (e: React.MouseEvent | React.WheelEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const onWheel = (e: React.WheelEvent) => {
    const p = local(e);
    const k = Math.exp(-e.deltaY * 0.0015);
    const scale = Math.min(1.5, Math.max(0.01, v.scale * k));
    const f = scale / v.scale;
    setView({ scale, x: p.x - (p.x - v.x) * f, y: p.y - (p.y - v.y) * f });
  };

  const onDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    drag.current = { x: e.clientX, y: e.clientY, vx: v.x, vy: v.y, moved: false };
  };
  const onMove = (e: React.MouseEvent) => {
    const d = drag.current;
    if (d) {
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
      if (d.moved) {
        setView({ scale: v.scale, x: d.vx + dx, y: d.vy + dy });
        setHover(null);
        return;
      }
    }
    const p = local(e);
    const n = nodeAt(p.x, p.y);
    setHover(n ? { node: n, sx: p.x, sy: p.y } : null);
  };
  const onUp = (e: React.MouseEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved || e.button !== 0) return;
    const p = local(e);
    const n = nodeAt(p.x, p.y);
    if (!n || n.kind === "classStart" || n.kind === "ascendancyStart") return;
    // Weapon-set mode: only allocated nodes can belong to a set; clicking toggles membership.
    if (assignSet && allocated.has(n.id)) {
      const inSet = (assignSet === 1 ? set1 : set2).has(n.id);
      dispatch({ type: "weaponSetNode", set: assignSet, nodes: [n.id], on: !inSet });
      return;
    }
    if (allocated.has(n.id)) dispatch({ type: "deallocate", nodes: removalSet(idx, cls, allocated, n.id) });
    else {
      const path = pathTo(idx, cls, allocated, n.id);
      // New "+5 to any Attribute" nodes get the toolbar's pick; right-click changes one.
      const choices = attributePick ? Object.fromEntries(path.filter((id) => idx.get(id)?.attribute).map((id) => [id, attributePick])) : undefined;
      if (path.length) dispatch({ type: "allocate", nodes: path, choices });
      if (assignSet && path.length) dispatch({ type: "weaponSetNode", set: assignSet, nodes: path, on: true });
    }
  };
  const onContext = (e: React.MouseEvent) => {
    e.preventDefault();
    const p = local(e);
    const n = nodeAt(p.x, p.y);
    if (!n || !allocated.has(n.id)) return;
    const cur = build.tree.choices?.[n.id];
    if (n.attribute) {
      const next = cur === ATTRIBUTE_CHOICE.str ? ATTRIBUTE_CHOICE.dex : cur === ATTRIBUTE_CHOICE.dex ? ATTRIBUTE_CHOICE.int : ATTRIBUTE_CHOICE.str;
      dispatch({ type: "choice", node: n.id, value: next });
    } else if (n.multipleChoice && n.options?.length) {
      const i = cur !== undefined ? n.options.indexOf(cur) : -1;
      dispatch({ type: "choice", node: n.id, value: n.options[(i + 1) % n.options.length] });
    }
  };

  const tip = hover?.node;
  const choice = tip ? build.tree.choices?.[tip.id] : undefined;
  const picked = choice !== undefined ? idx.get(choice) : undefined;
  const pickedView = picked ? nodeView(picked, cls.name, build.ascendancy) : undefined;
  return (
    <div className="tree" ref={wrapRef} style={{ height }}>
      <canvas
        ref={canvasRef}
        style={{ width: size.w, height: size.h }}
        onWheel={onWheel}
        onMouseDown={onDown}
        onMouseMove={onMove}
        onMouseUp={onUp}
        onMouseLeave={() => {
          drag.current = null;
          setHover(null);
        }}
        onContextMenu={onContext}
      />
      <div className="tree-tools">
        <button className="secondary small" onClick={() => setView(fit())}>Fit</button>
        <button className="secondary small" onClick={() => setView({ ...v, scale: v.scale * 1.4, x: size.w / 2 - (size.w / 2 - v.x) * 1.4, y: size.h / 2 - (size.h / 2 - v.y) * 1.4 })}>+</button>
        <button className="secondary small" onClick={() => setView({ ...v, scale: v.scale / 1.4, x: size.w / 2 - (size.w / 2 - v.x) / 1.4, y: size.h / 2 - (size.h / 2 - v.y) / 1.4 })}>−</button>
        {matches.size > 0 && <span className="meta">{matches.size} found</span>}
      </div>
      {tip && (
        <div className="tooltip" style={{ left: Math.min(hover!.sx + 16, size.w - 300), top: Math.min(hover!.sy + 16, Math.max(8, size.h - 280)) }}>
          <div className={`tip-name ${tip.kind}`}>{tip.name || "Path"}</div>
          {tip.attribute && <div className="tip-line">+5 to {choice ? ATTR_NAMES[choice] : "any Attribute"}</div>}
          {tip.lines.map((l, i) => (
            <div key={i} className="tip-line">{l}</div>
          ))}
          {tip.multipleChoice && tip.options && (
            <div className="tip-line">
              Choice: {choice ? (pickedView?.name ?? choice) : "none"}
              {pickedView?.lines.map((l, i) => <div key={i} className="meta">{l}</div>)}
            </div>
          )}
          {tip.kind === "classStart" && (
            <div className="tip-line meta">
              Opening passives:{" "}
              {tip.links
                .map((id) => idx.get(id))
                .filter((n) => n && !n.ascendancy && n.kind !== "classStart" && n.kind !== "ascendancyStart")
                .map((n) => nodeView(n!, cls.name, build.ascendancy).name)
                .join(", ") || "none"}
            </div>
          )}
          {tip.grantedSkill && <div className="tip-line meta">Grants skill: {data.skills[tip.grantedSkill]?.name ?? tip.grantedSkill}</div>}
          {delta && delta.id === tip.id && delta.rows.length > 0 && (
            <div className="tip-delta">
              <div className="tip-delta-head">vs now</div>
              {delta.rows.map((r) => (
                <div key={r.label} className="delta-row">
                  <span>{r.label}</span>
                  <span className={r.after > r.before ? "good" : "bad"}>
                    {formatDelta(r.after - r.before, r.digits)}
                    {r.suffix ?? ""}
                    {r.percent !== undefined ? ` (${r.percent > 0 ? "+" : ""}${r.percent.toFixed(1)}%)` : ""}
                  </span>
                </div>
              ))}
            </div>
          )}
          {delta && delta.id === tip.id && delta.rows.length === 0 && <div className="tip-delta meta">No change to DPS, life, defences or resists</div>}
          <div className="tip-hint">
            {allocated.has(tip.id)
              ? `Click to remove ${preview.remove.size} node${preview.remove.size === 1 ? "" : "s"}${tip.attribute || tip.multipleChoice ? " · right-click to change choice" : ""}`
              : preview.add.size
                ? `Click to take ${preview.add.size} point${preview.add.size === 1 ? "" : "s"}`
                : tip.kind === "classStart"
                  ? tip.id === cls.start
                    ? "Class start"
                    : `Class start of ${classesAtStart(data, tip.id).join(" and ")}`
                  : "Can't reach from your start"}
          </div>
        </div>
      )}
    </div>
  );
}
