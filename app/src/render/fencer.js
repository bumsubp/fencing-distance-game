// Fencer renderer, ported from the pose-spike-v4 prototype. Poses are in cm, local frame
// facing +x, y-up, ground y=0. Body widths are the prototype's 175 cm values scaled by
// fencerScale(pose), so a 121 cm child keeps the same proportions as the 180 cm coach.

import { bladePoints, bendTheta } from '../blade.js';

const REF_TORSO = 52; // reference torso length (body.js), cm at 175 cm
export const GUARD_OFFSET = 4; // guard (bell) point: fH + 4 cm along the blade
export const MAX_BEND_DEG = 120; // visual cap: beyond this the arc is drawn shorter, never bent further

export const PAL_PLAYER = {
  top: ['#ffffff', '#e9edf1', '#b9c2cc'], topD: ['#dfe4ea', '#c9d0d8', '#97a2ae'],
  leg: ['#ffffff', '#e9edf1', '#b9c2cc'], legD: ['#dfe4ea', '#c9d0d8', '#97a2ae'],
  sock: ['#f5f5f5', '#dcdcdc', '#a9a9a9'], lame: ['#eef2f5', '#b8c2cb', '#7d8893'],
  glove: ['#f7f7f7', '#e2e2e2', '#b5b5b5'], hand: '#f2f2f2', backHand: '#d9c7b0', shoe: '#f2f2f2', bib: '#f3f5f7',
};
export const PAL_COACH = {
  top: ['#3a3f46', '#23272d', '#121417'], topD: ['#2d3238', '#1c1f24', '#0d0f12'],
  leg: ['#33373d', '#1e2126', '#0f1113'], legD: ['#2a2e33', '#17191d', '#0b0c0e'],
  sock: ['#c9a487', '#a8846a', '#7a5c48'], lame: null,
  glove: ['#f0f0f0', '#d8d8d8', '#a8a8a8'], hand: '#eeeeee', backHand: '#c9a487', shoe: '#f2f2f2', bib: '#2a2e33',
};

const deg = (r) => (r * 180) / Math.PI;

/** Body scale relative to the 175 cm reference, read from the pose's torso length. */
export function fencerScale(p) {
  return Math.hypot(p.neck[0] - p.hip[0], p.neck[1] - p.hip[1]) / REF_TORSO;
}

export function jointAngle(a, b, c) {
  const v1 = [a[0] - b[0], a[1] - b[1]], v2 = [c[0] - b[0], c[1] - b[1]];
  const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2));
  return deg(Math.acos(Math.max(-1, Math.min(1, cos))));
}

/**
 * Angles for the bones overlay (degrees, cm). frontShin: lean of the front shin from
 * vertical, positive when the knee is ahead of the ankle. stance: ankle-to-ankle x.
 */
export function poseAngles(p) {
  return {
    frontKnee: jointAngle(p.hip, p.fK, p.fA),
    backKnee: jointAngle(p.hip, p.bK, p.bA),
    elbow: jointAngle(p.fS, p.fE, p.fH),
    frontShin: deg(Math.atan2(p.fK[0] - p.fA[0], p.fK[1] - p.fA[1])),
    lean: deg(Math.atan2(p.neck[0] - p.hip[0], p.neck[1] - p.hip[1])),
    hipY: p.hip[1],
    stance: p.fA[0] - p.bA[0],
  };
}

/** Guard (bell) point in pose coordinates: fH + 4 cm toward the tip. */
export function guardPoint(p) {
  const dx = p.tip[0] - p.fH[0], dy = p.tip[1] - p.fH[1], L = Math.hypot(dx, dy) || 1;
  return [p.fH[0] + (dx / L) * GUARD_OFFSET, p.fH[1] + (dy / L) * GUARD_OFFSET];
}

/**
 * Draw one fencer. view = {S, OX, OY} (px per cm, screen origin of world x=0, y=0).
 * opts.face: +1 faces right, -1 mirrored. opts.worldX: world x of the pose origin.
 * opts.tipOverride: tip in WORLD cm; the blade bends as a constant-length arc to reach it.
 * opts.bladeLen: full blade length from fH (rig.bladeLen); defaults to |tip - fH|.
 * opts.noBlade: skip the foil (the first-person view draws the coach's blade in 3D itself).
 * Returns {bendDeg}.
 */
export function drawFencer(ctx, view, p, pal, { face = 1, worldX = 0, tipOverride = null, bones = false, bladeLen, noBlade = false } = {}) {
  const { S, OX, OY } = view;
  const k = fencerScale(p);
  const P = (q) => [OX + (worldX + face * q[0]) * S, OY - q[1] * S];

  function limb(a, b, wa, wb, fill) {
    const [x1, y1] = P(a), [x2, y2] = P(b);
    const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1;
    const nx = -dy / L, ny = dx / L;
    wa *= (k * S) / 2; wb *= (k * S) / 2;
    const gr = ctx.createLinearGradient(x1 + nx * wa, y1 + ny * wa, x1 - nx * wa, y1 - ny * wa);
    gr.addColorStop(0, fill[0]); gr.addColorStop(0.55, fill[1]); gr.addColorStop(1, fill[2]);
    ctx.fillStyle = gr;
    ctx.beginPath();
    ctx.moveTo(x1 + nx * wa, y1 + ny * wa); ctx.lineTo(x2 + nx * wb, y2 + ny * wb);
    ctx.lineTo(x2 - nx * wb, y2 - ny * wb); ctx.lineTo(x1 - nx * wa, y1 - ny * wa);
    ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.arc(x1, y1, wa, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(x2, y2, wb, 0, Math.PI * 2); ctx.fill();
  }

  // Foot as a flat ellipse below the ankle, spanning [heel, toe] in pose x.
  function foot(a, heel, toe, col) {
    const [x0] = P([a[0] + heel, 0]), [x1] = P([a[0] + toe, 0]);
    const [, y] = P([0, a[1] - 4 * k]);
    const cx = (x0 + x1) / 2, rx = Math.abs(x1 - x0) / 2;
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.ellipse(cx, y, rx, 3.4 * k * S, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.75)';
    ctx.fillRect(cx - rx, y + 1.6 * k * S, 2 * rx, 1.4 * k * S);
  }

  function hand(a, c, r) {
    const [x, y] = P(a);
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.arc(x, y, (r * k * S) / 2 + 1.5, 0, Math.PI * 2); ctx.fill();
  }

  // Front foot: toe at 0.6 footLen ahead of the ankle (rig.guardToeX); back foot is turned
  // out, so it reads foreshortened (prototype length 9 at 175 cm).
  const footLen = 0.15 * 175 * k;

  limb(p.bS, p.bE, 9, 7.5, pal.topD); limb(p.bE, p.bH, 7.5, 6, pal.topD); hand(p.bH, pal.backHand, 5.5);
  limb(p.hip, p.bK, 17, 11, pal.legD); limb(p.bK, p.bA, 10, 7, pal.sock);
  foot(p.bA, -0.05 * 9 * k, 0.95 * 9 * k, pal.shoe);
  const mid = [(p.hip[0] + p.neck[0]) / 2, (p.hip[1] + p.neck[1]) / 2];
  limb(p.hip, mid, 27, 30, pal.top); limb(mid, p.neck, 30, 22, pal.top);
  if (pal.lame) {
    const at = (f) => [p.hip[0] + (p.neck[0] - p.hip[0]) * f, p.hip[1] + (p.neck[1] - p.hip[1]) * f];
    limb(at(0.08), at(0.86), 25, 25, pal.lame);
  }
  limb(p.hip, p.fK, 18, 12, pal.leg); limb(p.fK, p.fA, 10.5, 7, pal.sock);
  foot(p.fA, -0.4 * footLen, 0.6 * footLen, pal.shoe);

  // head: bib + mask
  const s = S * k;
  const [hx, hy] = P(p.head), [nx, ny] = P(p.neck);
  const ang = Math.atan2(hy - ny, hx - nx) + Math.PI / 2;
  ctx.save(); ctx.translate(hx, hy); ctx.rotate(ang); ctx.scale(face, 1);
  ctx.fillStyle = pal.bib; ctx.beginPath(); ctx.ellipse(-1 * s, 9 * s, 11 * s, 6 * s, 0, 0, Math.PI * 2); ctx.fill();
  const mg = ctx.createRadialGradient(4 * s, -3 * s, 2, 0, 0, 14 * s);
  mg.addColorStop(0, '#5d6670'); mg.addColorStop(1, '#20262d');
  ctx.fillStyle = mg; ctx.beginPath(); ctx.ellipse(2 * s, -1 * s, 11 * s, 13.5 * s, 0, 0, Math.PI * 2); ctx.fill();
  ctx.save(); ctx.clip();
  ctx.strokeStyle = 'rgba(255,255,255,.13)'; ctx.lineWidth = 1;
  for (let i = -10; i <= 12; i += 2.2) { ctx.beginPath(); ctx.moveTo(i * s, -14 * s); ctx.lineTo(i * s, 12 * s); ctx.stroke(); }
  ctx.restore();
  ctx.fillStyle = '#d8dde2'; ctx.beginPath(); ctx.ellipse(-7 * s, -1 * s, 4 * s, 12.5 * s, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();

  // weapon arm + foil
  limb(p.fS, p.fE, 10, 8, pal.top); limb(p.fE, p.fH, 8, 7.5, pal.glove);
  if (noBlade) {
    hand(p.fH, pal.hand, 6);
    return { bendDeg: 0 };
  }
  const L = Math.hypot(p.tip[0] - p.fH[0], p.tip[1] - p.fH[1]) || 1;
  const G = guardPoint(p);
  const len = (bladeLen ?? L) - GUARD_OFFSET;
  const T = tipOverride ? [(tipOverride[0] - worldX) * face, tipOverride[1]] : p.tip;
  const chord = Math.hypot(T[0] - G[0], T[1] - G[1]);
  let th = bendTheta(chord, len), arcLen = len;
  const cap = (MAX_BEND_DEG * Math.PI) / 180;
  if (th > cap) { th = cap; arcLen = (chord * cap) / (2 * Math.sin(cap / 2)); }
  const pts = bladePoints(G, T, arcLen);
  ctx.strokeStyle = '#cfd4da'; ctx.lineCap = 'round';
  for (let i = 0; i < pts.length - 1; i++) {
    ctx.lineWidth = (3.4 - 2.4 * (i / (pts.length - 1))) * (S / 2);
    const A = P(pts[i]), B = P(pts[i + 1]);
    ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.stroke();
  }
  const E = P(T);
  ctx.fillStyle = '#e4e8ec'; ctx.beginPath(); ctx.arc(E[0], E[1], 1.2 * S, 0, Math.PI * 2); ctx.fill();
  // guard bell, perpendicular to the blade's starting tangent at G
  const [gx, gy] = P(G), [ex, ey] = P(pts[1]);
  ctx.save(); ctx.translate(gx, gy); ctx.rotate(Math.atan2(ey - gy, ex - gx));
  const bg = ctx.createLinearGradient(0, -6 * s, 0, 6 * s);
  bg.addColorStop(0, '#f0f3f6'); bg.addColorStop(1, '#8a949e');
  ctx.fillStyle = bg; ctx.beginPath(); ctx.ellipse(0, 0, 2.2 * s, 6.2 * s, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  hand(p.fH, pal.hand, 6);

  if (bones) {
    ctx.strokeStyle = '#ff4081'; ctx.lineWidth = 2; ctx.fillStyle = '#ffeb3b';
    const LINKS = [['hip', 'neck'], ['neck', 'head'], ['hip', 'fK'], ['fK', 'fA'], ['hip', 'bK'], ['bK', 'bA'],
      ['fS', 'fE'], ['fE', 'fH'], ['bS', 'bE'], ['bE', 'bH']];
    for (const [a, b] of LINKS) {
      const A = P(p[a]), B = P(p[b]);
      ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.stroke();
    }
    for (const key in p) {
      if (key === 'tip') continue;
      const A = P(p[key]);
      ctx.beginPath(); ctx.arc(A[0], A[1], 3, 0, Math.PI * 2); ctx.fill();
    }
  }
  return { bendDeg: deg(th) };
}
