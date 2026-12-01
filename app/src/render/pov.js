// First-person view: the player's eye looks down the piste at the coach, drawn front-on.
// Coach size = k / (g + 60) with g = rig.toRig(d) (mapped gap, ruling R3) and 60 cm the
// eye-to-front-toe offset, so a bigger coach is closer. The player's glove and blade come in
// from the bottom-right; on touch the blade bends with the same bendTheta as the side view.
// Distance cues a fencer really uses (the size of the opponent alone is a weak one): the piste
// lines on the floor, the player's own front shoe against the coach's front foot, where the two
// blades meet, and the blades' shadows on the floor.

import { bendTheta, bladePoints } from '../blade.js';
import { bands } from '../judge.js';
import { drawFencer, fencerScale, GUARD_OFFSET, MAX_BEND_DEG, PAL_COACH } from './fencer.js';
import { chordForOverlap, BAND_COLORS } from './side.js';
import { viewSize } from './size.js';

const EYE_OFFSET = 60;      // cm, eye to front toe
const COACH_HEIGHT = 180;   // cm
const FILL = 0.36;          // coach height / canvas height at distances.ext (wide enough to see the own front shoe)
const EYE_HEIGHT = 103;     // cm, child's eye height above the floor
const COMPRESS_X = 0.35;    // front-on: squeeze the side-on pose's x
const PISTE_HALF = 75;      // cm, piste is 1.5 m wide
const HORIZON = 0.32;
const TARGET_OFF = 6;       // cm, aim right of the coach's centre line, away from his weapon hand (on the player's left)
const BLADE_Z = 45;         // cm ahead of the eye for a guard that is not touching
const LINE_W = 5;           // cm, piste line width
const PISTE_LINES = [-500, -200, 0, 200, 500]; // cm from the centre line: warning, en garde, centre
const SHOE_X = 6;           // cm right of the eye line: the right foot leads
const SHOE_LEN = 24, SHOE_W = 11, SHOE_H = 5;
const COACH_AIM = [14, 90, 10]; // the coach's blade points at the player's upper chest (eye at the origin)
const SHADOW = 'rgba(20,28,38,.16)';

/** px per cm for the coach when the measured gap is d: k / (rig.toRig(d) + 60). */
export function povScale(rig, distances, d, H) {
  const k = (FILL * H * (rig.toRig(distances.ext) + EYE_OFFSET)) / COACH_HEIGHT;
  return k / (rig.toRig(d) + EYE_OFFSET);
}

const deg = (r) => (r * 180) / Math.PI;

/**
 * Draw the first-person view. state: {rig, coachRig, distances, d, hit?, showBands?, gap?, reach?, coachPose?}.
 * coachPose (coach rig keyframe-like pose, default guard) is drawn front-on, centred on its hip.
 * hit = judgeAttack result {result, overlapVis}, passed while the tip is on the target;
 * choice = the attack's action (sets how far the blade reaches when it misses).
 * Animation (rig cm, optional): gap = current front toe to the coach's target surface
 * (toRig(d) minus the player's forward travel, so the coach grows as the player advances or
 * lunges); reach = current front toe to the straight blade's tip (overrides choice).
 * centerLine (measured cm from the player's front toe at the round's start, optional) places the
 * piste lines; they stay fixed on the floor while the player moves. markTip (measure) drops a
 * plumb line from the blade tip to a ring on the floor, to read against the coach's front foot.
 * coachAim [X, Y, Z] (eye space, default COACH_AIM) and guard [GX, GY] (default [40, 70]) steer the
 * two blades (drills). Returns {coachPx, tipPx, bendDeg, coachTipPx, guardPx}; lamps, banner and hit rays are drawn by the caller.
 */
export function drawPov(ctx, state) {
  const { rig, coachRig, distances, d, hit = null, choice = null } = state;
  const { W, H } = viewSize(ctx);
  const g0 = rig.toRig(d);
  const k = povScale(rig, distances, d, H) * (g0 + EYE_OFFSET); // px*cm: scale at depth z is k / z
  const g = state.gap ?? g0;
  const travel = g0 - g; // player's forward travel since the round started
  const hz = H * HORIZON;
  const cx = W * 0.42;
  const yAt = (z) => hz + (EYE_HEIGHT * k) / z;

  // backdrop, floor, piste with distance tape
  ctx.fillStyle = '#1d2733'; ctx.fillRect(0, 0, W, hz);
  ctx.fillStyle = '#cfd6dd'; ctx.fillRect(0, hz, W, H - hz);
  const zFar = 1200, zNear = (EYE_HEIGHT * k) / (H - hz);
  const edge = (z, sgn) => [cx + (sgn * PISTE_HALF * k) / z, yAt(z)];
  ctx.fillStyle = '#7f8b97';
  ctx.beginPath();
  [edge(zFar, -1), edge(zFar, 1), edge(zNear, 1), edge(zNear, -1)].forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
  ctx.closePath(); ctx.fill();
  if (state.showBands === true) {
    bands(distances).forEach((b, i) => {
      const z0 = rig.toRig(b.lo) - travel + EYE_OFFSET, z1 = rig.toRig(b.hi) - travel + EYE_OFFSET;
      ctx.fillStyle = BAND_COLORS[i];
      ctx.beginPath();
      [edge(z1, -1), edge(z1, 1), edge(Math.max(z0, zNear), 1), edge(Math.max(z0, zNear), -1)].forEach((p, j) => (j ? ctx.lineTo(...p) : ctx.moveTo(...p)));
      ctx.closePath(); ctx.globalAlpha = 0.55; ctx.fill(); ctx.globalAlpha = 1;
    });
  }
  if (Number.isFinite(state.centerLine)) {
    ctx.fillStyle = '#eef1f4';
    for (const off of PISTE_LINES) {
      const z = rig.toRig(state.centerLine + off) - travel + EYE_OFFSET;
      const z0 = Math.max(zNear, z - LINE_W / 2), z1 = Math.min(zFar, z + LINE_W / 2);
      if (z1 <= z0) continue;
      ctx.beginPath();
      [edge(z1, -1), edge(z1, 1), edge(z0, 1), edge(z0, -1)].forEach((p, j) => (j ? ctx.lineTo(...p) : ctx.moveTo(...p)));
      ctx.closePath(); ctx.fill();
    }
  }

  // coach, front-on: his pose with x squeezed; hip is centred on the screen column cx.
  // The flinch (coachShift, cm back) only moves the coach; contact stays at the unshifted gap.
  const gc = g + (state.coachShift ?? 0);
  const sc = k / (gc + EYE_OFFSET);
  const cp0 = coachRig.keyframes.guard; // the target stays at the guard torso
  const cpPose = state.coachPose ?? cp0;
  const hx = cpPose.hip[0];
  const cp = Object.fromEntries(Object.entries(cpPose).map(([n, q]) => [n, [(q[0] - hx) * COMPRESS_X, q[1]]]));
  const feetY = yAt(gc + EYE_OFFSET);
  const kc = fencerScale(cp);
  ctx.fillStyle = 'rgba(0,0,0,.22)';
  ctx.beginPath(); ctx.ellipse(cx, feetY, 34 * kc * sc, 6 * kc * sc + 2, 0, 0, Math.PI * 2); ctx.fill();
  // mirrored: a right-handed coach facing the player has his weapon hand and front foot on the player's left
  drawFencer(ctx, { S: sc, OX: cx, OY: feetY }, cp, PAL_COACH, { noBlade: true, face: -1 });
  const coachPx = COACH_HEIGHT * sc;

  // 3D world for the blade: eye at the origin, x right, y up (cm above floor), z forward.
  const proj = ([X, Y, Z]) => [cx + (X * k) / Z, hz + ((EYE_HEIGHT - Y) * k) / Z];
  const zc = gc + EYE_OFFSET;

  // the coach's blade, straight, from his drawn hand toward the player's chest. The hand sits
  // ahead of his torso; unproject its drawn screen point at that depth so the blade stays on it.
  const fh = cp.fH, cpx = cpPose.fH[0] - hx;
  const zh = Math.max(30, zc - 0.8 * Math.max(0, cpx));
  const hs = [cx - fh[0] * sc, feetY - fh[1] * sc];
  const H3 = [((hs[0] - cx) * zh) / k, EYE_HEIGHT - ((hs[1] - hz) * zh) / k, zh];
  const aim = (state.coachAim ?? COACH_AIM).map((v, i) => v - H3[i]);
  const al = Math.hypot(...aim);
  const coachLen = Math.min(coachRig.bladeLen - GUARD_OFFSET, (H3[2] - 25) / Math.max(1e-6, -aim[2] / al));
  const cTip3 = H3.map((v, i) => v + (aim[i] / al) * Math.max(0, coachLen));
  const coachPts3 = [H3, cTip3];
  // target: chest height, a little off the coach's leading glove
  const T3 = [TARGET_OFF, cp0.hip[1] + 0.6 * (cp0.neck[1] - cp0.hip[1]), g + EYE_OFFSET];
  // guard: fixed lateral/height (right hand, low), depth from the 3D guard-to-target distance
  const [GX, GY] = state.guard ?? [40, 70];
  const touched = hit && (hit.result === 'touch' || hit.result === 'jam');
  const bladeLen = rig.bladeLen - GUARD_OFFSET;
  const dx = T3[0] - GX, dy = T3[1] - GY;
  let dist, theta = 0, bendDeg = 0, shortfall = 0;
  if (touched) {
    dist = chordForOverlap(bladeLen, hit.overlapVis);
    theta = Math.min(bendTheta(dist, bladeLen), (MAX_BEND_DEG * Math.PI) / 180);
    bendDeg = deg(theta);
  } else {
    // a miss: the straight blade falls short of the target by toRig(d) - reach(choice)
    const reachNow = state.reach ?? (choice ? rig.reaches[choice] - travel : 0.8 * rig.reaches.ext);
    shortfall = Math.max(0, g - reachNow);
    dist = bladeLen + shortfall;
  }
  const G3 = [GX, GY, Math.max(15, T3[2] - Math.sqrt(Math.max(0, dist * dist - dx * dx - dy * dy)))];
  let tip3 = T3, arcLen = theta ? (dist * (theta / 2)) / Math.sin(theta / 2) : dist;
  if (!touched) {
    const u = bladeLen / dist;
    tip3 = G3.map((v, i) => v + (T3[i] - v) * u);
    arcLen = bladeLen;
  }
  // arc in the vertical plane through guard and tip: a = along the chord, b = bows upward
  const chord3 = tip3.map((v, i) => v - G3[i]);
  const cl = Math.hypot(...chord3);
  const c = chord3.map((v) => v / cl);
  const nUp = [-c[1] * c[0], 1 - c[1] * c[1], -c[1] * c[2]]; // world up minus its c component
  const nl = Math.hypot(...nUp) || 1;
  const n = nUp.map((v) => v / nl);
  const pts3 = bladePoints([0, 0], [cl, 0], arcLen).map(([a, b]) => G3.map((v, i) => v + a * c[i] + b * n[i]));
  const pts = pts3.map(proj);
  ctx.lineCap = 'round';
  // shadows on the floor: where a tip's shadow falls against the coach's feet shows its depth
  ctx.strokeStyle = SHADOW;
  for (const line of [coachPts3, pts3]) {
    const sh = line.filter((q) => q[2] > zNear).map(([X, , Z]) => proj([X, 0, Z]));
    if (sh.length < 2) continue;
    ctx.lineWidth = 3;
    ctx.beginPath(); sh.forEach((q, i) => (i ? ctx.lineTo(...q) : ctx.moveTo(...q))); ctx.stroke();
  }
  drawShoe(ctx, proj);
  const strokeBlade = (line3) => {
    const line = line3.map(proj);
    for (const [col, extra] of [['#2b3746', 2.5], ['#e4e8ec', 0]]) { // dark edge keeps the blade visible on the pale floor
      ctx.strokeStyle = col;
      for (let i = 0; i < line.length - 1; i++) {
        ctx.lineWidth = Math.max(1.5, (2.2 * k) / line3[i][2]) + extra;
        ctx.beginPath(); ctx.moveTo(...line[i]); ctx.lineTo(...line[i + 1]); ctx.stroke();
      }
    }
  };
  strokeBlade(coachPts3);
  const ct = proj(cTip3);
  ctx.fillStyle = '#e4e8ec'; ctx.beginPath(); ctx.arc(ct[0], ct[1], 2.5, 0, Math.PI * 2); ctx.fill();
  const cb = proj(H3), cbr = (9 * k) / zh;
  ctx.fillStyle = '#b9c1c9'; ctx.beginPath(); ctx.ellipse(cb[0], cb[1], cbr, cbr * 0.8, 0, 0, Math.PI * 2); ctx.fill();
  strokeBlade(pts3);
  const T = pts[pts.length - 1], G = proj(G3);
  if (state.markTip) {
    const tip = pts3[pts3.length - 1], F = proj([tip[0], 0, tip[2]]), r = (14 * k) / tip[2];
    ctx.save();
    ctx.strokeStyle = '#ffd24a'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
    ctx.beginPath(); ctx.moveTo(...T); ctx.lineTo(...F); ctx.stroke();
    ctx.setLineDash([]); ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(F[0], F[1], r, r * 0.35, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }
  ctx.fillStyle = '#e4e8ec'; ctx.beginPath(); ctx.arc(T[0], T[1], 3, 0, Math.PI * 2); ctx.fill();
  // forearm, glove and guard bell, sized by the guard's depth
  const gs = (k / G3[2]) / 3.5;
  ctx.lineCap = 'round'; ctx.strokeStyle = '#e9edf1'; ctx.lineWidth = 34 * gs;
  ctx.beginPath(); ctx.moveTo(G[0] + 10 * gs, G[1] + 8 * gs); ctx.lineTo(G[0] + 150 * gs, G[1] + 330 * gs); ctx.stroke();
  const gr = ctx.createLinearGradient(G[0], G[1] - 30 * gs, G[0], G[1] + 45 * gs);
  gr.addColorStop(0, '#f7f7f7'); gr.addColorStop(1, '#b5b5b5');
  ctx.fillStyle = gr; ctx.beginPath(); ctx.ellipse(G[0] + 14 * gs, G[1] + 12 * gs, 30 * gs, 22 * gs, -0.5, 0, Math.PI * 2); ctx.fill();
  const bell = ctx.createRadialGradient(G[0], G[1], 1, G[0], G[1], 26 * gs);
  bell.addColorStop(0, '#f0f3f6'); bell.addColorStop(1, '#8a949e');
  ctx.fillStyle = bell; ctx.beginPath(); ctx.ellipse(G[0], G[1], 22 * gs, 16 * gs, -0.6, 0, Math.PI * 2); ctx.fill();
  return { coachPx, tipPx: T, bendDeg, coachTipPx: ct, guardPx: G };
}

/** The player's front (right) shoe, toe at the front-toe depth, seen from above. */
function drawShoe(ctx, proj) {
  const zt = EYE_OFFSET, r = SHOE_W / 2;
  const outline = [[SHOE_X - r, zt - SHOE_LEN]];
  for (let i = 0; i <= 10; i++) {
    const a = (Math.PI * i) / 10;
    outline.push([SHOE_X - r * Math.cos(a), zt - r + r * Math.sin(a)]);
  }
  outline.push([SHOE_X + r, zt - SHOE_LEN]);
  const sole = outline.map(([X, Z]) => proj([X, 0, Z]));
  const top = outline.map(([X, Z]) => proj([X * 0.9 + SHOE_X * 0.1, SHOE_H, Z - 1]));
  const path = (q) => { ctx.beginPath(); q.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.closePath(); };
  ctx.fillStyle = '#5f6b77'; path(sole); ctx.fill();
  ctx.fillStyle = '#f2f4f6'; path(top); ctx.fill();
  // toe cap and laces across the foot, so it reads as a shoe from above
  const cap = outline.filter(([, Z]) => Z > zt - r - 1).map(([X, Z]) => proj([X * 0.9 + SHOE_X * 0.1, SHOE_H + 0.2, Z - 1]));
  ctx.fillStyle = '#d5dbe1'; path(cap); ctx.fill();
  ctx.strokeStyle = '#9aa6b2'; ctx.lineWidth = 2;
  for (let z = zt - 22; z <= zt - 10; z += 3) {
    const a = proj([SHOE_X - r * 0.45, SHOE_H + 0.5, z]), b = proj([SHOE_X + r * 0.45, SHOE_H + 0.5, z]);
    ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke();
  }
}
