// Counting-sort grid. Only occupied cells are cleared/prefixed each frame.
// Double coordinates and the fixed shared query buffer preserve deterministic results.
// Cell members retain the former linked-list order (descending agent index).

export class SpatialGrid {
  constructor(cell = 2, half = 500, capacity = 8192) {
    this.cell = cell; this.invCell = 1 / cell; this.half = half; this.size = half * 2 / cell;
    const cells = this.size * this.size;
    this.cellStart = new Uint32Array(cells);
    this.cellCount = new Uint32Array(cells);
    this.cellWrite = new Uint32Array(cells);
    this.cellTeams = new Uint32Array(cells);
    this.rowMin0 = new Int32Array(this.size); this.rowMax0 = new Int32Array(this.size);
    this.rowMin1 = new Int32Array(this.size); this.rowMax1 = new Int32Array(this.size);
    this.usedCount = 0;
    this.capacity = 0;
    this.length = 0;
    this.querySeq = 0;
    this.queryItems = new Int32Array(16384);
    this.ensure(capacity);
  }
  ensure(length) {
    if (length <= this.capacity) return;
    const capacity = Math.max(length, this.capacity * 2, 16);
    for (const [name, Type] of [
      ['x', Float64Array], ['y', Float64Array], ['z', Float64Array],
      ['radius', Float64Array], ['extent', Float64Array],
      ['team', Int8Array], ['state', Int8Array], ['kind', Int8Array],
      ['cellOf', Int32Array], ['cellItems', Int32Array], ['usedCells', Uint32Array],
    ]) {
      const next = new Type(capacity);
      if (name === 'cellOf') next.fill(-1);
      if (this[name]) next.set(this[name]);
      this[name] = next;
    }
    this.capacity = capacity;
  }
  build(agents, staticMeta = false) {
    const len = agents.length;
    this.ensure(len);
    const counts = this.cellCount, starts = this.cellStart, write = this.cellWrite;
    const used = this.usedCells, cellOf = this.cellOf, cellTeams = this.cellTeams;
    const size = this.size, half = this.half, invCell = this.invCell, maxC = size - 1;
    const gx = this.x, gy = this.y, gz = this.z, gRad = this.radius, gExt = this.extent;
    const gTeam = this.team, gState = this.state, gKind = this.kind;
    const rMin0 = this.rowMin0, rMax0 = this.rowMax0, rMin1 = this.rowMin1, rMax1 = this.rowMax1;
    for (let k = 0, u = this.usedCount; k < u; k++) { const c = used[k]; counts[c] = 0; cellTeams[c] = 0; }
    rMin0.fill(size); rMin1.fill(size);
    rMax0.fill(-1); rMax1.fill(-1);
    let usedCount = 0;
    for (let i = 0; i < len; i++) {
      const a = agents[i];
      const st = a.state;
      gState[i] = st;
      if (!staticMeta) {
        gRad[i] = a.radius; gExt[i] = a.ext; gTeam[i] = a.team; gKind[i] = a.kind;
      }
      // ALIVE=0, GETUP=2: riderless mounts still participate in collisions.
      if (st !== 0 && st !== 2) {
        if (!staticMeta) { gx[i] = a.x; gy[i] = a.y; gz[i] = a.z; }
        cellOf[i] = -1;
        continue;
      }
      const ax = a.x, az = a.z;
      gx[i] = ax; gy[i] = a.y; gz[i] = az;
      let cx = (ax + half) * invCell;
      cx = cx <= 0 ? 0 : cx >= size ? maxC : cx | 0;
      let cz = (az + half) * invCell;
      cz = cz <= 0 ? 0 : cz >= size ? maxC : cz | 0;
      const c = cz * size + cx;
      cellOf[i] = c;
      if (counts[c]++ === 0) used[usedCount++] = c;
      if (!a.riderless) {
        const tm = a.team;
        if (tm >= 0) cellTeams[c] |= 1 << tm;
        if (tm === 0) {
          if (cx < rMin0[cz]) rMin0[cz] = cx;
          if (cx > rMax0[cz]) rMax0[cz] = cx;
        } else if (tm === 1) {
          if (cx < rMin1[cz]) rMin1[cz] = cx;
          if (cx > rMax1[cz]) rMax1[cz] = cx;
        }
      }
    }
    let offset = 0;
    for (let k = 0; k < usedCount; k++) {
      const c = used[k];
      starts[c] = offset; offset += counts[c]; write[c] = offset;
    }
    const items = this.cellItems;
    for (let i = 0; i < len; i++) {
      const c = cellOf[i];
      if (c >= 0) items[--write[c]] = i;
    }
    this.usedCount = usedCount;
    this.length = len;
  }
  // Membership remains a start-of-step snapshot, matching the old broad phase.
  // Coordinates are refreshed after movement and kept current during collisions.
  refreshPositions(agents) {
    const gx = this.x, gy = this.y, gz = this.z, gState = this.state, cellOf = this.cellOf;
    for (let i = 0, len = agents.length; i < len; i++) {
      if (cellOf[i] < 0) continue;
      const a = agents[i];
      gx[i] = a.x; gy[i] = a.y; gz[i] = a.z; gState[i] = a.state;
    }
  }
  // AI callers consume enemies only. Outside that phase World keeps the
  // historical shared-buffer contents, including nested collision queries.
  queryEnemies(x, z, radius, team) {
    if (this.length > this.queryItems.length) return this.query(x, z, radius);
    const starts = this.cellStart, counts = this.cellCount, items = this.cellItems;
    const out = this.queryItems, size = this.size, half = this.half, invCell = this.invCell, maxC = size - 1;
    const cellTeams = this.cellTeams, gTeam = this.team;
    let x0 = (x - radius + half) * invCell; x0 = x0 <= 0 ? 0 : x0 >= size ? maxC : x0 | 0;
    let x1 = (x + radius + half) * invCell; x1 = x1 <= 0 ? 0 : x1 >= size ? maxC : x1 | 0;
    let z0 = (z - radius + half) * invCell; z0 = z0 <= 0 ? 0 : z0 >= size ? maxC : z0 | 0;
    let z1 = (z + radius + half) * invCell; z1 = z1 <= 0 ? 0 : z1 >= size ? maxC : z1 | 0;
    const min = team === 0 ? this.rowMin1 : team === 1 ? this.rowMin0 : null;
    const max = team === 0 ? this.rowMax1 : this.rowMax0, enemies = ~(1 << team);
    let n = 0;
    for (let cz = z0; cz <= z1; cz++) {
      const row = cz * size;
      const lo = min ? (x0 > min[cz] ? x0 : min[cz]) : x0;
      const hi = min ? (x1 < max[cz] ? x1 : max[cz]) : x1;
      for (let cx = lo; cx <= hi; cx++) {
        const c = row + cx;
        if (!(cellTeams[c] & enemies)) continue;
        const s = starts[c], end = s + counts[c];
        for (let k = s; k < end; k++) {
          const i = items[k];
          const t = gTeam[i];
          if (t >= 0 && t !== team) out[n++] = i;
        }
      }
    }
    return n;
  }
  query(x, z, radius) {
    this.querySeq++;
    const starts = this.cellStart, counts = this.cellCount, items = this.cellItems;
    const out = this.queryItems, maxOut = out.length;
    const size = this.size, half = this.half, invCell = this.invCell, maxC = size - 1;
    let x0 = (x - radius + half) * invCell; x0 = x0 <= 0 ? 0 : x0 >= size ? maxC : x0 | 0;
    let x1 = (x + radius + half) * invCell; x1 = x1 <= 0 ? 0 : x1 >= size ? maxC : x1 | 0;
    let z0 = (z - radius + half) * invCell; z0 = z0 <= 0 ? 0 : z0 >= size ? maxC : z0 | 0;
    let z1 = (z + radius + half) * invCell; z1 = z1 <= 0 ? 0 : z1 >= size ? maxC : z1 | 0;
    let n = 0;
    for (let cz = z0; cz <= z1; cz++) {
      const row = cz * size;
      for (let cx = x0; cx <= x1; cx++) {
        const c = row + cx;
        const cnt = counts[c];
        if (cnt === 0) continue;
        const s = starts[c];
        if (n + cnt <= maxOut) {
          for (let k = s, end = s + cnt; k < end; k++) out[n++] = items[k];
        } else {
          for (let k = s, end = s + cnt; k < end && n < maxOut; k++) out[n++] = items[k];
          return n;
        }
      }
    }
    return n;
  }
}
