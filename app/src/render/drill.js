// First-person drill view: maps a drill frame (game.js frameAt) onto drawPov's options and adds the
// blade-clash flash. drillPovArgs is pure so tests can read the aim, guard and gap directly.

import { drawPov } from './pov.js';
import { ease, lerpPose } from '../pose.js';
import { COVERS } from '../drills.js';

export const CIRCLE_MS = 180;     // circleSixte traces its circle this long, then sits at sixte
const SETTLE_MS = 150;            // the gap jump after a parry (lunge stopped partway) eases over this
const MOVE_MS = 80;               // guard glides from rest to the parry position
const CLASH_MS = 200;
const CIRCLE_R = 5;               // cm: a ~10 cm circle
const REST = [40, 70], QUARTE = [8, 74], SIXTE = [52, 74];
const GUARD_OF = { quarte: QUARTE, sixte: SIXTE, circleSixte: SIXTE };
const AIMS = { inside: [-14, 95, 10], outside: [32, 100, 10] };
const WIDE = { inside: [-75, 95, 10], outside: [95, 100, 10] }; // knocked off to the far side: misses the chest
const PUSHED_X = 24;              // cm the player's blade is knocked aside by a coach parry

const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const cl01 = (x) => Math.max(0, Math.min(1, x));

/** Where the coach's lunge stands for the gap and pose: 0 = en garde, 1 = fully lunged. */
function lungeK(f) {
  if (f.coachAct === 'riposte' || f.parriedByCoach) return 1;
  if (f.deflected) return f.coachK + (1 - f.coachK) * ease(cl01((f.parryAge ?? SETTLE_MS) / SETTLE_MS));
  return f.coachK;
}

function guardAt(f) {
  if (!f.parry || f.parryAge == null) return REST;
  const target = GUARD_OF[f.parry];
  let g = target;
  if (f.parry === 'circleSixte' && f.parryAge < CIRCLE_MS) {
    const a = (2 * Math.PI * f.parryAge) / CIRCLE_MS;
    g = [target[0] + CIRCLE_R * (Math.cos(a) - 1), target[1] + CIRCLE_R * Math.sin(a)];
  }
  g = mix(REST, g, ease(cl01(f.parryAge / MOVE_MS)));
  g = mix(g, REST, ease(cl01(f.riposteK)));
  if (f.parriedByCoach) {
    const dir = COVERS[f.parry] === 'inside' ? -1 : 1;
    g = [g[0] + dir * PUSHED_X * ease(cl01((f.clashAge ?? 100) / 100)), g[1] + 6];
  }
  return g;
}

export function drillPovArgs(state, f) {
  const { rig, coachRig, distances } = state;
  const k = lungeK(f);
  const base = AIMS[f.coachLine];
  let coachAim;
  if (!base) coachAim = undefined;
  else if (f.deflected || f.parriedByCoach) {
    const w = f.deflected && f.parryAge != null ? ease(cl01(f.parryAge / 120)) : 1;
    coachAim = mix(base, WIDE[f.coachLine], w);
  } else coachAim = base;
  return {
    rig, coachRig, distances,
    d: distances.adv1 - k * (distances.adv1 - distances.ext),
    coachPose: lerpPose(coachRig.keyframes.guard, coachRig.keyframes.lunge, ease(k)),
    coachAim,
    guard: guardAt(f),
    reach: (0.8 + 0.2 * f.riposteK) * rig.reaches.ext,
    hit: f.red && !f.parriedByCoach ? { result: 'touch', overlapVis: 8 } : null,
  };
}

function clashFlash(ctx, [x, y], age) {
  const u = age / CLASH_MS;
  ctx.save();
  ctx.globalAlpha = 1 - u;
  ctx.strokeStyle = '#ffd24a'; ctx.fillStyle = '#fff3b0'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  const r0 = 8 + 10 * u, r1 = 22 + 26 * u;
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI / 4) * i;
    ctx.beginPath(); ctx.moveTo(x + r0 * Math.cos(a), y + r0 * Math.sin(a)); ctx.lineTo(x + r1 * Math.cos(a), y + r1 * Math.sin(a)); ctx.stroke();
  }
  ctx.beginPath(); ctx.arc(x, y, 9 * (1 - u) + 3, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

/** Draw the drill's first-person frame. Returns {tipPx} (the player's blade tip). */
export function drawDrill(ctx, state, f) {
  const out = drawPov(ctx, drillPovArgs(state, f));
  if (f.clashAge != null && f.clashAge >= 0 && f.clashAge < CLASH_MS) {
    // on the child's blade, most of the way from the guard to her tip, where the blades meet
    const [ax, ay] = out.tipPx, [gx, gy] = out.guardPx ?? out.tipPx;
    clashFlash(ctx, [gx + (ax - gx) * 0.8, gy + (ay - gy) * 0.8], f.clashAge);
  }
  return { tipPx: out.tipPx };
}
