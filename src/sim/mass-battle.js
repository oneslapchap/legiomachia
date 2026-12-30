import { rand, clamp, wrapAngle } from '../util.js';
import { K_ENG, K_INF, WEAPONS } from './defs.js';
import { S_ALIVE, S_DEAD, S_GONE } from './agent.js';

// Each soldier owns health, kills and a place in the ranks. Positions are
// evaluated from that slot and the regiment transform, shared with the GPU.
class Soldier {
  constructor(reg, slot, idx) {
    this.reg = reg;
    this.slot = slot;
    this.idx = idx;
    this.state = S_ALIVE;
    this.kills = 0;
    this.hp = this.maxHp;
  }
  get id() { return this.idx + 1; }
  get model() { return this.reg.models[this.idx % this.reg.models.length]; }
  get name() { return this.model.name; }
  get stats() { return this.model.stats; }
  get crew() { return this.model.crew; }
  get maxHp() { return this.model.maxHp; }
  get kind() { return this.reg.kind; }
  get team() { return this.reg.team; }
  get type() { return this.reg.type; }
  get T() { return this.reg.T; }
  get weapon() { return this.T.weapon; }
  get heading() { return this.reg.facing; }
  get morale() { return this.reg.morale; }
  get stamina() { return this.reg.stamina; }
  get vx() { return this.reg.avx; }
  get vz() { return this.reg.avz; }
  get x() {
    const r = this.reg, i = this.slot * 3;
    return r.cx + (r.offsets[i] * r.cdz + r.offsets[i + 2] * r.cdx) * r.fs;
  }
  get z() {
    const r = this.reg, i = this.slot * 3;
    return r.cz + (r.offsets[i + 2] * r.cdz - r.offsets[i] * r.cdx) * r.fs;
  }
  get y() { return this.reg.world.stage.floorAt(this.x, this.z); }
}

// Group files into blocks with aisles so ranks stay legible in overview.
function rankOffset(i, count) {
  const block = 40, gap = 9;
  return i - (count - 1) / 2 + gap * (Math.floor(i / block) - Math.floor((count - 1) / block) / 2);
}

export class MassBattle {
  constructor(w, total) {
    // Landing troops start ashore. Include relief columns in the opening line.
    w.landing = null;
    if (w.objective.mode === 'reinforce') {
      for (const wave of w.objective.waves) wave.t = 0;
      w.objective.updateWaves();
    }
    const scalable = r => !r.T.commander && r.kind !== K_ENG;
    const fixed = w.regs.reduce((n, r) => n + (scalable(r) ? 0 : r.initial), 0);
    const weight = w.regs.reduce((n, r) => n + (scalable(r) ? r.initial : 0), 0);
    const ratio = (total - fixed) / weight;
    this.samples = [];
    w.agents = new Array(total);
    let offset = 0, sum = 0;
    for (const r of w.regs) {
      // Cumulative rounding preserves the exact requested total.
      const count = scalable(r) ? Math.round((sum + r.initial) * ratio) - Math.round(sum * ratio) : r.initial;
      if (scalable(r)) sum += r.initial;
      const scale = Math.sqrt(count / r.initial);
      r.models = r.aboard || r.agents;
      if (r.aboard) {
        r.cz = Math.max(r.cz, w.stage.shoreZ(r.cx) + 10);
        r.aboard = null;
      }
      r.cols = r.effCols = Math.min(count, Math.max(1, Math.round(r.cols * scale)));
      const spacing = scalable(r) ? 0.72 / scale : 1;
      r.spX *= spacing; r.spZ *= spacing;
      if (scalable(r)) r.formation = 'normal';
      r.initial = r.alive = count;
      r.agents = new Array(count);
      r.offsets = new Float32Array(count * 3);
      r.cooldown = rand();
      r.shots = WEAPONS[r.T.weapon]?.ranged?.ammo ?? Infinity;
      const rows = Math.ceil(count / r.cols);
      r.depth = (1 + 2 * rankOffset(rows - 1, rows)) * r.spZ;
      for (let i = 0; i < count; i++) {
        r.offsets[i * 3] = (rankOffset(i % r.cols, r.cols) + (rand() - 0.5) * 0.18) * r.spX;
        r.offsets[i * 3 + 2] = (-rankOffset(Math.floor(i / r.cols), rows) + (rand() - 0.5) * 0.18) * r.spZ;
        w.agents[offset] = r.agents[i] = new Soldier(r, i, offset);
        offset++;
      }
      r.slotMap = r.agents;
      if (r.captain) r.captain = r.agents[Math.floor(r.cols / 2)];
      if (r.bearer) r.bearer = r.agents[Math.min(count - 1, r.cols + Math.floor(r.cols / 2))];
    }
    for (const army of w.armies) {
      if (army.general) army.general = army.general.reg.agents[0];
      for (const wing of army.wings) if (wing.commander) wing.commander = wing.commander.reg.agents[0];
    }
    w.objective.wagons = w.objective.wagons.map(a => a.reg.agents[0]);
    this.sample(w);
  }

  // Camera, picking and sound need a spatial sample, not a full scan per frame.
  sample(w) {
    this.samples.length = 0;
    for (const r of w.regs) {
      const n = Math.min(160, r.alive);
      for (let i = 0; i < n; i++) this.samples.push(r.agents[Math.floor((i + ((i * 73) % 161) / 161) * r.alive / n)]);
    }
  }

  update(w, dt) {
    if (w.phase !== 'battle' || w.ended) return;
    for (const r of w.regs) {
      if (!r.alive) continue;
      const nearest = w.nearestEnemyReg(r);
      if (!nearest) continue;
      const enemy = r.manual && r.targetReg?.alive ? r.targetReg : nearest;
      const d = Math.hypot(enemy.cx - r.cx, enemy.cz - r.cz);
      const ranged = r.shots > 0 && WEAPONS[r.T.weapon]?.ranged;
      const contact = 1 + (r.depth + enemy.depth) * 0.42;
      const reach = Math.max(contact, ranged ? ranged.range * 0.75 * w.env.vis : 0);
      let x = enemy.cx, z = enemy.cz;
      let move = d > reach;
      if (r.manual) {
        if (r.order === 'move') {
          x = r.tx; z = r.tz;
          move = Math.hypot(x - r.cx, z - r.cz) > 0.5;
          if (!move) r.order = 'hold';
        } else if (r.order !== 'charge') move = false;
      } else if (r.type === 'wagon' && w.objective.exitDef) {
        const exit = w.objective.exitDef;
        x = exit.axis === 'x' ? exit.at + 10 : r.cx;
        z = exit.axis === 'z' ? exit.at + 10 : r.cz;
        move = true;
      } else if (w.objective.point && d > reach) {
        x = w.objective.point.x; z = w.objective.point.z;
        move = Math.hypot(x - r.cx, z - r.cz) > 6;
      }
      r.engaged = d <= contact;
      r.charging = move && d < 45;
      this.march(w, r, x, z, move, dt);
      r.cooldown -= dt;
      if (r.cooldown <= 0 && d <= reach && r.type !== 'wagon') {
        this.attack(w, r, enemy, !r.engaged && ranged);
      }
    }
    w.objective.update(dt);
    for (const a of w.objective.wagons) if (a.state === S_GONE) a.reg.alive = 0;
    if (w.stepN % 15 === 0) this.sample(w);
    if (w.fx) w.fx.step(dt);
  }

  march(w, r, x, z, move, dt) {
    if (move && !w.nav.trivial) {
      r.repathT -= dt;
      if (r.repathT <= 0) {
        r.repathT = 2 + rand();
        r.route = w.nav.findPath(r.cx, r.cz, x, z, r.kind === K_INF ? 0 : 1);
      }
      const path = r.route;
      if (path?.length && Math.hypot(path[0].x - r.cx, path[0].z - r.cz) < 1) path.shift();
      if (path?.length) ({ x, z } = path[0]);
    }
    const yaw = r.manual && r.order === 'hold' ? r.tFacing : Math.atan2(x - r.cx, z - r.cz);
    r.facing += clamp(wrapAngle(yaw - r.facing), -dt, dt);
    r.cdx = Math.sin(r.facing); r.cdz = Math.cos(r.facing);
    const speed = move ? (r.T.run || 3) * w.env.speed * (r.charging ? 1 : 0.7) : 0;
    r.avx = speed * r.cdx; r.avz = speed * r.cdz;
    r.cx += r.avx * dt; r.cz += r.avz * dt;
    r.ax = r.cx; r.az = r.cz;
  }

  attack(w, r, enemy, ranged) {
    const weapon = WEAPONS[r.T.weapon];
    r.cooldown = ranged ? ranged.dur : 1;
    if (ranged) r.shots--;
    // Front ranks fight in melee. All ranks can fire. Resolve hits against
    // individual soldiers and close each gap with a survivor from the rear.
    const attackers = ranged ? r.alive : Math.min(r.alive, r.cols * 6);
    const chance = ranged ? 0.12 * w.env.acc : 0.65;
    const [lo, hi] = weapon?.dmg || [30, 60];
    for (let i = 0; i < attackers && enemy.alive; i++) {
      if (rand() > chance) continue;
      const pool = ranged ? enemy.alive : Math.min(enemy.alive, enemy.cols * 6);
      const j = Math.floor(rand() * pool);
      const victim = enemy.agents[j];
      victim.hp -= (lo + rand() * (hi - lo)) * (0.75 + r.quality * 0.5);
      if (victim.hp > 0) continue;
      victim.hp = 0; victim.state = S_DEAD;
      r.agents[i].kills++; w.kills[r.team]++;
      const last = enemy.agents[--enemy.alive];
      enemy.agents[j] = last; last.slot = j;
      enemy.agents[enemy.alive] = victim;
    }
    enemy.morale = Math.sqrt(enemy.alive / enemy.initial);
    if (!enemy.alive) enemy.order = 'dead';
  }
}
