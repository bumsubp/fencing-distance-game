// Attack judging: which action is correct at distance d, and how a choice resolves.
// All distances are measured cm: {ext, lunge, adv1, adv2}.

export const ACTIONS = ['ext', 'lunge', 'adv1', 'adv2'];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Distance band [lo, hi) per action; boundaries are midpoints between adjacent distances. */
export function bands(distances) {
  const ds = ACTIONS.map((a) => distances[a]);
  const edges = [ds[0] - (ds[1] - ds[0]) / 2];
  for (let i = 0; i < ds.length - 1; i++) edges.push((ds[i] + ds[i + 1]) / 2);
  edges.push(ds[3] + (ds[3] - ds[2]) / 2);
  return ACTIONS.map((action, i) => ({ action, lo: edges[i], hi: edges[i + 1] }));
}

/** The action whose band contains d, or null if d is outside every band. */
export function correctAction(d, distances) {
  const hit = bands(distances).find((b) => d >= b.lo && d < b.hi);
  return hit ? hit.action : null;
}

/** Resolve an attack choice at distance d. overlapVis is the tip penetration (cm) to render. */
export function judgeAttack(choice, d, distances) {
  const correct = correctAction(d, distances);
  const ci = ACTIONS.indexOf(choice);
  const ri = ACTIONS.indexOf(correct);
  const reach = distances[choice];
  if (ci < ri) {
    const missCm = d - reach;
    return { result: 'short', missCm, overlapVis: -missCm };
  }
  if (ci > ri) {
    return { result: 'jam', missCm: 0, overlapVis: clamp(reach - d, 15, 30) };
  }
  return { result: 'touch', missCm: 0, overlapVis: clamp(6 + (reach - d) * 0.5, 3, 12) };
}

// ---- Defense judging (measured cm; see coach.js for the coordinate convention) ----

/** Defense lunge launch-to-contact (ms): judgeDefense's default lungeMs and the defense lunge animation. */
export const LUNGE_MS = 260;
const LATE_GRACE_MS = 150;
const IDEAL_SEARCH_PAD_MS = 400;

const defenseTol = (distances) => (distances.adv1 - distances.lunge) / 2;
/** The largest measured gap at which the coach's lunge reaches: lunge + tol. */
export const coachReach = (distances) => distances.lunge + defenseTol(distances);

/** Gap at arrival for a lunge launched at launchT. */
function arrivalGap(launchT, playerToeX, script, lungeMs) {
  return script.coachX(launchT + lungeMs) - playerToeX(launchT);
}

/**
 * Ideal launch time: the gap at arrival equals max(lunge, finalGap + 0.5), where finalGap
 * is the gap once the coach's step is done. Bisection over [t0-400, t0+stepMs+400].
 * For a player who stays put after the coach's repositioning has settled (it ends at least
 * SETTLE_MS = 900 before t0, so before the window opens) the gap is above target at the left
 * end (coach still drifting at >= adv1 - 0.6 tol plus his offset) and equals finalGap < target
 * at the right end, so a root exists.
 */
export function idealLaunchT(args) {
  return idealSearch(args).t;
}

/**
 * True when idealLaunchT found a real root; false when it clamped to the search window
 * (e.g. the player moved), so deltaMs against it is only approximate.
 */
export function idealBracketed(args) {
  return idealSearch(args).bracketed;
}

function idealSearch({ playerToeX, script, distances, lungeMs = LUNGE_MS }) {
  const { t0, stepMs } = script;
  let lo = t0 - IDEAL_SEARCH_PAD_MS;
  let hi = t0 + stepMs + IDEAL_SEARCH_PAD_MS;
  const finalGap = script.coachX(hi + lungeMs) - playerToeX(hi);
  const target = Math.max(distances.lunge, finalGap + 0.5);
  const f = (t) => arrivalGap(t, playerToeX, script, lungeMs) - target;
  if (f(lo) <= 0) return { t: lo, bracketed: false }; // no bracket (player moved): clamp to the search window
  if (f(hi) >= 0) return { t: hi, bracketed: false };
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) lo = mid;
    else hi = mid;
  }
  return { t: (lo + hi) / 2, bracketed: true };
}

/**
 * Resolve a defensive lunge. launchT == null means the player never launched: coach scores.
 * Order: past the late cutoff -> late; arrival before t0 (before the coach's attack step, e.g.
 * into his repositioning) -> early; gap > lunge + tol -> early; gap < lunge - tol -> late;
 * otherwise ontime. deltaMs = launchT - idealT (negative = early).
 * Callers may also pass `rig`; it is not needed because all inputs are measured cm.
 */
export function judgeDefense({ launchT, playerToeX, script, distances, lungeMs = LUNGE_MS }) {
  if (launchT == null) return { result: 'coachScores', deltaMs: null };
  const tol = defenseTol(distances);
  const gap = arrivalGap(launchT, playerToeX, script, lungeMs);
  const deltaMs = launchT - idealLaunchT({ playerToeX, script, distances, lungeMs });
  let result;
  if (launchT > script.t0 + script.stepMs + LATE_GRACE_MS) result = 'late';
  else if (launchT + lungeMs < script.t0 || gap > distances.lunge + tol) result = 'early';
  else if (gap < distances.lunge - tol) result = 'late';
  else result = 'ontime';
  return { result, deltaMs };
}

/**
 * True when the gap is within lunge + tol while the coach is idle (before t0): from there a
 * launch would land without waiting for his step, so he attacks first.
 */
export function coachAttacks(gap, distances) {
  return gap <= coachReach(distances);
}
