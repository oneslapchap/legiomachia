// Turns skeleton joints into instanced segments (people, animals, vehicles, engines).
import * as THREE from 'three';
import { J, poseHuman, poseHumanFar, setBasisYaw, weaponHidden, SEAT_GROUND, SEAT_ROW, W_SWORD, W_SPEAR, W_BOW, W_AXE, W_MACE, W_PIKE, W_JAV, W_SLING, W_XBOW, W_HAMMER, W_BANNER, W_DAGGER, SH_ROUND, SH_SMALL, SH_NONE, ACT_SHOOT, ACT_WORK } from '../anim/human.js';
import { Q, E, ANIMALS } from '../anim/quadruped.js';
import { K_INF, K_CAV, K_ELE, K_CHR, K_DOG, K_ENG, TEAM_FLAG } from '../sim/defs.js';
import { S_ALIVE, S_GETUP, S_GONE } from '../sim/agent.js';
import { computeMount, computeCrew, CHARIOT_CAR_Z, CHARIOT_HORSE_Z, CHARIOT_HORSE_X } from '../sim/mounts.js';
import { col } from './segments.js';
import { headProfileFor } from './head-profiles.js';
import { clamp } from '../util.js';

const C_DARK = col(0x14100c);
const C_STRING = col(0xe8e0c8);
const C_ARROW = col(0x8a6a40);
const C_ROPE = col(0x5a4630);
const C_GOLD = col(0xe0c050);
const C_IRON = col(0x5a5a60);

let T_NOW = 0;

// flag hanging from the top of a pole, waving in the wind
function emitFlag(S, tx, ty, tz, px, py, pz, colr, size, phase) {
  // (px,py,pz) = pole direction (unit)
  let wx = 0.9, wy = 0, wz = 0.4 + 0.3 * Math.sin(T_NOW * 1.3 + phase);
  const d = wx * px + wy * py + wz * pz;
  wx -= px * d; wy -= py * d; wz -= pz * d;
  const wl = Math.hypot(wx, wy, wz) || 1; wx /= wl; wy /= wl; wz /= wl;
  const h = 0.75 * size, w = 1.1 * size;
  const ax = tx - px * h * 0.5, ay = ty - py * h * 0.5, az = tz - pz * h * 0.5;
  const wave = Math.sin(T_NOW * 4 + phase) * 0.12 * size;
  const nx = wz, nz = -wx; // normal-ish in the horizontal plane
  const mx = ax + wx * w * 0.5 + nx * wave, my = ay + wy * w * 0.5, mz = az + wz * w * 0.5 + nz * wave;
  const bx = ax + wx * w - nx * wave * 0.5, by = ay + wy * w, bz = az + wz * w - nz * wave * 0.5;
  S.box.seg(ax, ay, az, mx, my, mz, px, py, pz, h, 0.03, colr);
  S.box.seg(mx, my, mz, bx, by, bz, px, py, pz, h * 0.9, 0.03, colr);
}

// ---------------------------------------------------------------- human
const EMBLEM_HW = [0.13, 0.05, 0.26];
const EMBLEM_VT = [0.3, 0.44, 0.13];

// Ultra-far silhouette (>300 m, where a soldier is 2–6 px tall): skips skeleton
// posing and emits 3–5 yaw-aligned segments directly from (x, y, z, heading).
function emitHumanDistant(S, a, ay) {
  const L = a.look, s = a.st.scale;
  const h = a.heading;
  let fx, fz;
  if (h === a._hh) { fx = a._sh; fz = a._ch; }
  else { a._hh = h; fx = a._sh = Math.sin(h); fz = a._ch = Math.cos(h); }
  const rx = -fz, rz = fx;
  const x = a.x, z = a.z;
  const box = S.box, taper = S.taper;
  // Legs + tunic base, armored torso, helmeted/bare head.
  box.segUp(x, ay + 0.05, z, 0.85 * s, rx, rz, fx, fz, 0.34, 0.22, L.tunic);
  taper.segUp(x, ay + 0.82 * s, z, 0.62 * s, rx, rz, fx, fz, 0.44, 0.26, L.armor);
  box.segUp(x, ay + 1.44 * s, z, 0.30 * s, rx, rz, fx, fz, 0.22, 0.24, L.helm ? L.helmCol : L.skin);
  if (a.shield !== SH_NONE) {
    const sh = a.shield === SH_SMALL ? 0.56 : a.shield === SH_ROUND ? 0.78 : 0.96;
    const sw = a.shield === SH_SMALL ? 0.56 : 0.66;
    box.segUp(x - rx * 0.22 + fx * 0.24, ay + 0.68 * s, z - rz * 0.22 + fz * 0.24, sh, rx, rz, fx, fz, sw, 0.08, L.shield);
  }
  const w = a.weapon;
  if (!a.st.hideW && (w === W_PIKE || w === W_SPEAR || w === W_BANNER)) {
    const len = w === W_PIKE ? 4.4 : w === W_BANNER ? 3.4 : 2.6;
    const wx = x + rx * 0.24, wz = z + rz * 0.24;
    if (a.st.combat > 0.5 || a.st.run > 0.5) {
      box.seg(wx - fx * len * 0.25, ay + 1.0 * s, wz - fz * len * 0.25, wx + fx * len * 0.75, ay + 1.2 * s, wz + fz * len * 0.75, rx, 0, rz, 0.05, 0.05, L.wood);
    } else {
      box.segUp(wx, ay + 0.2, wz, len, rx, rz, fx, fz, 0.05, 0.05, L.wood);
    }
    if (w === W_BANNER && L.flag) emitFlag(S, wx, ay + 0.2 + len - 0.1, wz, 0, 1, 0, L.flag, 1, x);
  }
}

export function emitHuman(S, j, L, weapon, shield, hideWeapon, nocked, lod, extra, hideHead = false) {
  const box = S.box, taper = S.taper, cyl = S.cyl;
  const px = j[0], py = j[1], pz = j[2];
  const nx = j[3], ny = j[4], nz = j[5];
  const hx = j[6], hy = j[7], hz = j[8];
  const rx = j[18] - j[9], ry = j[19] - j[10], rz = j[20] - j[11];
  let ux = nx - px, uy = ny - py, uz = nz - pz;
  const invUl = 1 / (Math.sqrt(ux * ux + uy * uy + uz * uz) || 1);
  ux *= invUl; uy *= invUl; uz *= invUl;
  // body forward = up x right (right is RSHO - LSHO)
  let fx = uy * rz - uz * ry, fy = uz * rx - ux * rz, fz = ux * ry - uy * rx;
  const invFl = 1 / (Math.sqrt(fx * fx + fy * fy + fz * fz) || 1);
  fx *= invFl; fy *= invFl; fz *= invFl;

  taper.seg(px, py, pz, nx, ny, nz, rx, ry, rz, 0.42 * (L.belly || 1) * (L.armorKind >= 2 ? 1.09 : 1), 0.25 * (L.shoulder || 1), L.armor);
  if (lod === 0 && L.armorKind) {
    if (L.armorKind === 1) {
      // A leather yoke leaves the team-coloured sleeves visible.
      box.seg(nx - ux * 0.06, ny - uy * 0.06, nz - uz * 0.06,
        nx - ux * 0.18, ny - uy * 0.18, nz - uz * 0.18, rx, ry, rz, 0.46, 0.29, L.armorTrim);
    } else {
      // Mail hangs below the belt; scale has three broad overlapping rows.
      const rows = L.armorKind === 3 ? 3 : 1;
      for (let i = 0; i < rows; i++) {
        const h = L.armorKind === 3 ? 0.12 + i * 0.15 : -0.12;
        taper.seg(px + ux * h, py + uy * h, pz + uz * h,
          px + ux * (h + 0.12), py + uy * (h + 0.12), pz + uz * (h + 0.12),
          rx, ry, rz, 0.46, 0.30, L.armorTrim);
      }
    }
  }
  const detailedHead = (lod === 0 || lod === 1 && L.helm && L.bigCrest && L.crest);
  let hdx = 0, hdy = 1, hdz = 0;
  if (!hideHead) {
    hdx = hx - nx; hdy = hy - ny; hdz = hz - nz;
    const invHl = 1 / (Math.sqrt(hdx * hdx + hdy * hdy + hdz * hdz) || 1);
    hdx *= invHl; hdy *= invHl; hdz *= invHl;
    if (detailedHead) {
      S.head(headProfileFor(L), hx, hy, hz, hdx, hdy, hdz, rx, ry, rz, L);
    } else {
      box.seg(nx, ny, nz, hx, hy, hz, rx, ry, rz, 0.19, 0.22, L.skin);
      if (lod > 0 && L.helm) S.crown(L.helmProfile || 'bowl', hx, hy, hz, hdx, hdy, hdz, rx, ry, rz, L);
    }
    if (lod === 0) {
      // hair where no helm covers it, eyepatch
      if (L.helm === 0 && L.hair) {
        const nape = L.hair === 2 ? .14 : .07, crown = L.hair === 3 ? .075 : .045;
        taper.seg(hx - hdx * nape - fx * .035, hy - hdy * nape - fy * .035, hz - hdz * nape - fz * .035,
          hx + hdx * crown, hy + hdy * crown, hz + hdz * crown, rx, ry, rz, .218, .24, L.hairCol);
      }
      if (L.eyepatch) box.seg(hx - rx * 0.1 + fx * 0.1, hy - ry * 0.1 + fy * 0.1, hz - rz * 0.1 + fz * 0.1, hx + rx * 0.1 + fx * 0.1, hy + ry * 0.1 + fy * 0.1, hz + rz * 0.1 + fz * 0.1, hdx, hdy, hdz, 0.055, 0.03, C_DARK);
    }
  }
  const cSleeve = L.sleeve, cSkin = L.skin, cLegs = L.legs;
  if (lod === 2) {
    box.seg(j[9], j[10], j[11], j[15], j[16], j[17], fx, fy, fz, 0.1, 0.1, cSleeve);
    box.seg(j[18], j[19], j[20], j[24], j[25], j[26], fx, fy, fz, 0.1, 0.1, cSleeve);
    box.seg(j[27], j[28], j[29], j[33], j[34], j[35], rx, ry, rz, 0.13, 0.13, cLegs);
    box.seg(j[36], j[37], j[38], j[42], j[43], j[44], rx, ry, rz, 0.13, 0.13, cLegs);
    taper.seg(px, py + 0.06, pz, px, py - 0.3, pz, rx, ry, rz, 0.4, 0.3, L.tunic);
  } else {
    taper.seg(px + ux * 0.06, py + uy * 0.06, pz + uz * 0.06, px - ux * 0.3, py - uy * 0.3, pz - uz * 0.3, rx, ry, rz, 0.4, 0.3, L.tunic);
    // hips: block across the hip joints, belt at the waist
    {
      let hx2 = j[36] - j[27], hy2 = j[37] - j[28], hz2 = j[38] - j[29];
      const invH2 = 0.07 / (Math.sqrt(hx2 * hx2 + hy2 * hy2 + hz2 * hz2) || 1);
      hx2 *= invH2; hy2 *= invH2; hz2 *= invH2;
      box.seg(j[27] - hx2, j[28] - hy2, j[29] - hz2, j[36] + hx2, j[37] + hy2, j[38] + hz2, ux, uy, uz, 0.2, 0.23, L.hips || cLegs);
      if (lod === 0) box.seg(px - rx * 0.6, py + uy * 0.04, pz - rz * 0.6, px + rx * 0.6, py + uy * 0.04, pz + rz * 0.6, ux, uy, uz, 0.07, 0.27, L.belt || L.wood);
    }
    box.seg(j[9], j[10], j[11], j[12], j[13], j[14], fx, fy, fz, 0.1, 0.1, cSleeve);
    box.seg(j[12], j[13], j[14], j[15], j[16], j[17], fx, fy, fz, 0.08, 0.08, cSkin);
    box.seg(j[18], j[19], j[20], j[21], j[22], j[23], fx, fy, fz, 0.1, 0.1, cSleeve);
    box.seg(j[21], j[22], j[23], j[24], j[25], j[26], fx, fy, fz, 0.08, 0.08, cSkin);
    box.seg(j[27], j[28], j[29], j[30], j[31], j[32], rx, ry, rz, 0.14, 0.14, cSkin);
    box.seg(j[30], j[31], j[32], j[33], j[34], j[35], rx, ry, rz, 0.1, 0.1, cLegs);
    box.seg(j[36], j[37], j[38], j[39], j[40], j[41], rx, ry, rz, 0.14, 0.14, cSkin);
    box.seg(j[39], j[40], j[41], j[42], j[43], j[44], rx, ry, rz, 0.1, 0.1, cLegs);
  }
  if (L.cape && lod < 2) {
    const ax = nx - fx * 0.13, ay = ny - fy * 0.13, az = nz - fz * 0.13;
    const sway = extra && extra.run ? 0.35 * extra.run : 0;
    box.seg(ax, ay, az, px - fx * (0.22 + sway) - ux * 0.35, py - fy * 0.22 - uy * 0.35 + sway * 0.3, pz - fz * (0.22 + sway) - uz * 0.35, rx, ry, rz, 0.44, 0.03, L.cape);
  }
  if (lod === 0) {
    let gx = fx, gz = fz, gy = 0;
    const gl = Math.sqrt(gx * gx + gz * gz);
    if (gl > 0.3) { const invG = 1 / gl; gx *= invG; gz *= invG; } else { gx = fx; gy = fy; gz = fz; }
    const ax0 = j[33] - gx * 0.04, ay0 = j[34] - 0.05 - gy * 0.04, az0 = j[35] - gz * 0.04;
    box.seg(ax0, ay0, az0, ax0 + gx * 0.2, ay0 + gy * 0.2, az0 + gz * 0.2, rx, ry, rz, 0.09, 0.06, cLegs);
    const ax1 = j[42] - gx * 0.04, ay1 = j[43] - 0.05 - gy * 0.04, az1 = j[44] - gz * 0.04;
    box.seg(ax1, ay1, az1, ax1 + gx * 0.2, ay1 + gy * 0.2, az1 + gz * 0.2, rx, ry, rz, 0.09, 0.06, cLegs);
  }
  // A sheathed sidearm stays visible until drawn; the main missile weapon is
  // represented on the back. Both reuse existing segment pools at close LOD.
  if (lod === 0 && L.sidearmWeapon !== undefined) {
    const invRl = 1 / (Math.sqrt(rx * rx + ry * ry + rz * rz) || 1);
    if (weapon !== L.sidearmWeapon) {
      const ax = px - rx * invRl * 0.23, ay = py - ry * invRl * 0.23, az = pz - rz * invRl * 0.23;
      const len = L.sidearmWeapon === W_DAGGER ? 0.30 : 0.52;
      box.seg(ax, ay, az, ax - ux * len - fx * 0.12, ay - uy * len - fy * 0.12, az - uz * len - fz * 0.12,
        rx, ry, rz, 0.065, 0.045, L.belt);
      box.seg(ax, ay, az, ax + ux * 0.13, ay + uy * 0.13, az + uz * 0.13, rx, ry, rz, 0.035, 0.035, L.metal);
    } else if (L.primaryWeapon === W_BOW || L.primaryWeapon === W_XBOW) {
      const ax = nx - fx * 0.2, ay = ny - fy * 0.2, az = nz - fz * 0.2;
      box.seg(ax + ux * 0.22, ay + uy * 0.22, az + uz * 0.22,
        px - fx * 0.2 - ux * 0.18, py - fy * 0.2 - uy * 0.18, pz - fz * 0.2 - uz * 0.18,
        rx, ry, rz, 0.045, 0.045, L.wood);
    }
  }
  // ---- weapon
  const wb = J.WBASE * 3, wt = J.WTIP * 3;
  if (!hideWeapon) {
    const wbx = j[wb], wby = j[wb + 1], wbz = j[wb + 2];
    const wtx = j[wt], wty = j[wt + 1], wtz = j[wt + 2];
    let dx = wtx - wbx, dy = wty - wby, dz = wtz - wbz;
    const invDl = 1 / (Math.sqrt(dx * dx + dy * dy + dz * dz) || 1);
    dx *= invDl; dy *= invDl; dz *= invDl;
    switch (weapon) {
      case W_SWORD: case W_DAGGER:
        box.seg(wbx, wby, wbz, wtx, wty, wtz, rx, ry, rz, L.weaponVariant === 1 ? 0.075 : L.weaponVariant === 2 ? 0.035 : 0.05, 0.014, L.metal);
        break;
      case W_SPEAR: case W_PIKE: case W_JAV: {
        const k = weapon === W_PIKE ? 0.3 : weapon === W_JAV ? 0.18 : 0.24;
        const mx = wtx - dx * k, my = wty - dy * k, mz = wtz - dz * k;
        const sw = weapon === W_JAV ? 0.025 : 0.035;
        box.seg(wbx, wby, wbz, mx, my, mz, rx, ry, rz, sw, sw, L.wood);
        if (L.weaponVariant === 1) taper.seg(wtx, wty, wtz, mx, my, mz, rx, ry, rz, 0.085, 0.018, L.metal);
        else box.seg(mx, my, mz, wtx, wty, wtz, rx, ry, rz, L.weaponVariant === 2 ? 0.035 : 0.055, 0.016, L.metal);
        break;
      }
      case W_AXE: case W_HAMMER: case W_MACE: {
        box.seg(wbx, wby, wbz, wtx, wty, wtz, rx, ry, rz, 0.04, 0.04, L.wood);
        if (weapon === W_MACE) (L.weaponVariant === 1 ? box : L.weaponVariant === 2 ? taper : cyl).seg(wtx - dx * 0.16, wty - dy * 0.16, wtz - dz * 0.16, wtx + dx * 0.02, wty + dy * 0.02, wtz + dz * 0.02, rx, ry, rz, 0.13, 0.13, C_IRON);
        else {
          // head sticks out sideways from the haft
          let sx = ry * dz - rz * dy, sy = rz * dx - rx * dz, sz = rx * dy - ry * dx;
          const invSl = 1 / (Math.sqrt(sx * sx + sy * sy + sz * sz) || 1); sx *= invSl; sy *= invSl; sz *= invSl;
          const hx2 = wtx - dx * 0.08, hy2 = wty - dy * 0.08, hz2 = wtz - dz * 0.08;
          const len = weapon === W_AXE ? (L.weaponVariant === 1 ? 0.30 : L.weaponVariant === 2 ? 0.19 : 0.24) : 0.16;
          (weapon === W_AXE && L.weaponVariant === 2 ? taper : box).seg(hx2 - sx * 0.05, hy2 - sy * 0.05, hz2 - sz * 0.05, hx2 + sx * len, hy2 + sy * len, hz2 + sz * len, dx, dy, dz, weapon === W_AXE ? 0.17 : 0.08, 0.03, weapon === W_AXE ? L.metal : C_IRON);
        }
        break;
      }
      case W_BOW: {
        const lh = J.LHAND * 3;
        const bx = j[lh] - j[24], by = j[lh + 1] - j[25], bz = j[lh + 2] - j[26];
        const bl = Math.sqrt(bx * bx + by * by + bz * bz) || 1;
        const k = nocked ? 0.12 / bl : 0;
        const mx = j[lh] + bx * k, my = j[lh + 1] + by * k, mz = j[lh + 2] + bz * k;
        box.seg(wbx, wby, wbz, mx, my, mz, rx, ry, rz, 0.03, 0.03, L.wood);
        box.seg(mx, my, mz, wtx, wty, wtz, rx, ry, rz, 0.03, 0.03, L.wood);
        if (nocked && lod === 0) {
          box.seg(wbx, wby, wbz, j[24], j[25], j[26], rx, ry, rz, 0.01, 0.01, C_STRING);
          box.seg(j[24], j[25], j[26], wtx, wty, wtz, rx, ry, rz, 0.01, 0.01, C_STRING);
          const k2 = 0.2 / bl;
          box.seg(j[24], j[25], j[26], j[lh] + bx * k2, j[lh + 1] + by * k2, j[lh + 2] + bz * k2, rx, ry, rz, 0.02, 0.02, C_ARROW);
        }
        break;
      }
      case W_XBOW: {
        box.seg(wbx, wby, wbz, wtx, wty, wtz, rx, ry, rz, 0.06, 0.06, L.wood);
        // prod across the front
        let sx = ry * dz - rz * dy, sy = rz * dx - rx * dz, sz = rx * dy - ry * dx;
        const invSl = 1 / (Math.sqrt(sx * sx + sy * sy + sz * sz) || 1); sx *= invSl; sy *= invSl; sz *= invSl;
        const cx = wtx - dx * 0.08, cy = wty - dy * 0.08, cz = wtz - dz * 0.08;
        box.seg(cx - sx * 0.35 - dx * 0.08, cy - sy * 0.35 - dy * 0.08, cz - sz * 0.35 - dz * 0.08, cx, cy, cz, dx, dy, dz, 0.03, 0.03, L.wood);
        box.seg(cx, cy, cz, cx + sx * 0.35 - dx * 0.08, cy + sy * 0.35 - dy * 0.08, cz + sz * 0.35 - dz * 0.08, dx, dy, dz, 0.03, 0.03, L.wood);
        break;
      }
      case W_SLING: {
        box.seg(wbx, wby, wbz, wtx, wty, wtz, rx, ry, rz, 0.012, 0.012, C_ROPE);
        cyl.seg(wtx, wty - 0.03, wtz, wtx, wty + 0.03, wtz, rx, ry, rz, 0.07, 0.07, C_ROPE);
        break;
      }
      case W_BANNER: {
        box.seg(wbx, wby, wbz, wtx, wty, wtz, rx, ry, rz, 0.04, 0.04, L.wood);
        cyl.seg(wtx, wty, wtz, wtx + dx * 0.15, wty + dy * 0.15, wtz + dz * 0.15, rx, ry, rz, 0.12, 0.12, C_GOLD);
        if (L.flag) emitFlag(S, wtx - dx * 0.1, wty - dy * 0.1, wtz - dz * 0.1, dx, dy, dz, L.flag, 1, j[0]);
        break;
      }
    }
  }
  // ---- shield
  if (shield !== SH_NONE) {
    const lh = J.LHAND * 3, sn = J.SHN * 3;
    let sx = j[sn] - j[lh], sy = j[sn + 1] - j[lh + 1], sz = j[sn + 2] - j[lh + 2];
    const invSl = 1 / (Math.sqrt(sx * sx + sy * sy + sz * sz) || 1);
    sx *= invSl; sy *= invSl; sz *= invSl;
    const ax = j[lh] + sx * 0.03, ay = j[lh + 1] + sy * 0.03, az = j[lh + 2] + sz * 0.03;
    if (shield === SH_ROUND || shield === SH_SMALL) {
      const dmt = shield === SH_SMALL ? 0.56 : 0.86;
      if (lod === 0 && L.shieldWear !== undefined) {
        const rim = 0.035 + (1 - L.shieldWear) * 0.015;
        cyl.seg(ax, ay, az, ax + sx * 0.05, ay + sy * 0.05, az + sz * 0.05, ux, uy, uz, dmt, dmt, L.shieldRim);
        cyl.seg(ax + sx * 0.05, ay + sy * 0.05, az + sz * 0.05, ax + sx * 0.06, ay + sy * 0.06, az + sz * 0.06, ux, uy, uz, dmt - rim, dmt - rim, L.shield);
      } else cyl.seg(ax, ay, az, ax + sx * 0.06, ay + sy * 0.06, az + sz * 0.06, ux, uy, uz, dmt, dmt, L.shield);
      if (lod === 0) cyl.seg(ax + sx * 0.06, ay + sy * 0.06, az + sz * 0.06, ax + sx * 0.1, ay + sy * 0.1, az + sz * 0.1, ux, uy, uz, 0.18, 0.18, L.shieldBoss || L.shieldRim);
      // regiment emblem: a painted disc on the boss
      if (lod === 0 && L.emblemCol) cyl.seg(ax + sx * 0.1, ay + sy * 0.1, az + sz * 0.1, ax + sx * 0.13, ay + sy * 0.13, az + sz * 0.13, ux, uy, uz, L.emblemShape === 1 ? 0.3 : 0.2, L.emblemShape === 1 ? 0.3 : 0.2, L.emblemCol);
    } else {
      if (lod === 0 && L.shieldWear !== undefined) {
        const rim = 0.035 + (1 - L.shieldWear) * 0.015;
        box.seg(ax, ay, az, ax + sx * 0.06, ay + sy * 0.06, az + sz * 0.06, rx, ry, rz, 0.64, 1.05, L.shieldRim);
        box.seg(ax + sx * 0.06, ay + sy * 0.06, az + sz * 0.06, ax + sx * 0.07, ay + sy * 0.07, az + sz * 0.07, rx, ry, rz, 0.64 - rim, 1.05 - rim, L.shield);
      } else box.seg(ax, ay, az, ax + sx * 0.07, ay + sy * 0.07, az + sz * 0.07, rx, ry, rz, 0.64, 1.05, L.shield);
      // regiment emblem plate: square / vertical bar / horizontal band
      if (lod === 0 && L.emblemCol) {
        const hw = EMBLEM_HW[L.emblemShape] || 0.13, vt = EMBLEM_VT[L.emblemShape] || 0.3;
        const cxp = ax + sx * 0.085, cyp = ay + sy * 0.085, czp = az + sz * 0.085;
        box.seg(cxp - rx * hw, cyp - ry * hw, czp - rz * hw, cxp + rx * hw, cyp + ry * hw, czp + rz * hw, ux, uy, uz, vt, 0.03, L.emblemCol);
      }
      if (lod === 0) cyl.seg(ax + sx * 0.07, ay + sy * 0.07, az + sz * 0.07, ax + sx * 0.11, ay + sy * 0.11, az + sz * 0.11, ux, uy, uz, 0.16, 0.16, L.shieldBoss || L.shieldRim);
    }
  }
}

// ---------------------------------------------------------------- quadrupeds
function jseg(pool, j, a, b, sx, sy, sz, w, d, c) {
  pool.seg(j[a * 3], j[a * 3 + 1], j[a * 3 + 2], j[b * 3], j[b * 3 + 1], j[b * 3 + 2], sx, sy, sz, w, d, c);
}

export function emitQuad(S, j, L, B, P, cloth, lod) {
  const box = S.box, taper = S.taper;
  const rx = B.rx, ry = B.ry, rz = B.rz;
  const W = P.w;
  const coat = L.barding || L.coat;
  jseg(box, j, Q.RUMP, Q.CHEST, rx, ry, rz, W.body[0], W.body[1], coat);
  jseg(taper, j, Q.MUZZLE, Q.POLL, rx, ry, rz, W.head[0], W.head[1], L.coat);
  if (P.neckBend) {
    jseg(box, j, Q.NECK, Q.NECKMID, rx, ry, rz, W.neck[0], W.neck[1], L.coat);
    jseg(box, j, Q.NECKMID, Q.POLL, rx, ry, rz, W.neck[0] * 0.9, W.neck[1] * 0.8, L.coat);
  } else jseg(taper, j, Q.POLL, Q.NECK, rx, ry, rz, W.neck[0], W.neck[1], L.barding || L.coat);
  if (lod === 0 && L.blaze) {
    // face blaze: a pale stripe down the front of the head
    const m = Q.MUZZLE * 3;
    box.seg(j[m] - B.fx * 0.04, j[m + 1] - B.fy * 0.04, j[m + 2] - B.fz * 0.04, j[m] + B.fx * 0.1 + B.ux * 0.12, j[m + 1] + B.fy * 0.1 + B.uy * 0.12, j[m + 2] + B.fz * 0.1 + B.uz * 0.12, rx, ry, rz, 0.07, 0.05, L.blaze);
  }
  if (lod === 0 && L.spots) {
    // spotted flank patch
    const c = Q.CENTER * 3;
    box.seg(j[c] + rx * W.body[1] * 0.4 - B.fx * 0.22, j[c + 1] + 0.05, j[c + 2] + rz * W.body[1] * 0.4 - B.fz * 0.22,
      j[c] + rx * W.body[1] * 0.4 + B.fx * 0.22, j[c + 1] + 0.05, j[c + 2] + rz * W.body[1] * 0.4 + B.fz * 0.22, B.ux, B.uy, B.uz, 0.34, 0.05, L.spots);
  }
  if (P.hump) {
    const c = Q.CENTER * 3;
    box.seg(j[c] + B.ux * 0.2 - B.fx * 0.45, j[c + 1] + B.uy * 0.2 - B.fy * 0.45, j[c + 2] + B.uz * 0.2 - B.fz * 0.45,
      j[c] + B.ux * 0.55 + B.fx * 0.2, j[c + 1] + B.uy * 0.55 + B.fy * 0.2, j[c + 2] + B.uz * 0.55 + B.fz * 0.2, rx, ry, rz, 0.45, 0.5, L.coat);
  }
  if (P.ears && lod === 0) {
    const p = Q.POLL * 3;
    for (const s of [-1, 1]) box.seg(j[p] + rx * s * 0.05, j[p + 1], j[p + 2] + rz * s * 0.05, j[p] + rx * s * 0.07 + B.ux * 0.09, j[p + 1] + B.uy * 0.09, j[p + 2] + rz * s * 0.07 + B.uz * 0.09, B.fx, B.fy, B.fz, 0.05, 0.02, L.mane);
  }
  if (lod === 0 && !P.ears && !P.hump) {
    const ux = B.ux, uy = B.uy, uz = B.uz;
    const n = Q.NECK * 3, p = Q.POLL * 3;
    box.seg(j[n] + ux * 0.2, j[n + 1] + uy * 0.2, j[n + 2] + uz * 0.2, j[p] + ux * 0.08, j[p + 1] + uy * 0.08, j[p + 2] + uz * 0.08, rx, ry, rz, 0.07, 0.18, L.mane);
  }
  jseg(box, j, Q.TAIL0, Q.TAIL1, rx, ry, rz, W.tail[0], W.tail[1], L.mane);
  for (let k = 0; k < 4; k++) {
    const i0 = Q.FL0 + k * 3;
    jseg(box, j, i0, i0 + 1, rx, ry, rz, W.leg1[0], W.leg1[1], L.barding && k < 2 ? L.barding : L.coat);
    jseg(box, j, i0 + 1, i0 + 2, rx, ry, rz, W.leg2[0], W.leg2[1], L.socks || L.coat);
    if (lod === 0) {
      const h = (i0 + 2) * 3;
      box.seg(j[h], j[h + 1] - P.hoofY, j[h + 2], j[h], j[h + 1] + P.hoofY * 0.8, j[h + 2], rx, ry, rz, W.hoof, W.hoof * 1.1, L.hoof);
    }
  }
  if (cloth && !P.ears) {
    const r = Q.RUMP * 3, c = Q.CHEST * 3;
    const lift = P.hump ? 0.3 : 0.08;
    const ax = j[r] + (j[c] - j[r]) * 0.3, ay = j[r + 1] + (j[c + 1] - j[r + 1]) * 0.3, az = j[r + 2] + (j[c + 2] - j[r + 2]) * 0.3;
    const bx = j[r] + (j[c] - j[r]) * 0.72, by = j[r + 1] + (j[c + 1] - j[r + 1]) * 0.72, bz = j[r + 2] + (j[c + 2] - j[r + 2]) * 0.72;
    box.seg(ax + B.ux * lift, ay + B.uy * lift, az + B.uz * lift, bx + B.ux * lift, by + B.uy * lift, bz + B.uz * lift, rx, ry, rz, W.body[0] + 0.06, W.body[1] * 0.9, L.cloth);
  }
}

// ---------------------------------------------------------------- elephant
// fixed parts [from joint, to joint, width, depth, look colour]
const ELE_PARTS = [['RUMP', 'CHEST', 1.9, 2.1, 'skin'], ['HEADTOP', 'HEADLOW', 1.1, 1.0, 'skin'],
  ['HEADLOW', 'T1', 0.42, 0.42, 'skin'], ['T1', 'T2', 0.34, 0.34, 'skin'], ['T2', 'T3', 0.27, 0.27, 'skin'], ['T3', 'T4', 0.21, 0.21, 'skin'],
  ['TUSKLR', 'TUSKL', 0.1, 0.1, 'tusk'], ['TUSKRR', 'TUSKR', 0.1, 0.1, 'tusk'],
  ['EARLR', 'EARL', 0.95, 0.08, 'ear'], ['EARRR', 'EARR', 0.95, 0.08, 'ear'], ['TAIL0', 'TAIL1', 0.1, 0.1, 'dark']];
export function emitElephant(S, j, L, B, lod) {
  const box = S.box, cyl = S.cyl;
  const rx = B.rx, ry = B.ry, rz = B.rz, fx = B.fx, fy = B.fy, fz = B.fz, ux = B.ux, uy = B.uy, uz = B.uz;
  // the ears hang flat, squared to the forward axis
  for (const [a, b, w, d, c] of ELE_PARTS) if (c === 'ear') jseg(box, j, E[a], E[b], fx, fy, fz, w, d, L.dark); else jseg(box, j, E[a], E[b], rx, ry, rz, w, d, L[c]);
  for (let k = 0; k < 4; k++) {
    const i0 = E.FL0 + k * 3;
    jseg(box, j, i0, i0 + 1, rx, ry, rz, 0.55, 0.6, L.skin);
    jseg(box, j, i0 + 1, i0 + 2, rx, ry, rz, 0.46, 0.5, L.skin);
    const h = (i0 + 2) * 3;
    cyl.seg(j[h] - ux * 0.12, j[h + 1] - uy * 0.12, j[h + 2] - uz * 0.12, j[h] + ux * 0.1, j[h + 1] + uy * 0.1, j[h + 2] + uz * 0.1, rx, ry, rz, 0.56, 0.56, L.dark);
  }
  const r = E.RUMP * 3, c = E.CHEST * 3;
  const ax = j[r] + (j[c] - j[r]) * 0.15, ay = j[r + 1] + (j[c + 1] - j[r + 1]) * 0.15, az = j[r + 2] + (j[c + 2] - j[r + 2]) * 0.15;
  const bx = j[r] + (j[c] - j[r]) * 0.8, by = j[r + 1] + (j[c + 1] - j[r + 1]) * 0.8, bz = j[r + 2] + (j[c + 2] - j[r + 2]) * 0.8;
  box.seg(ax + ux * 0.25, ay + uy * 0.25, az + uz * 0.25, bx + ux * 0.25, by + uy * 0.25, bz + uz * 0.25, rx, ry, rz, 1.98, 1.7, L.cloth);
  const hw = E.HOWDAH * 3;
  box.seg(j[hw], j[hw + 1] - 0.1, j[hw + 2], j[hw] + ux * 0.62, j[hw + 1] + uy * 0.62, j[hw + 2] + uz * 0.62, rx, ry, rz, 1.45, 1.6, L.howdah);
  if (lod === 0) {
    box.seg(j[hw] + ux * 0.62, j[hw + 1] + uy * 0.62, j[hw + 2] + uz * 0.62, j[hw] + ux * 0.7, j[hw + 1] + uy * 0.7, j[hw + 2] + uz * 0.7, rx, ry, rz, 1.55, 1.7, L.trim);
  }
}

// ---------------------------------------------------------------- vehicles
let wx = 0, wy = 0, wz = 0;
function lw(B, x, y, z) {
  wx = B.ox + B.rx * x + B.ux * y + B.fx * z;
  wy = B.oy + B.ry * x + B.uy * y + B.fy * z;
  wz = B.oz + B.rz * x + B.uz * y + B.fz * z;
}
function lseg(pool, B, ax, ay, az, bx, by, bz, sx, sy, sz, w, d, c) {
  lw(B, ax, ay, az); const x0 = wx, y0 = wy, z0 = wz;
  lw(B, bx, by, bz);
  const s0 = B.rx * sx + B.ux * sy + B.fx * sz, s1 = B.ry * sx + B.uy * sy + B.fy * sz, s2 = B.rz * sx + B.uz * sy + B.fz * sz;
  pool.seg(x0, y0, z0, wx, wy, wz, s0, s1, s2, w, d, c);
}

export function emitChariot(S, a, lod) {
  const B = a.basis, L = a.look, box = S.box, cyl = S.cyl;
  const cz = CHARIOT_CAR_Z;
  emitQuad(S, a.mj, a.horseLooks[0], B, ANIMALS.horse, true, lod);
  emitQuad(S, a.mj2, a.horseLooks[1], B, ANIMALS.horse, true, lod);
  lseg(box, B, 0, 0.66, cz, 0, 0.76, cz, 1, 0, 0, 1.25, 0.95, L.wood);
  lseg(box, B, 0, 0.76, cz + 0.45, 0, 1.3, cz + 0.45, 1, 0, 0, 1.25, 0.08, L.trim);
  lseg(box, B, -0.62, 0.76, cz, -0.62, 1.1, cz, 1, 0, 0, 0.06, 0.9, L.trim);
  lseg(box, B, 0.62, 0.76, cz, 0.62, 1.1, cz, 1, 0, 0, 0.06, 0.9, L.trim);
  lseg(box, B, -0.85, 0.55, cz, 0.85, 0.55, cz, 0, 1, 0, 0.07, 0.07, L.wood);
  lseg(box, B, 0, 0.7, cz + 0.45, 0, 1.25, CHARIOT_HORSE_Z + 0.75, 1, 0, 0, 0.07, 0.07, L.wood);
  lseg(box, B, -CHARIOT_HORSE_X - 0.1, 1.42, CHARIOT_HORSE_Z + 0.75, CHARIOT_HORSE_X + 0.1, 1.42, CHARIOT_HORSE_Z + 0.75, 0, 1, 0, 0.07, 0.07, L.wood);
  const w = a.q.wheel, cw = Math.cos(w), sw = Math.sin(w);
  for (const s of [-1, 1]) {
    lseg(cyl, B, s * 0.72, 0.55, cz, s * 0.8, 0.55, cz, 0, cw, sw, 1.1, 1.1, L.wheel);
    if (lod === 0) {
      lseg(box, B, s * 0.82, 0.55 - cw * 0.5, cz - sw * 0.5, s * 0.82, 0.55 + cw * 0.5, cz + sw * 0.5, 1, 0, 0, 0.05, 0.05, L.metal);
      lseg(box, B, s * 0.82, 0.55 + sw * 0.5, cz - cw * 0.5, s * 0.82, 0.55 - sw * 0.5, cz + cw * 0.5, 1, 0, 0, 0.05, 0.05, L.metal);
      lseg(box, B, s * 0.85, 0.55, cz, s * 1.5, 0.45, cz - 0.1, 0, 1, 0, 0.05, 0.12, L.metal);
    }
  }
  if (lod === 0 && a.crew[0].alive) {
    const hj = a.mj, p = Q.POLL * 3, c = a.crew[0].joints;
    box.seg(c[15], c[16], c[17], hj[p], hj[p + 1], hj[p + 2], B.rx, B.ry, B.rz, 0.015, 0.015, C_ROPE);
    box.seg(c[24], c[25], c[26], a.mj2[p], a.mj2[p + 1], a.mj2[p + 2], B.rx, B.ry, B.rz, 0.015, 0.015, C_ROPE);
  }
}

export function emitRam(S, a, lod) {
  const B = a.basis, L = a.look, box = S.box, cyl = S.cyl;
  const w = a.q.wheel, cw = Math.cos(w), sw = Math.sin(w);
  for (const sx of [-1.15, 1.15]) for (const sz of [-1.8, 1.8]) {
    lseg(cyl, B, sx - 0.08, 0.5, sz, sx + 0.08, 0.5, sz, 0, cw, sw, 1.0, 1.0, L.dark);
  }
  for (const x of [-1.0, 1.0]) lseg(box, B, x, 0.7, -2.8, x, 0.7, 2.8, 1, 0, 0, 0.25, 0.25, L.wood);
  for (const z of [-2.6, 0, 2.6]) for (const x of [-1.0, 1.0]) lseg(box, B, x, 0.7, z, x, 2.1, z, 1, 0, 0, 0.2, 0.2, L.wood);
  // hide-covered roof
  for (const s of [-1, 1]) {
    const len = Math.hypot(1.35, 0.9);
    const sx = s * 1.35 / len, sy = -0.9 / len;
    lseg(box, B, s * 0.68, 2.55, -3.0, s * 0.68, 2.55, 3.0, sx, sy, 0, len + 0.1, 0.1, L.hide);
  }
  // swinging beam
  const sgw = a.q.swing * 0.9;
  lseg(cyl, B, 0, 1.45, -2.4 + sgw, 0, 1.45, 3.2 + sgw, 1, 0, 0, 0.42, 0.42, L.wood);
  lseg(box, B, 0, 1.45, 3.2 + sgw, 0, 1.45, 3.6 + sgw, 1, 0, 0, 0.5, 0.5, L.metal);
  if (lod === 0) {
    lseg(box, B, 0, 1.6, -1.2 + sgw, 0, 2.9, -1.2, 1, 0, 0, 0.03, 0.03, L.rope);
    lseg(box, B, 0, 1.6, 1.8 + sgw, 0, 2.9, 1.8, 1, 0, 0, 0.03, 0.03, L.rope);
  }
}

export function emitOnager(S, a, lod) {
  const B = a.basis, L = a.look, box = S.box, cyl = S.cyl;
  lseg(box, B, -0.75, 0.35, -1.8, -0.75, 0.35, 1.6, 1, 0, 0, 0.3, 0.3, L.wood);
  lseg(box, B, 0.75, 0.35, -1.8, 0.75, 0.35, 1.6, 1, 0, 0, 0.3, 0.3, L.wood);
  lseg(box, B, -0.9, 0.35, -1.4, 0.9, 0.35, -1.4, 0, 1, 0, 0.25, 0.25, L.wood);
  lseg(box, B, -0.9, 0.35, 1.2, 0.9, 0.35, 1.2, 0, 1, 0, 0.25, 0.25, L.wood);
  // stop frame
  lseg(box, B, -0.7, 0.4, 0.6, -0.55, 2.1, 0.2, 1, 0, 0, 0.18, 0.18, L.wood);
  lseg(box, B, 0.7, 0.4, 0.6, 0.55, 2.1, 0.2, 1, 0, 0, 0.18, 0.18, L.wood);
  lseg(box, B, -0.65, 2.1, 0.2, 0.65, 2.1, 0.2, 0, 1, 0, 0.22, 0.22, L.hide);
  // throwing arm: cocked (0) lies back, fired (1) up against the stop
  const th = 2.85 - 1.55 * a.q.swing;
  const ax = 0, ay = 0.7, az = -0.9;
  const ex = ay + Math.sin(th) * 2.9, ez = az + Math.cos(th) * 2.9;
  lseg(box, B, ax, ay, az, 0, ex, ez, 1, 0, 0, 0.18, 0.18, L.wood);
  lseg(cyl, B, 0, ex, ez, 0, ex + 0.2, ez, 1, 0, 0, 0.45, 0.45, L.rope);
  lseg(cyl, B, -0.8, ay, az, 0.8, ay, az, 0, 1, 0, 0.35, 0.35, L.rope); // torsion skein
  for (const s of [-1, 1]) for (const z of [-1.5, 1.3]) lseg(cyl, B, s * 0.95 - 0.06, 0.3, z, s * 0.95 + 0.06, 0.3, z, 0, 1, 0, 0.55, 0.55, L.dark);
}

// Building material on a man's right shoulder, or laid down beside him while he works.
const C_POLE = col(0x8a6a40), C_PLANK = col(0x7a5c38);
function emitLoad(S, a, j, down) {
  const B = a.basis, planks = a.load.kind === 'planks', n = planks ? 2 : Math.max(1, Math.round(a.load.left));
  const w = planks ? 0.3 : 0.08, h = planks ? 0.06 : 0.08, half = planks ? 1.3 : 0.95, c = planks ? C_PLANK : C_POLE;
  const sx = down ? B.ox + B.rx * 0.8 : j[18], sy = down ? a.y + a.yOff + 0.06 : j[19] + 0.12, sz = down ? B.oz + B.rz * 0.8 : j[20];
  for (let k = 0; k < n; k++) {
    const side = planks ? 0 : (k % 2 - 0.5) * 0.1, y = sy + (planks ? k : k >> 1) * (h + 0.02), tilt = down ? 0 : 0.12;
    const x = sx + B.rx * side, z = sz + B.rz * side;
    S.box.seg(x - B.fx * half, y - tilt, z - B.fz * half, x + B.fx * half, y + tilt, z + B.fz * half, B.rx, 0, B.rz, w, h, c);
  }
}

// Siege tower: a storeyed timber tower hung with raw hides on four wheels, a ram slung
// in its lowest floor (it works the gate) and a drawbridge at the top.
export function emitSiegeTower(S, a, lod) {
  const B = a.basis, L = a.look, box = S.box, cyl = S.cyl, w = a.q.wheel, cw = Math.cos(w), sw = Math.sin(w);
  for (const sx of [-1.35, 1.35]) for (const sz of [-1.7, 1.7]) lseg(cyl, B, sx - 0.12, 0.55, sz, sx + 0.12, 0.55, sz, 0, cw, sw, 1.1, 1.1, L.dark);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) lseg(box, B, sx * 1.25, 0.6, sz * 1.9, sx * 0.95, 9.2, sz * 1.35, 1, 0, 0, 0.24, 0.24, L.wood);
  for (const [y, hx, hz] of [[0.75, 1.3, 1.95], [2.9, 1.2, 1.8], [5.1, 1.1, 1.65], [7.3, 1.05, 1.5]]) lseg(box, B, 0, y, -hz, 0, y, hz, 1, 0, 0, hx * 2, 0.14, L.wood);
  // hides on the front and flanks, open at the ram's floor and at the back
  lseg(box, B, 0, 3.0, 1.88, 0, 7.2, 1.58, 1, 0, 0, 2.3, 0.1, L.hide);
  for (const s of [-1, 1]) lseg(box, B, s * 1.27, 2.9, 0, s * 1.08, 7.3, 0, 0, 0, 1, 3.3, 0.1, L.hide);
  for (const s of [-1, 1]) lseg(box, B, s * 1.0, 7.8, -1.4, s * 1.0, 7.8, 1.4, 0, 1, 0, 0.9, 0.1, L.wood);
  lseg(box, B, 0, 7.4, 1.5, 0, 9.4, 1.95, 1, 0, 0, 2.0, 0.12, L.wood); // drawbridge, still up
  const g = a.q.swing * 0.9;
  lseg(cyl, B, 0, 1.5, -1.6 + g, 0, 1.5, 3.2 + g, 1, 0, 0, 0.42, 0.42, L.wood);
  lseg(box, B, 0, 1.5, 3.2 + g, 0, 1.5, 3.6 + g, 1, 0, 0, 0.5, 0.5, L.metal);
  if (lod === 0) for (let k = 0; k < 9; k++) lseg(box, B, -0.4, 1 + k * 0.75, -1.85 + k * 0.05, 0.4, 1 + k * 0.75, -1.85 + k * 0.05, 0, 1, 0, 0.06, 0.06, L.wood);
}

// Counterweight trebuchet: a long beam on a tall trestle; the box of stones drops as it throws.
export function emitTrebuchet(S, a, lod) {
  const B = a.basis, L = a.look, box = S.box, cyl = S.cyl, H = 5;
  for (const s of [-1, 1]) {
    lseg(box, B, s * 1.1, 0.2, -3.4, s * 1.1, 0.2, 2.6, 1, 0, 0, 0.3, 0.3, L.wood);
    lseg(box, B, s * 1.1, 0.2, -1.9, s * 0.7, H + 0.2, 0, 1, 0, 0, 0.26, 0.26, L.wood); lseg(box, B, s * 1.1, 0.2, 1.9, s * 0.7, H + 0.2, 0, 1, 0, 0, 0.26, 0.26, L.wood);
    if (lod === 0) lseg(box, B, s * 1.7, 0.2, 0, s * 0.8, 3.4, 0, 0, 0, 1, 0.2, 0.2, L.wood);
  }
  for (const z of [-3.2, -1.7, 1.7, 2.5]) lseg(box, B, -1.2, 0.2, z, 1.2, 0.2, z, 0, 1, 0, 0.24, 0.24, L.wood);
  lseg(cyl, B, -0.85, H, 0, 0.85, H, 0, 0, 1, 0, 0.32, 0.32, L.metal);
  // beam: cocked it lies back and down, thrown it stands up and forward
  const t = Math.min(1, a.q.swing), th = 3.83 - 1.95 * t, cy = Math.sin(th), cz = Math.cos(th), long = 5.8, sh = 1.7;
  const ty = H + cy * long, tz = cz * long, by = H - cy * sh, bz = -cz * sh;
  lseg(box, B, 0, by, bz, 0, ty, tz, 1, 0, 0, 0.26, 0.26, L.wood);
  lseg(box, B, 0, by - 0.2, bz, 0, by - 2.0, bz, 1, 0, 0, 1.15, 1.1, L.dark); // counterweight box
  if (t < 0.2) lseg(box, B, 0, ty, tz, 0, 0.45, -1.6, 1, 0, 0, 0.05, 0.05, L.rope); else lseg(box, B, 0, ty, tz, 0, ty + 1.2, tz + 1.9, 1, 0, 0, 0.05, 0.05, L.rope);
}

// Great bombard: a hooped bronze barrel bedded on timbers behind a mantlet of earth baskets.
export function emitBombard(S, a, lod) {
  const B = a.basis, L = a.look, box = S.box, cyl = S.cyl, back = -0.7 * Math.max(0, a.q.swing); // recoil
  for (const z of [-2.2, -0.8, 0.8, 2]) lseg(box, B, -1.1, 0.25, z, 1.1, 0.25, z, 0, 1, 0, 0.4, 0.4, L.wood);
  for (const s of [-1, 1]) lseg(box, B, s * 0.7, 0.62, -2.5, s * 0.7, 0.7, 2.2, 1, 0, 0, 0.3, 0.4, L.wood);
  lseg(cyl, B, 0, 1.05, -2.5 + back, 0, 1.1, -0.9 + back, 1, 0, 0, 0.85, 0.85, L.metal); // powder chamber
  lseg(cyl, B, 0, 1.12, -0.9 + back, 0, 1.32, 2.7 + back, 1, 0, 0, 1.25, 1.25, L.metal);
  for (const z of [-0.8, 0.3, 1.4, 2.6]) lseg(cyl, B, 0, 1.13 + z * 0.055, z - 0.09 + back, 0, 1.14 + z * 0.055, z + 0.09 + back, 1, 0, 0, 1.42, 1.42, L.dark);
  lseg(cyl, B, 0, 1.32, 2.7 + back, 0, 1.325, 2.74 + back, 1, 0, 0, 0.95, 0.95, C_BORE);
  for (const s of [-1, 1]) for (const x of [1.7, 2.7]) lseg(cyl, B, s * x, 0, 2.0, s * x, 1.5, 2.0, 1, 0, 0, 0.95, 0.95, L.rope);
  if (lod === 0) for (const [x, z] of [[-2, -1.4], [-2.6, -1.2], [-2.3, -2]]) lseg(cyl, B, x, 0, z, x, 0.6, z, 1, 0, 0, 0.7, 0.7, C_SHOT);
}

// Hwacha: a two-wheeled cart, its box of tubes tilted at the sky.
export function emitHwacha(S, a, lod) {
  const B = a.basis, L = a.look, box = S.box, cyl = S.cyl, w = a.q.wheel, cw = Math.cos(w), sw = Math.sin(w);
  for (const s of [-1, 1]) { lseg(cyl, B, s * 0.95, 0.6, 0, s * 1.05, 0.6, 0, 0, cw, sw, 1.2, 1.2, L.dark); lseg(box, B, s * 0.6, 0.65, 0.7, s * 0.45, 0.35, -2.2, 1, 0, 0, 0.12, 0.12, L.wood); }
  lseg(box, B, -0.9, 0.62, 0, 0.9, 0.62, 0, 0, 1, 0, 0.14, 0.14, L.wood); lseg(box, B, 0, 0.8, -0.8, 0, 0.8, 0.8, 1, 0, 0, 1.3, 0.12, L.wood);
  lseg(box, B, 0, 1.15, -0.55, 0, 1.95, 0.65, 1, 0, 0, 1.35, 0.8, L.wood);
  // the tube mouths; loaded arrows show until the volley goes
  for (let i = 0; i < (lod === 0 ? 7 : 4); i++) for (let j = 0; j < 3; j++) {
    const x = (i / (lod === 0 ? 6 : 3) - 0.5) * 1.1, y = 1.72 + j * 0.2, z = 0.82 - j * 0.13;
    lseg(cyl, B, x, y, z, x, y + 0.03, z + 0.05, 1, 0, 0, 0.12, 0.12, C_BORE);
    if (a.q.swing < 0.05) lseg(box, B, x, y, z, x, y + 0.16, z + 0.24, 1, 0, 0, 0.04, 0.04, L.rope);
  }
}
const C_BORE = col(0x14110e), C_SHOT = col(0x9a948a);
const ENGINE_MODELS = { tower: emitSiegeTower, trebuchet: emitTrebuchet, bombard: emitBombard, hwacha: emitHwacha };

// ---------------------------------------------------------------- world
const tmpJ = new Float32Array(18 * 3);
const SHADOW = [0, 0, 0];
const SEL = [0.1, 1.0, 0.25];
const SEL_ENEMY = [1.0, 0.25, 0.1];

export class BodyRenderer {
  constructor(dynSet, staticSet, shadows) {
    this.S = dynSet; this.static = staticSet; this.shadows = shadows;
    this.frustum = new THREE.Frustum();
    this.m = new THREE.Matrix4();
    this.planes = new Float64Array(24);
    this.visibleCount = 0;
    this.frame = 0;
    this._vtest = (x, y, z, r) => this.visible(x, y, z, r);
  }
  visible(x, y, z, r) {
    const p = this.planes, nr = -r;
    return p[0] * x + p[1] * y + p[2] * z + p[3] >= nr
      && p[4] * x + p[5] * y + p[6] * z + p[7] >= nr
      && p[8] * x + p[9] * y + p[10] * z + p[11] >= nr
      && p[12] * x + p[13] * y + p[14] * z + p[15] >= nr
      && p[16] * x + p[17] * y + p[18] * z + p[19] >= nr
      && p[20] * x + p[21] * y + p[22] * z + p[23] >= nr;
  }
  emit(world, camera, selection, stageR, povAgent = null) {
    T_NOW = world.time;
    this.frame++;
    this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.m);
    const fp = this.frustum.planes, pl = this.planes;
    for (let i = 0; i < 6; i++) {
      const q = fp[i], o = i << 2;
      pl[o] = q.normal.x; pl[o + 1] = q.normal.y; pl[o + 2] = q.normal.z; pl[o + 3] = q.constant;
    }
    const p0x = pl[0], p0y = pl[1], p0z = pl[2], p0c = pl[3];
    const p1x = pl[4], p1y = pl[5], p1z = pl[6], p1c = pl[7];
    const p2x = pl[8], p2y = pl[9], p2z = pl[10], p2c = pl[11];
    const p3x = pl[12], p3y = pl[13], p3z = pl[14], p3c = pl[15];
    const p4x = pl[16], p4y = pl[17], p4z = pl[18], p4c = pl[19];
    const p5x = pl[20], p5y = pl[21], p5z = pl[22], p5c = pl[23];
    const S = this.S, sh = this.shadows;
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    S.reset(); sh.reset();

    const st = this.static;
    const fq = world.freezeQueue;
    if (fq.length) {
      for (let i = 0; i < fq.length; i++) {
        const a = fq[i];
        if (st.box.n > st.box.cap - 60 || st.taper.n > st.taper.cap - 10 || st.cyl.n > st.cyl.cap - 10) break;
        if (a.kind === K_INF) {
          if (!a.rag) continue;
          emitHuman(st, a.rag.x, a.look, a.weapon, a.shield, false, false, 1, null);
          a.frozen = true; a.rag = null;
        } else {
          computeMount(a);
          this.emitMountBody(st, a, 1);
          a.frozen = true;
        }
      }
      fq.length = 0;
      st.flush();
    }

    let vis = 0;
    const frame = this.frame, poseSkip = this.poseSkip || 1;
    const hasSel = !!(selection && selection.size);
    const lists = world.landing ? [world.agents, world.landing.passengers()] : [world.agents];
    for (let li = 0; li < lists.length; li++) {
      const A = lists[li];
      for (let i = 0, len = A.length; i < len; i++) {
        const a = A[i];
        if (a.state === S_GONE || a.frozen) continue;
        let x = a.x, z = a.z, y = a.y;
        if (a.rag) { x = a.rag.x[0]; y = a.rag.x[1] - 0.9; z = a.rag.x[2]; }
        const dx = x - cx, dy = y - cy, dz = z - cz;
        const dist2 = dx * dx + dy * dy + dz * dz;
        if (dist2 > 902500) continue; // 950^2
        const big = a.kind !== K_INF && a.kind !== K_DOG;
        const sy = y + (big ? 2 : 1), nr = big ? -5 : -1.4;
        if (p0x * x + p0y * sy + p0z * z + p0c < nr
          || p1x * x + p1y * sy + p1z * z + p1c < nr
          || p2x * x + p2y * sy + p2z * z + p2c < nr
          || p3x * x + p3y * sy + p3z * z + p3c < nr
          || p4x * x + p4y * sy + p4z * z + p4c < nr
          || p5x * x + p5y * sy + p5z * z + p5c < nr) continue;
        vis++;
        const lod = dist2 > 90000 ? 3 : dist2 > 28900 ? 2 : dist2 > 4225 ? 1 : 0; // 300^2, 170^2, 65^2
        const selected = hasSel && selection.has(a.reg);
        if (a.kind === K_INF) {
          if (lod === 3 && a.state === S_ALIVE && a !== povAgent && !a.load) {
            emitHumanDistant(S, a, a.y + a.yOff);
            if (selected) sh.disc(a.x, a.y + 0.05, a.z, 1.2, 1.2, 1, 0, a.team === 0 ? SEL : SEL_ENEMY);
            continue;
          }
          const hLod = lod > 2 ? 2 : lod;
          let j = a.joints;
          const st2 = a.st;
          if (a.state === S_ALIVE) {
            // adaptive quality: poseSkip stretches the pose-recompute interval (set by main.js)
            const every = (hLod === 0 ? 1 : hLod === 1 ? 2 : 4) * poseSkip;
            const ay = a.y + a.yOff; // floor steps are eased out, see World.constrain
            if (!a.poseValid || (frame + a.id) % every === 0) {
              const B = setBasisYaw(a.basis, a.x, ay, a.z, a.heading);
              if (hLod === 2) poseHumanFar(j, st2, a.weapon, B);
              else poseHuman(j, st2, a.weapon, a.shield, SEAT_GROUND, B);
              a.poseX = a.x; a.poseY = ay; a.poseZ = a.z; a.poseValid = true;
            } else {
              // reuse last pose, just translated
              const tx = a.x - a.poseX, ty = ay - a.poseY, tz = a.z - a.poseZ;
              if (tx || ty || tz) {
                for (let k = 0; k < 54; k += 3) { j[k] += tx; j[k + 1] += ty; j[k + 2] += tz; }
                a.poseX = a.x; a.poseY = ay; a.poseZ = a.z;
              }
            }
          } else if (a.state === S_GETUP) {
            poseHuman(tmpJ, st2, a.weapon, a.shield, SEAT_GROUND, setBasisYaw(a.basis, a.x, a.y, a.z, a.heading));
            const t = Math.min(1, a.getupT / 1.1);
            const e = t * t * (3 - 2 * t);
            const f = a.blendFrom;
            for (let k = 0; k < 54; k++) j[k] = f[k] + (tmpJ[k] - f[k]) * e;
            a.poseValid = false;
          } else if (a.rag) { j = a.rag.x; a.poseValid = false; }
          const nocked = st2.action === ACT_SHOOT && st2.actionT > 0.1 && st2.actionT < 0.8;
          // wounded gait + blood/mud grime: limp follows HP, and
          // armour/tunic darken in two steps as the man is cut up
          if (a.state === S_ALIVE && a.hp < a.maxHp) {
            const w = clamp(1 - a.hp / a.maxHp, 0, 1);
            st2.limp = w * Math.sqrt(w);
          } else st2.limp = 0;
          const L = a.look;
          const step = a.hp > a.maxHp * 0.66 ? 0 : a.hp > a.maxHp * 0.33 ? 1 : 2;
          if (L.grime !== step && L.armorBase) {
            L.grime = step;
            const ka = step === 0 ? 1 : step === 1 ? 0.78 : 0.55;
            const kt = step === 0 ? 1 : step === 1 ? 0.88 : 0.7;
            const ab = L.armorBase, tb = L.tunicBase;
            L.armor = [ab[0] * ka, ab[1] * ka, ab[2] * ka];
            L.tunic = [tb[0] * kt, tb[1] * kt, tb[2] * kt]; L.sleeve = L.tunic;
          }
          emitHuman(S, j, L, a.weapon, a.shield, weaponHidden(st2, a.weapon), nocked, a.state === S_ALIVE ? hLod : hLod > 1 ? 1 : hLod, st2, a === povAgent);
          // ladders are drawn by the stage renderer, a man's own load here
          if (a.load && a.state === S_ALIVE) emitLoad(S, a, j, st2.action === ACT_WORK);
          if (dist2 < 25600) { // 160^2
            if (a.state === S_ALIVE || a.state === S_GETUP) {
              const sr = selected ? 0.8 : 0.55;
              sh.disc(a.x, a.y + 0.03, a.z, sr, sr, 1, 0, selected ? (a.team === 0 ? SEL : SEL_ENEMY) : SHADOW);
            } else sh.disc(x, world.stage.floorAt(x, z) + 0.03, z, 0.7, 0.7, 1, 0, SHADOW);
          } else if (selected) sh.disc(a.x, a.y + 0.05, a.z, 1.2, 1.2, 1, 0, a.team === 0 ? SEL : SEL_ENEMY);
        } else {
          const mLod = lod > 2 ? 2 : lod;
          if (mLod === 2 && a.state === S_ALIVE && (frame + a.id) % (2 * poseSkip) && a.poseValid) {
            // far animals: reuse last frame's joints (translated)
            const tx = a.x - a.poseX, ty = a.y - a.poseY, tz = a.z - a.poseZ;
            if (tx || ty || tz) {
              if (a.mj) for (let k = 0; k < a.mj.length; k += 3) { a.mj[k] += tx; a.mj[k + 1] += ty; a.mj[k + 2] += tz; }
              if (a.mj2) for (let k = 0; k < a.mj2.length; k += 3) { a.mj2[k] += tx; a.mj2[k + 1] += ty; a.mj2[k + 2] += tz; }
              a.basis.ox += tx; a.basis.oy += ty; a.basis.oz += tz;
              if (a.crew) for (let c = 0; c < a.crew.length; c++) {
                const cr = a.crew[c];
                if (cr.alive) for (let k = 0; k < 54; k += 3) { cr.joints[k] += tx; cr.joints[k + 1] += ty; cr.joints[k + 2] += tz; }
              }
            }
          } else {
            computeMount(a);
            if (a.crew) for (let c = 0; c < a.crew.length; c++) if (a.crew[c].alive) computeCrew(a, c);
          }
          a.poseX = a.x; a.poseY = a.y; a.poseZ = a.z; a.poseValid = true;
          this.emitMountBody(S, a, mLod);
          if (a.crew) for (let c = 0; c < a.crew.length; c++) {
            const cr = a.crew[c];
            if (!cr.alive) continue;
            const cj = cr.joints;
            const nocked = cr.st.action === ACT_SHOOT && cr.st.actionT > 0.1 && cr.st.actionT < 0.8;
            emitHuman(S, cj, cr.look, cr.weapon, cr.shield, cr.hideWeapon, nocked, mLod, cr.st, a === povAgent && c === 0);
            // commanders carry a banner on their back
            if (a.T.commander && c === 0) {
              const pbx = cj[0] - a.basis.fx * 0.25, pby = cj[1], pbz = cj[2] - a.basis.fz * 0.25;
              S.box.seg(pbx, pby, pbz, pbx, pby + 2.6, pbz, 1, 0, 0, 0.05, 0.05, cr.look.wood);
              emitFlag(S, pbx, pby + 2.55, pbz, 0, 1, 0, a.T.commander >= 2 ? C_GOLD : TEAM_FLAG[a.team], a.T.commander >= 2 ? 1.1 : 0.8, a.id);
            }
          }
          if (a.state === S_ALIVE && dist2 < 40000) { // 200^2
            const len = a.kind === K_ELE ? 2.8 : a.kind === K_CHR ? 2.9 : a.kind === K_ENG ? 3.2 : a.kind === K_DOG ? 0.5 : 1.5;
            const wid = a.kind === K_ELE ? 2.2 : a.kind === K_CHR ? 2.0 : a.kind === K_ENG ? 2.2 : a.kind === K_DOG ? 0.3 : 0.8;
            const s = Math.sin(a.heading), c = Math.cos(a.heading);
            const k = selected ? 1.25 : 1;
            sh.disc(a.x, a.y + 0.03, a.z, wid * k, len * k, c, s, selected ? (a.team === 0 ? SEL : SEL_ENEMY) : SHADOW);
          }
        }
      }
    }
    this.visibleCount = vis;
    if (world.landing) this.emitRowers(world.landing, world.stage.WL, cx, cy, cz);

    if (hasSel) {
      for (const r of selection) {
        if (r.order === 'move' && r.team === 0) sh.disc(r.tx, world.stage.floorAt(r.tx, r.tz) + 0.05, r.tz, 2.5, 2.5, 1, 0, SEL);
      }
    }
    const vtest = this._vtest;
    if (world.proj) world.proj.emit(S, vtest);
    if (stageR) stageR.emitDynamic(S, world, vtest);
    S.flush(); sh.flush();
  }
  // oarsmen in the landing boats: seated, facing aft, swinging forward and back with the stroke
  emitRowers(L, WL, cx, cy, cz) {
    const S = this.S;
    for (const b of L.boats) {
      if (!this.visible(b.x, WL + 1, b.z, b.len)) continue;
      const dist = Math.hypot(b.x - cx, WL - cy, b.z - cz);
      if (dist > 600) continue;
      const lod = dist > 170 ? 2 : dist > 65 ? 1 : 0;
      const fx = Math.sin(b.heading), fz = Math.cos(b.heading), rx = fz, rz = -fx;
      const rowing = b.state === 'out' || b.state === 'back';
      for (const r of b.rowers) {
        const B = setBasisYaw(r.basis, b.x + fx * r.k + rx * r.s, WL + 0.2, b.z + fz * r.k + rz * r.s, b.heading + Math.PI);
        r.st.idleT += 0.016;
        r.st.rowPh = rowing ? b.oar * 2 : -1.2; // resting on the oars between strokes
        poseHuman(r.joints, r.st, W_HAMMER, SH_NONE, SEAT_ROW, B);
        emitHuman(S, r.joints, r.look, W_HAMMER, SH_NONE, true, false, lod, r.st);
      }
    }
  }
  emitMountBody(S, a, lod) {
    if (a.kind === K_CAV) emitQuad(S, a.mj, a.look, a.basis, ANIMALS[a.T.animal], true, lod);
    else if (a.kind === K_DOG) emitQuad(S, a.mj, a.look, a.basis, ANIMALS.dog, false, lod);
    else if (a.kind === K_ELE) emitElephant(S, a.mj, a.look, a.basis, lod);
    else if (a.kind === K_CHR) emitChariot(S, a, lod);
    else if (a.kind === K_ENG) { (ENGINE_MODELS[a.T.model] || (a.T.sub === 'ram' ? emitRam : emitOnager))(S, a, lod); }
  }
}
