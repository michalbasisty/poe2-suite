/**
 * Reader for the game's passive skill graph files (Metadata/PassiveSkillGraph.psg): the tree's
 * groups, node positions and connections. Node stats and names come from PassiveSkills.
 * Layout as documented by PyPoE (psg2.py, PoE 2 version).
 */

export interface PsgNode {
  /** PassiveSkillGraphId of the node (PassiveSkills.PassiveSkillGraphId). */
  hash: number;
  /** Orbit index. */
  radius: number;
  /** Slot on the orbit, clockwise from the top. */
  position: number;
  connections: number[];
  /** Curvature of each connection. */
  splines: number[];
}

export interface PsgGroup {
  x: number;
  y: number;
  flag: number;
  nodes: PsgNode[];
}

export interface PsgFile {
  version: number[];
  skillsPerOrbit: number[];
  roots: number[];
  groups: PsgGroup[];
}

export function parsePsg(bin: Uint8Array): PsgFile {
  const v = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  let o = 0;
  const u8 = () => v.getUint8(o++);
  const u32 = () => ((o += 4), v.getUint32(o - 4, true));
  const i32 = () => ((o += 4), v.getInt32(o - 4, true));
  const f32 = () => ((o += 4), v.getFloat32(o - 4, true));

  const version = [u8(), u8()];
  const orbits = u8();
  const skillsPerOrbit = Array.from({ length: orbits }, u8);
  const rootCount = u32();
  if (rootCount > 1000) throw new Error(`psg: ${rootCount} roots, file format changed?`);
  const roots: number[] = [];
  for (let i = 0; i < rootCount; i++) {
    roots.push(u32());
    u32(); // always 0 so far
  }
  const groupCount = u32();
  const groups: PsgGroup[] = [];
  for (let g = 0; g < groupCount; g++) {
    const x = f32();
    const y = f32();
    const flag = u32();
    u32(); // unknown
    u8(); // unknown
    const nodeCount = u32();
    if (nodeCount > 10000) throw new Error(`psg: group ${g} has ${nodeCount} nodes, file format changed?`);
    const nodes: PsgNode[] = [];
    for (let n = 0; n < nodeCount; n++) {
      const hash = u32();
      const radius = u32();
      const position = u32();
      const connCount = u32();
      if (connCount > 1000) throw new Error(`psg: node ${hash} has ${connCount} connections, file format changed?`);
      const connections: number[] = [];
      const splines: number[] = [];
      for (let c = 0; c < connCount; c++) {
        connections.push(u32());
        splines.push(i32());
      }
      nodes.push({ hash, radius, position, connections, splines });
    }
    groups.push({ x, y, flag, nodes });
  }
  if (o !== bin.byteLength) throw new Error(`psg: ${bin.byteLength - o} bytes left over, file format changed?`);
  return { version, skillsPerOrbit, roots, groups };
}
