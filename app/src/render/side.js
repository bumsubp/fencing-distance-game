// Side view: piste, distance bands, player (left, facing right) and coach (right, mirrored).
// World frame = the player's rig frame: cm, y-up, ground y=0, player's guard front ankle at x=0.
// Judging is in measured cm; the screen is in rig cm (ruling R3): the coach's valid-target
// surface sits at rig.guardToeX + rig.toRig(d), and bands go through toRig the same way.

import { bendTheta } from '../blade.js';
import { bands } from '../judge.js';
import { ease } from '../pose.js';
import { DEFAULTS } from '../store.js';
import { viewSize } from './size.js';
import { drawFencer, fencerScale, guardPoint, poseAngles, GUARD_OFFSET, MAX_BEND_DEG, PAL_PLAYER, PAL_COACH } from './fencer.js';

export const BAND_COLORS = ['#2e9d5b', '#d6a400', '#e07a1f', '#c8382f']; // home floor tape
const BAND_LABELS = { ext: ['익스텐션'], lunge: ['런지'], adv1: ['전진1', '+런지'], adv2: ['전진2', '+런지'] };
const COACH_HEIGHT = 180;
export const TORSO_HALF = 14; // prototype: valid target = torso front, 14 cm (at 175) ahead of the spine
const TIP_DEFICIT_PER_OVERLAP = 0.47; // ruling: chord deficit = 0.47 * overlapVis
const JAM_SHIFT_MIN = -25; // ruling: jam pulls the player back at most 25 cm
const MARGIN = 40, HUD_TOP = 96, FLOOR_H = 64;

const deg = (r) => (r * 180) / Math.PI;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Coach distances: player distances x 180/playerHeight, rounded, kept strictly increasing. */
export function coachDistances(distances = DEFAULTS.distances, playerHeight = DEFAULTS.height) {
  const out = {};
  let prev = -Infinity;
  for (const a of ['ext', 'lunge', 'adv1', 'adv2']) {
    prev = Math.max(Math.round((distances[a] * COACH_HEIGHT) / playerHeight), prev + 1);
    out[a] = prev;
  }
  return out;
}

/** Floor tape rectangles in world x: each judge band's lo/hi through toRig, from the player toe. */
export function bandRects(rig, distances) {
  return bands(distances).map((b, i) => ({
    action: b.action,
    x0: rig.guardToeX + rig.toRig(b.lo),
    x1: rig.guardToeX + rig.toRig(b.hi),
    color: BAND_COLORS[i],
  }));
}

/**
 * Stage 4 distance guide in world x (player frame): the line is where the player's toe stands when
 * the gap equals the coach's lunge reach; the wait band runs from guide.wait back to that line.
 * guide = {reach, wait, zone} from game.distanceGuide; d is the judged gap.
 */
export function guideRects(rig, d, guide) {
  const contactX = rig.guardToeX + rig.toRig(d);
  const lineX = contactX - rig.toRig(guide.reach);
  return { lineX, wait: { x0: contactX - rig.toRig(guide.wait), x1: lineX }, zone: guide.zone };
}

/** Rendered guard-to-tip chord for a tip penetration overlapVis (cm). */
export function chordForOverlap(len, overlapVis) {
  return len - TIP_DEFICIT_PER_OVERLAP * overlapVis;
}

/**
 * World placement for one frame. state: {rig, coachRig, d, pose, coachPose?, coachShift?, hit?, progress?}.
 * d is the measured gap from the player's base guard toe to the coach's target surface.
 * coachShift (cm, backward, e.g. the flinch) moves only the coach; contact uses the unshifted
 * surface, so the pinned tip stays put and the bend relaxes slightly while the coach flinches.
 * hit = {result, overlapVis} for the whole attack; progress p in [0, 1] runs from the action
 * start (0) to the contact frame (1). For touch/jam the tip is pinned on the target surface
 * (aimed up into the lamé if the unbent tip is below it) once p reaches 1 or the unbent tip
 * reaches the surface. The player is moved along x by shift*ease(p), where the full shift makes
 * the guard-to-tip chord len - 0.47*overlapVis (len = bladeLen - 4); a jam shift is capped at
 * -25 cm and the bend absorbs the rest (shown at most 120 deg).
 * For short nothing moves: the unbent tip falls short by toRig(d) - reach(choice).
 */
export function sideLayout({ rig, coachRig, d, pose, coachPose, coachShift = 0, hit = null, progress = 1 }) {
  const cp = coachPose ?? coachRig.keyframes.guard;
  const kc = fencerScale(cp);
  const front = Math.max(cp.hip[0], cp.neck[0]) + TORSO_HALF * kc; // torso front, coach-local x
  const contactX = rig.guardToeX + rig.toRig(d);
  const target = { x: contactX + coachShift, yLo: cp.hip[1] + 6 * kc, yHi: cp.neck[1] - 4 * kc };
  const G = guardPoint(pose);
  const out = { coachX: target.x + front, target, guard: G, playerX: 0, tipOverride: null, chord: null, bendDeg: 0 };
  if (hit && (hit.result === 'touch' || hit.result === 'jam')) {
    const len = rig.bladeLen - GUARD_OFFSET;
    const ty = clamp(pose.tip[1], target.yLo + 3 * kc, target.yHi);
    const dy = ty - G[1];
    const ruled = chordForOverlap(len, hit.overlapVis);
    let shift = contactX - Math.sqrt(Math.max(0, ruled * ruled - dy * dy)) - G[0];
    if (hit.result === 'jam') shift = Math.max(shift, JAM_SHIFT_MIN);
    const p = clamp(progress, 0, 1);
    out.playerX = shift * ease(p);
    if (p >= 1 || pose.tip[0] + out.playerX >= contactX) {
      out.tipOverride = [contactX, ty];
      out.chord = Math.hypot(contactX - (G[0] + out.playerX), dy);
      out.bendDeg = Math.min(deg(bendTheta(out.chord, len)), MAX_BEND_DEG);
    }
  }
  return out;
}

const minX = (p) => Math.min(...Object.values(p).map((q) => q[0]));

/**
 * Fixed view for a whole session: fits the player's widest keyframe and the coach standing at
 * the far edge of the adv2 band, with a 40 px side margin, room for the HUD and the floor tape.
 * The scale does not change with d, so the floor reads as a constant ruler between rounds.
 * extraLeft (rig cm) widens the left edge, e.g. for defense-mode retreats.
 */
export function fitView(W, H, { rig, coachRig, distances }, extraLeft = 0) {
  const cp = coachRig.keyframes.guard;
  const k = fencerScale(rig.keyframes.guard), kc = fencerScale(cp);
  const xmin = Math.min(...Object.values(rig.keyframes).map(minX)) - 10 * k - extraLeft;
  const far = sideLayout({ rig, coachRig, d: bands(distances)[3].hi, pose: rig.keyframes.guard });
  const xmax = far.coachX - minX(cp) + 10 * kc;
  const ymax = Math.max(...Object.values(cp).map((q) => q[1])) + 16 * kc;
  const S = Math.min((W - 2 * MARGIN) / (xmax - xmin), (H - HUD_TOP - FLOOR_H) / ymax);
  const OX = MARGIN + (W - 2 * MARGIN - (xmax - xmin) * S) / 2 - xmin * S;
  return { S, OX, OY: H - FLOOR_H };
}

/**
 * Draw the side view. state: sideLayout's fields plus {distances, showBands, bones, view?}.
 * Returns {view, layout, tipPx, bendDeg}; lamps, banner and hit rays are drawn by the caller.
 */
export function drawSide(ctx, state) {
  const { W, H } = viewSize(ctx);
  const view = state.view ?? fitView(W, H, state);
  const { S, OX, OY } = view;
  const L = sideLayout(state);
  const px = (x) => OX + x * S;
  const cp = state.coachPose ?? state.coachRig.keyframes.guard;

  ctx.fillStyle = '#1d2733'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#cfd6dd'; ctx.fillRect(0, OY, W, H - OY);
  ctx.fillStyle = '#9aa6b2'; ctx.fillRect(0, OY, W, 3);

  if (state.showBands) {
    ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'center';
    for (const r of bandRects(state.rig, state.distances)) {
      ctx.fillStyle = r.color;
      ctx.fillRect(px(r.x0), OY + 8, px(r.x1) - px(r.x0), 12);
      ctx.fillStyle = '#2b3746';
      BAND_LABELS[r.action].forEach((line, j) => ctx.fillText(line, (px(r.x0) + px(r.x1)) / 2, OY + 36 + 15 * j));
    }
    ctx.textAlign = 'left';
  }

  if (state.guide) {
    const g = guideRects(state.rig, state.guide.d, state.guide);
    const wx0 = px(g.wait.x0), wx1 = px(g.wait.x1), lx = px(g.lineX);
    ctx.fillStyle = 'rgba(46,157,91,.35)'; ctx.fillRect(wx0, OY, wx1 - wx0, H - OY);
    ctx.fillStyle = '#c8382f'; ctx.fillRect(lx - 1.5, OY - 40 * S, 3, 40 * S + (H - OY));
  }

  // floor shadows
  ctx.fillStyle = 'rgba(0,0,0,.22)';
  for (const [p, wx, face] of [[state.pose, L.playerX, 1], [cp, L.coachX, -1]]) {
    const a = px(wx + face * p.bA[0]), b = px(wx + face * p.fA[0]);
    ctx.beginPath(); ctx.ellipse((a + b) / 2, OY + 3, Math.abs(b - a) / 2 + 20 * S * fencerScale(p), 4, 0, 0, Math.PI * 2); ctx.fill();
  }

  drawFencer(ctx, view, cp, PAL_COACH, { face: -1, worldX: L.coachX, bladeLen: state.coachRig.bladeLen });
  const { bendDeg } = drawFencer(ctx, view, state.pose, PAL_PLAYER, {
    face: 1, worldX: L.playerX, tipOverride: L.tipOverride, bones: state.bones, bladeLen: state.rig.bladeLen,
  });
  if (state.guide) {
    const g = guideRects(state.rig, state.guide.d, state.guide);
    const lx = px(g.lineX);
    ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillStyle = '#ffb4ae'; ctx.fillText('코치 런지', lx, OY - 40 * S - 6); ctx.textAlign = 'left';
    const toe = px(state.pose.fA[0] + (state.rig.guardToeX - state.rig.keyframes.guard.fA[0]) + L.playerX);
    ctx.fillStyle = { danger: '#c8382f', wait: '#2e9d5b', far: '#5b6673' }[g.zone] ?? '#5b6673';
    ctx.beginPath(); ctx.arc(toe, OY + 3, 7, 0, Math.PI * 2); ctx.fill();
  }
  const tipW = L.tipOverride ?? [state.pose.tip[0] + L.playerX, state.pose.tip[1]];
  const tipPx = [px(tipW[0]), OY - tipW[1] * S];

  if (state.bones) {
    const a = poseAngles(state.pose);
    ctx.fillStyle = '#fff'; ctx.font = '13px system-ui, sans-serif';
    ctx.fillText(`앞무릎 ${Math.round(a.frontKnee)}°  뒷무릎 ${Math.round(a.backKnee)}°  팔꿈치 ${Math.round(a.elbow)}°`, 12, 22);
    ctx.fillText(`블레이드 휨 ${Math.round(bendDeg)}°  앞정강이 ${Math.round(a.frontShin)}°  엉덩이 ${a.hipY.toFixed(1)}cm`, 12, 40);
    const top = OY - L.target.yHi * S, bot = OY - L.target.yLo * S;
    ctx.strokeStyle = '#4caf50'; ctx.lineWidth = 2; ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(px(L.target.x), top); ctx.lineTo(px(L.target.x), bot); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#4caf50'; ctx.font = '12px system-ui, sans-serif'; ctx.fillText('유효면', px(L.target.x) + 4, top - 4);
  }
  return { view, layout: L, tipPx, bendDeg };
}
