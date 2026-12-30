// Counting-sort grid. Only occupied cells are cleared/prefixed each frame.
// Double coordinates and the fixed shared query buffer preserve deterministic results.
// Cell members retain the former linked-list order (descending agent index).
export class SpatialGrid {
  constructor(cell = 2, half = 500, capacity = 8192) {
    this.cell = cell; this.half = half; this.size = half * 2 / cell;
    const cells = this.size * this.size;
    this.cellStart = new Uint32Array(cells);
    this.cellCount = new Uint32Array(cells);
    this.cellWrite = new Uint32Array(cells);
    this.cellTeams = new Uint32Array(cells);
    this.teamCount0 = 0; this.teamCount1 = 0;
    this.rowMin0 = new Int32Array(this.size); this.rowMax0 = new Int32Array(this.size);
    this.rowMin1 = new Int32Array(this.size); this.rowMax1 = new Int32Array(this.size);
    this.usedCount = 0;
    this.capacity = 0;
    this.length = 0;
    this.queryItems = new Int32Array(16384);
    // Largest result written by query/queryEnemies since the last collision query.
    this.qMax = 0;
    this.ensure(capacity);
  }
  ensure(length) {
    if (length <= this.capacity) return;
    const capacity = Math.max(length, this.capacity * 2, 16);
    for (const [name, Type] of [
      ['x', Float64Array], ['y', Float64Array], ['z', Float64Array],
      ['radius', Float64Array], ['extent', Float64Array],
      ['team', Int8Array], ['state', Int8Array], ['kind', Int8Array],
      ['teamItems0', Int32Array], ['teamItems1', Int32Array], ['cellOf', Int32Array], ['cellItems', Int32Array], ['usedCells', Uint32Array],
    ]) {
      const next = new Type(capacity);
      if (name === 'cellOf') next.fill(-1);
      if (this[name]) next.set(this[name]);
      this[name] = next;
    }
    this.capacity = capacity;
  }
  build(agents, copyProps = true) {
    this.ensure(agents.length);
    const counts = this.cellCount, starts = this.cellStart, write = this.cellWrite;
    const used = this.usedCells, cellOf = this.cellOf, size = this.size;
    const cellTeams = this.cellTeams, xs = this.x, ys = this.y, zs = this.z;
    const radius = this.radius, extent = this.extent, team = this.team;
    const state = this.state, kind = this.kind;
    const teamItems0 = this.teamItems0, teamItems1 = this.teamItems1;
    const rowMin0 = this.rowMin0, rowMax0 = this.rowMax0, rowMin1 = this.rowMin1, rowMax1 = this.rowMax1;
    const half = this.half, cell = this.cell;
    for (let k = 0; k < this.usedCount; k++) { counts[used[k]] = 0; cellTeams[used[k]] = 0; }
    rowMin0.fill(size); rowMin1.fill(size);
    rowMax0.fill(-1); rowMax1.fill(-1);
    let usedCount = 0, teamCount0 = 0, teamCount1 = 0;
    const n = agents.length;
    for (let i = 0; i < n; i++) {
      const a = agents[i];
      if (copyProps) {
        xs[i] = a.x; ys[i] = a.y; zs[i] = a.z;
        radius[i] = a.radius; extent[i] = a.ext;
        team[i] = a.team; state[i] = a.state; kind[i] = a.kind;
      }
      // ALIVE=0, GETUP=2: riderless mounts still participate in collisions.
      if (a.state !== 0 && a.state !== 2) { cellOf[i] = -1; continue; }
      let cx = Math.floor((a.x + half) / cell); cx = cx < 0 ? 0 : cx >= size ? size - 1 : cx;
      let cz = Math.floor((a.z + half) / cell); cz = cz < 0 ? 0 : cz >= size ? size - 1 : cz;
      const c = cz * size + cx;
      cellOf[i] = c;
      if (counts[c]++ === 0) used[usedCount++] = c;
      if (a.team >= 0 && !a.riderless) cellTeams[c] |= 1 << a.team;
      if (!a.riderless) {
        if (a.team === 0) {
          teamItems0[teamCount0++] = i;
          if (cx < rowMin0[cz]) rowMin0[cz] = cx;
          if (cx > rowMax0[cz]) rowMax0[cz] = cx;
        } else if (a.team === 1) {
          teamItems1[teamCount1++] = i;
          if (cx < rowMin1[cz]) rowMin1[cz] = cx;
          if (cx > rowMax1[cz]) rowMax1[cz] = cx;
        }
      }
    }
    let offset = 0;
    for (let k = 0; k < usedCount; k++) {
      const c = used[k], count = counts[c];
      starts[c] = offset; write[c] = count; offset += count;
    }
    const items = this.cellItems;
    for (let i = 0; i < n; i++) {
      const c = cellOf[i];
      if (c >= 0) items[starts[c] + --write[c]] = i;
    }
    this.usedCount = usedCount;
    this.teamCount0 = teamCount0; this.teamCount1 = teamCount1;
    this.length = agents.length;
  }
  // Membership remains a start-of-step snapshot, matching the old broad phase.
  // Coordinates are refreshed after movement and kept current during collisions.
  refreshPositions(agents) {
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      this.x[i] = a.x; this.y[i] = a.y; this.z[i] = a.z; this.state[i] = a.state;
    }
  }
  // AI callers consume enemies only. Outside that phase World keeps the
  // historical shared-buffer contents, including nested collision queries.
  queryEnemies(x, z, radius, team) {
    if (this.length > this.queryItems.length) return this.query(x, z, radius);
    const starts = this.cellStart, counts = this.cellCount, items = this.cellItems;
    const out = this.queryItems, size = this.size, cell = this.cell, half = this.half;
    const min = team === 0 ? this.rowMin1 : team === 1 ? this.rowMin0 : null;
    const max = team === 0 ? this.rowMax1 : this.rowMax0, enemies = ~(1 << team);
    const cellTeams = this.cellTeams, itemTeam = this.team;
    let x0 = Math.floor((x - radius + half) / cell); x0 = x0 < 0 ? 0 : x0 >= size ? size - 1 : x0;
    let x1 = Math.floor((x + radius + half) / cell); x1 = x1 < 0 ? 0 : x1 >= size ? size - 1 : x1;
    let z0 = Math.floor((z - radius + half) / cell); z0 = z0 < 0 ? 0 : z0 >= size ? size - 1 : z0;
    let z1 = Math.floor((z + radius + half) / cell); z1 = z1 < 0 ? 0 : z1 >= size ? size - 1 : z1;
    let n = 0;
    for (let zz = z0; zz <= z1; zz++) {
      const row = zz * size;
      const lo = min ? Math.max(x0, min[zz]) : x0, hi = min ? Math.min(x1, max[zz]) : x1;
      for (let xx = lo; xx <= hi; xx++) {
        const c = row + xx;
        if (!(cellTeams[c] & enemies)) continue;
        const start = starts[c], end = start + counts[c];
        for (let k = start; k < end; k++) {
          const i = items[k];
          if (itemTeam[i] >= 0 && itemTeam[i] !== team) out[n++] = i;
        }
      }
    }
    if (n > this.qMax) this.qMax = n;
    return n;
  }
  query(x, z, radius) {
    const starts = this.cellStart, counts = this.cellCount, items = this.cellItems;
    const out = this.queryItems, size = this.size, cell = this.cell, half = this.half, cap = out.length;
    let x0 = Math.floor((x - radius + half) / cell); x0 = x0 < 0 ? 0 : x0 >= size ? size - 1 : x0;
    let x1 = Math.floor((x + radius + half) / cell); x1 = x1 < 0 ? 0 : x1 >= size ? size - 1 : x1;
    let z0 = Math.floor((z - radius + half) / cell); z0 = z0 < 0 ? 0 : z0 >= size ? size - 1 : z0;
    let z1 = Math.floor((z + radius + half) / cell); z1 = z1 < 0 ? 0 : z1 >= size ? size - 1 : z1;
    let n = 0;
    for (let zz = z0; zz <= z1; zz++) {
      const row = zz * size;
      for (let xx = x0; xx <= x1; xx++) {
        const c = row + xx, start = starts[c], end = start + counts[c];
        for (let k = start; k < end && n < cap; k++) out[n++] = items[k];
      }
    }
    if (n > this.qMax) this.qMax = n;
    return n;
  }
}
