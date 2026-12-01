// One game frame: reads game.state, draws the side or first-person view plus the HUD.

import { frameAt, defenseHint, distanceGuide, READY_MS, ROUNDS, MAX_STEPS } from '../game.js';
import { drawSide, fitView, sideLayout, TORSO_HALF } from './side.js';
import { fencerScale } from './fencer.js';
import { drawPov } from './pov.js';
import { drawDrill } from './drill.js';
import { drawLamps, drawBanner } from './hud.js';
import { hitFx } from './fx.js';
import { judgeAttack } from '../judge.js';
import { viewSize } from './size.js';

let viewCache = { key: null, view: null };

const torsoFront = (p) => Math.max(p.hip[0], p.neck[0]);

/**
 * The coach's scoring lunge (defense): coachShift (cm, + = away) that keeps his feet planted,
 * pulled back if needed so his straight blade stops at the player's front shoulder instead of
 * passing through. Rig cm, player-local frame (the player's base at 0).
 */
function coachLungeShift(state, f) {
  const g = state.coachRig.keyframes.guard, cp = f.coachPose;
  const still = -(torsoFront(cp) - torsoFront(g));
  const contactX = state.rig.guardToeX + state.rig.toRig(f.d);
  const front = torsoFront(cp) + TORSO_HALF * fencerScale(cp);
  const minShift = f.pose.fS[0] - (contactX + front - cp.tip[0]);
  return Math.max(still, minShift);
}

/** fitView is fixed for a session: recompute only when the canvas size or the rig changes. */
function sessionView(ctx, state) {
  const { W, H } = viewSize(ctx);
  const key = `${W}x${H}x${state.cfg.mode}`;
  if (viewCache.key !== key || viewCache.rig !== state.rig) {
    const extraLeft = state.cfg.mode === 'defense' ? MAX_STEPS * state.rig.step1 : 0;
    viewCache = { key, rig: state.rig, view: fitView(W, H, state, extraLeft) };
  }
  return viewCache.view;
}

function drawCue(ctx, text) {
  ctx.save();
  ctx.font = 'bold 22px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.strokeText(text, viewSize(ctx).W / 2, 122);
  ctx.fillStyle = '#e8edf2'; ctx.fillText(text, viewSize(ctx).W / 2, 122);
  ctx.restore();
}

/**
 * First-person piste lines: the centre line's distance (measured cm) from the player's current
 * front toe. It sits near the middle of the round's starting gap, nudged by up to +-45 cm per
 * round so the lines are a ruler to read, not a fixed answer key.
 */
function centerLine(state, f) {
  let h = state.round + 1;
  for (const ch of String(state.sid)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const nudge = ((h % 91) - 45);
  if (state.cfg.mode !== 'defense') return state.d / 2 + nudge;
  const { distances, rig } = state;
  const toe = ((f.playerX || 0) / rig.step1) * (distances.adv1 - distances.lunge); // completed steps, measured cm
  return state.script.coachX(0) / 2 + nudge - toe;
}

const HUD_X = 92; // round counter and timer start right of the "그만" (quit) button in the top-left corner

function drawRoundAndTimer(ctx, state, t) {
  const { W } = viewSize(ctx);
  ctx.save();
  ctx.fillStyle = '#e8edf2'; ctx.font = 'bold 18px system-ui, sans-serif'; ctx.textAlign = 'left';
  ctx.fillText(`${Math.min(state.round + 1, ROUNDS)} / ${ROUNDS}`, HUD_X, 34);
  const limit = state.cfg.limitMs;
  if (limit && state.phase === 'decide') {
    const left = Math.max(0, Math.min(1, (state.deadline - t) / limit));
    const w = Math.min(260, W * 0.3);
    ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fillRect(HUD_X, 46, w, 8);
    ctx.fillStyle = left > 0.3 ? '#4fc3f7' : '#ffb74d'; ctx.fillRect(HUD_X, 46, w * left, 8);
  }
  ctx.restore();
}

/** Drill stages: first-person parry/riposte view, lamps, banner, cue. */
function drawDrillScene(ctx, state, f, t) {
  const { tipPx } = drawDrill(ctx, state, f);
  if (f.red) hitFx(ctx, tipPx, f.contactAge);
  drawLamps(ctx, { red: f.red, green: !!f.green, nickname: state.nickname });
  const cue = state.drillDef?.cue;
  if (f.banner) drawBanner(ctx, f.banner);
  else if (state.phase === 'ready' && state.readyAt !== null && t - state.readyAt < READY_MS) drawCue(ctx, cue ?? '준비…');
  else if (state.phase === 'decide') drawCue(ctx, cue ?? '막고 찌르기!');
  drawRoundAndTimer(ctx, state, t);
  return f;
}

/** Draw the playing field for state at time t (same clock as tick). Returns frameAt's result. */
export function drawScene(ctx, state, t) {
  if (!state.rig) {
    ctx.fillStyle = '#1d2733'; ctx.fillRect(0, 0, viewSize(ctx).W, viewSize(ctx).H);
    return null;
  }
  const f = frameAt(state, t);
  if (state.cfg.mode === 'drill') return drawDrillScene(ctx, state, f, t);
  const defense = state.cfg.mode === 'defense';
  if (f.coachLunge) f.coachShift = coachLungeShift(state, f);
  const base = {
    rig: state.rig, coachRig: state.coachRig, distances: state.distances,
    d: defense ? f.d : state.d, coachPose: f.coachPose,
  };
  let tipPx;
  if (state.cfg.view === 'pov') {
    // Same motion as the side view: the player's front toe (pose + eased contact shift) sets
    // the gap to the coach, the tip sets the straight blade's reach; while the side view pins
    // the tip on the target, the first-person blade bends on it too.
    const { rig } = state;
    const L = sideLayout({ ...base, pose: f.pose, hit: f.hit, progress: f.progress, coachShift: f.coachShift });
    const toeX = f.pose.fA[0] + (rig.guardToeX - rig.keyframes.guard.fA[0]) + L.playerX;
    const out = drawPov(ctx, {
      ...base, showBands: state.cfg.bands, coachShift: f.coachShift, centerLine: centerLine(state, f),
      gap: rig.guardToeX + rig.toRig(base.d) - toeX,
      reach: f.pose.tip[0] + L.playerX - toeX,
      hit: L.tipOverride ? f.hit : null, markTip: !!f.measuring,
    });
    tipPx = out.tipPx;
    // the words follow the judging (the same rule as choosing 1), not the drawn pixels
    if (f.measuring?.holding) f.measureCue = judgeAttack('ext', base.d, state.distances).result === 'short' ? '안 닿아' : '익스텐션으로 닿아!';
  } else {
    // defense: the player stands playerX (completed steps, rig cm) from the start; draw in his frame
    const v = sessionView(ctx, state);
    const view = f.playerX ? { ...v, OX: v.OX + f.playerX * v.S } : v;
    const out = drawSide(ctx, {
      ...base, view, showBands: state.cfg.bands,
      pose: f.pose, hit: f.hit, progress: f.progress, coachShift: f.coachShift,
      guide: distanceGuide(state, t),
    });
    tipPx = out.tipPx;
  }
  if (f.red && f.progress === 1) hitFx(ctx, tipPx, f.contactAge); // touch only, while the tip is pinned
  drawLamps(ctx, { red: f.red, green: !!f.green, nickname: state.nickname });
  if (f.banner) drawBanner(ctx, f.banner);
  else if (state.phase === 'ready' && state.readyAt !== null && t - state.readyAt < READY_MS) drawCue(ctx, '준비…');
  else if (f.measureCue) drawCue(ctx, f.measureCue);
  else if (state.phase === 'decide') {
    const hint = defense ? defenseHint(state, t) : null;
    if (hint) drawBanner(ctx, hint);
    else drawCue(ctx, defense ? '들어오면 공격!' : '어떤 기술?');
  }
  drawRoundAndTimer(ctx, state, t);
  return f;
}
