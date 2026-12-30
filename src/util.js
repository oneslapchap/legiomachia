// Small math helpers shared by simulation, animation and rendering.

export const TAU = Math.PI * 2;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
export function approach(v, target, rate) {
  if (v === target && rate > 0 && Number.isFinite(rate)) return target;
  return v < target ? Math.min(target, v + rate) : Math.max(target, v - rate);
}
export function wrapAngle(a) {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
}

// Deterministic PRNG (mulberry32) so a battle can be replayed from a seed.
let seed = 1234567;
export function setSeed(s) { seed = s >>> 0; }
export const getSeed = () => seed;
export function rand() {
  seed = (seed + 0x6d2b79f5) | 0;
  return mulberryMix(seed);
}
// the mulberry32 output mix of a state word, in [0, 1)
export function mulberryMix(t) {
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
// Cosmetic randomness: deliberately NOT the seeded PRNG. Use this (or plain
// Math.random, its alias) only for render/audio dressing whose result can
// never feed back into simulation state — particle jitter, colour jitter,
// camera shake, noise-buffer contents. Anything that can move a body, pick a
// target or gate a simulation event must use rand() above, or a battle will
// not replay from its seed.
export const cosmeticRand = () => Math.random();

export const randRange = (a, b) => a + (b - a) * rand();
export function randNormal() {
  return (rand() + rand() + rand() - 1.5) * 1.1547;
}

// Two-bone IK. Root a, target t, bone lengths l1/l2, bend hint h.
// Writes mid joint to out[mi..] and (reach-clamped) end to out[ei..].
export function ik2(out, mi, ei, ax, ay, az, tx, ty, tz, l1, l2, hx, hy, hz) {
  let dx = tx - ax, dy = ty - ay, dz = tz - az;
  let dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (dist < 1e-5) { dx = 0; dy = -1; dz = 0; dist = 1e-5; }
  dx /= dist; dy /= dist; dz /= dist;
  const maxR = l1 + l2 - 1e-3, minR = Math.abs(l1 - l2) + 1e-3;
  if (dist > maxR) dist = maxR;
  if (dist < minR) dist = minR;
  const l1sq = l1 * l1;
  const cosA = (l1sq + dist * dist - l2 * l2) / (2 * l1 * dist);
  const along = l1 * cosA;
  const rem = l1sq - along * along;
  const h = rem > 0 ? Math.sqrt(rem) : 0;
  // bend direction: hint projected perpendicular to the limb axis
  const hd = hx * dx + hy * dy + hz * dz;
  let bx = hx - dx * hd, by = hy - dy * hd, bz = hz - dz * hd;
  let bl = Math.sqrt(bx * bx + by * by + bz * bz);
  if (bl < 1e-5) {
    bx = -dz; by = 0; bz = dx; bl = Math.sqrt(bx * bx + bz * bz) || 1;
  }
  bx /= bl; by /= bl; bz /= bl;
  out[mi] = ax + dx * along + bx * h;
  out[mi + 1] = ay + dy * along + by * h;
  out[mi + 2] = az + dz * along + bz * h;
  out[ei] = ax + dx * dist;
  out[ei + 1] = ay + dy * dist;
  out[ei + 2] = az + dz * dist;
}
// local joint coordinates (n joints) -> world space through basis B
export function toWorld(out, Lc, n, B) {
  const ox = B.ox, oy = B.oy, oz = B.oz;
  const rx = B.rx, rz = B.rz, fx = B.fx, fz = B.fz;
  const n3 = n * 3;
  if (B.uy === 1 && B.ry === 0 && B.fy === 0 && B.ux === 0 && B.uz === 0) {
    for (let i = 0; i < n3; i += 3) {
      const x = Lc[i], y = Lc[i + 1], z = Lc[i + 2];
      out[i] = ox + rx * x + fx * z;
      out[i + 1] = oy + y;
      out[i + 2] = oz + rz * x + fz * z;
    }
    return;
  }
  const ry = B.ry, ux = B.ux, uy = B.uy, uz = B.uz, fy = B.fy;
  for (let i = 0; i < n3; i += 3) {
    const x = Lc[i], y = Lc[i + 1], z = Lc[i + 2];
    out[i] = ox + rx * x + ux * y + fx * z;
    out[i + 1] = oy + ry * x + uy * y + fy * z;
    out[i + 2] = oz + rz * x + uz * y + fz * z;
  }
}
