// Coach behavior: seeded randomness, attack distances, and defense scripts.
// All distances are measured cm: {ext, lunge, adv1, adv2}.
//
// Coordinate convention (defense): world x in measured cm along the piste,
// increasing toward the coach. The player's front toe starts at x = 0.
// coachX(t) is the coach's target-surface x, so the gap the judge uses is
// coachX(t) - playerToeX(t). Rendering converts to rig cm later (rig.toRig).

import { bands } from './judge.js';
import { ease } from './pose.js';

const MARGIN_CM = 4;
const DRIFT_PERIOD_MS = 1400;
const DRIFT_AMP_FRAC = 0.6; // of tol
const T0_MIN_MS = 1500;
const T0_MAX_MS = 4000; // t0 = max(T0_MIN_MS, last repositioning end + SETTLE_MS) + up to (T0_MAX_MS - T0_MIN_MS)
/** The coach's last repositioning step ends at least this long before t0. */
export const SETTLE_MS = 900;
const REPOS_FIRST_MS = [500, 1200]; // first repositioning step starts in this range
const REPOS_GAP_MS = [600, 1200]; // pause between the first step's end and the second step
const REPOS_ODDS_L4 = [0.4, 0.35]; // P(0 steps), P(1 step); the rest is 2 steps
const REPOS_ODDS_L5 = [0.25, 0.35];

/** mulberry32: deterministic PRNG returning floats in [0, 1). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Uniform band, then uniform d inside it, keeping MARGIN_CM from both edges. */
export function pickAttackDistance(rand, distances) {
  const b = bands(distances);
  const band = b[Math.min(b.length - 1, Math.floor(rand() * b.length))];
  const lo = band.lo + MARGIN_CM;
  const hi = band.hi - MARGIN_CM;
  return lo + rand() * (hi - lo);
}

/**
 * Defense round script. Before t0 the coach drifts (sine) around x = adv1, so the
 * stationary player's gap sits one step outside lunge distance. He may also reposition
 * 0-2 times before t0 (each a step of stepLen over stepMs, eased): back, or back then
 * forward, so measured from the player's start his offset stays in [0, stepLen] and a player
 * who never moves is never brought closer than adv1 by his repositioning. The last
 * repositioning ends at least SETTLE_MS before t0. At t0 he advances stepLen over stepMs
 * (eased), then holds still.
 * steps: [{s, dir}] repositioning starts (dir +1 = back, away from the player; -1 = forward).
 * offsetAt(t): the repositioning offset at t (0 or stepLen once settled).
 * Every script draws the same number of random values, so a seed always gives the same rounds.
 */
export function defenseScript(rand, distances, level) {
  const tol = (distances.adv1 - distances.lunge) / 2;
  const center = distances.adv1;
  const amp = DRIFT_AMP_FRAC * tol;
  const phase = rand() * 2 * Math.PI;
  const u = rand();
  const pick = rand(), a = rand(), b = rand();
  const stepLen = distances.adv1 - distances.lunge;
  const stepMs = level >= 5 ? 300 : 380;

  const [p0, p1] = level >= 5 ? REPOS_ODDS_L5 : REPOS_ODDS_L4;
  const n = pick < p0 ? 0 : pick < p0 + p1 ? 1 : 2;
  const steps = [];
  if (n >= 1) steps.push({ s: REPOS_FIRST_MS[0] + a * (REPOS_FIRST_MS[1] - REPOS_FIRST_MS[0]), dir: 1 });
  if (n >= 2) steps.push({ s: steps[0].s + stepMs + REPOS_GAP_MS[0] + b * (REPOS_GAP_MS[1] - REPOS_GAP_MS[0]), dir: -1 });
  const lastEnd = steps.length ? steps[steps.length - 1].s + stepMs : 0;
  const t0 = Math.max(T0_MIN_MS, lastEnd + SETTLE_MS) + u * (T0_MAX_MS - T0_MIN_MS);

  const offsetAt = (t) => {
    let o = 0;
    for (const st of steps) o += st.dir * stepLen * ease(Math.min(1, Math.max(0, (t - st.s) / stepMs)));
    return o;
  };
  const drift = (t) => center + amp * Math.sin((2 * Math.PI * t) / DRIFT_PERIOD_MS + phase);
  const x0 = drift(t0) + offsetAt(t0);
  const coachX = (t) => {
    if (t < t0) return drift(t) + offsetAt(t);
    const v = Math.min(1, (t - t0) / stepMs);
    return x0 - stepLen * ease(v);
  };
  return { t0, stepLen, stepMs, coachX, steps, offsetAt };
}
