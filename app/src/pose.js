// Ideal pose model: fixed bone lengths + ideal joint angles -> joint positions (cm).
// Ported from the pose-spike-v4 prototype. Local frame faces +x, ground is y=0,
// and the guard front ankle is at x=0.
// Preset hip/feet coordinates are in reference units (the prototype's 175 cm fencer)
// and are scaled by body.height/175 inside pose(). Angles are never scaled.

const REF_HEIGHT = 175;
const rad = (d) => (d * Math.PI) / 180;
const dir = (a, l) => [Math.cos(rad(a)) * l, Math.sin(rad(a)) * l];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];

/** 2-bone IK: knee position for a hip and ankle, knee bending toward +x. */
export function ik(hip, ankle, body) {
  const { thigh: T, shin: S } = body;
  const dx = ankle[0] - hip[0], dy = ankle[1] - hip[1];
  const d = Math.min(Math.hypot(dx, dy), T + S - 0.01);
  const a = Math.acos((T * T + d * d - S * S) / (2 * T * d)), base = Math.atan2(dy, dx);
  const k1 = [hip[0] + Math.cos(base + a) * T, hip[1] + Math.sin(base + a) * T];
  const k2 = [hip[0] + Math.cos(base - a) * T, hip[1] + Math.sin(base - a) * T];
  return k1[0] > k2[0] ? k1 : k2;
}

/**
 * q: {hip, fA, bA} in reference units; lean (deg forward); weapon arm ua (upper-arm angle),
 * elbow (interior angle), bl (blade angle); back arm bua, bfa.
 */
export function pose(q, body, bladeLen) {
  const k = body.height / REF_HEIGHT;
  const sc = (p) => [(p[0] - GUARD.fA[0]) * k, p[1] * k];
  const hip = sc(q.hip), fA = sc(q.fA), bA = sc(q.bA), up = 90 - q.lean;
  const neck = add(hip, dir(up, body.torso)), head = add(neck, dir(up, body.neckHead));
  const sh = add(neck, dir(up + 180, body.shoulderDrop));
  const fS = add(sh, [3 * k, 0]), bS = add(sh, [-4 * k, 0]);
  const fE = add(fS, dir(q.ua, body.upper)), fH = add(fE, dir(q.ua + (180 - q.elbow), body.fore));
  const tip = add(fH, dir(q.bl, bladeLen));
  const bE = add(bS, dir(q.bua, body.upper * 0.95)), bH = add(bE, dir(q.bfa, body.fore * 0.95));
  return { hip, neck, head, fK: ik(hip, fA, body), fA, bK: ik(hip, bA, body), bA, fS, fE, fH, tip, bS, bE, bH };
}

// IDEAL ANGLES (prototype presets, reference units)
// guard: stance ~72, both knees ~125deg, torso upright, elbow ~118deg
// extension: arm straight (178deg) at shoulder height BEFORE the feet move
// lunge: front shin vertical, front knee 95deg, back leg 175deg, torso lean 8deg
const GUARD = { hip: [0, 78], fA: [36, 8], bA: [-36, 8], lean: 0, ua: -58, elbow: 118, bl: 6, bua: 150, bfa: 95 };
const EXT = { ...GUARD, ua: -4, elbow: 178, bl: -3 };
const LUNGE_ARMS = { lean: 8, ua: -6, elbow: 178, bl: -4, bua: 200, bfa: 198 };
const LUNGE_BACK_ANKLE = [-36, 6];
const LUNGE_FRONT_KNEE = 95;
const LUNGE_BACK_KNEE = 175;
// Advance, front foot first: "lift" = toes up, front foot part-way forward (prototype stepUp
// ratios from its 26-unit step: hip 8, front foot 14 forward and 7 up); "up" = front foot has
// travelled the full step and landed, back foot still in place, hip level and centred.
// "down" = back foot has caught up (guard shifted by the step).
const LIFT_HIP = 8 / 26, LIFT_FOOT = 14 / 26, LIFT_HEIGHT = 7;
const BLADE_MIN = 70, BLADE_MAX = 90;
// Straightest knees allowed in the advNUp frame (front foot landed, back foot not yet moved).
const STEP_KNEE_MAX = 145;

export const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

export function lerpPose(a, b, t) {
  const o = {};
  for (const key in a) o[key] = [a[key][0] + (b[key][0] - a[key][0]) * t, a[key][1] + (b[key][1] - a[key][1]) * t];
  return o;
}

function shift(p, dx) {
  const o = {};
  for (const key in p) o[key] = [p[key][0] + dx, p[key][1]];
  return o;
}

function jointAngle(a, b, c) {
  const v1 = [a[0] - b[0], a[1] - b[1]], v2 = [c[0] - b[0], c[1] - b[1]];
  const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2));
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
}

/** Bisection for an increasing f: x in [lo, hi] with f(x) = target. */
function bisect(f, target, lo, hi) {
  for (let i = 0; i < 60; i++) {
    const m = (lo + hi) / 2;
    if (f(m) < target) lo = m; else hi = m;
  }
  return (lo + hi) / 2;
}

/** Lunge q for a front-foot travel in cm: shin vertical, front knee 95deg, back foot fixed. */
function lungeQ(body, travelCm) {
  const k = body.height / REF_HEIGHT;
  const fA = [GUARD.fA[0] + travelCm / k, GUARD.fA[1]];
  const knee = [fA[0], fA[1] + body.shin / k];
  const hip = add(knee, dir(270 - LUNGE_FRONT_KNEE, body.thigh / k));
  return { ...LUNGE_ARMS, hip, fA, bA: LUNGE_BACK_ANKLE };
}

function stepLiftQ(body, stepCm) {
  const s = stepCm / (body.height / REF_HEIGHT);
  return { ...GUARD, hip: [GUARD.hip[0] + s * LIFT_HIP, GUARD.hip[1]], fA: [GUARD.fA[0] + s * LIFT_FOOT, GUARD.fA[1] + LIFT_HEIGHT] };
}

function stepLandQ(body, stepCm) {
  const s = stepCm / (body.height / REF_HEIGHT);
  return { ...GUARD, hip: [GUARD.hip[0] + s / 2, GUARD.hip[1]], fA: [GUARD.fA[0] + s, GUARD.fA[1]] };
}

/**
 * Largest advance step (cm) for which the advNUp frame (front foot landed, back foot fixed,
 * hip level and centred) has both knees at STEP_KNEE_MAX. Longer measured steps are capped.
 */
function maxStep(body) {
  const k = body.height / REF_HEIGHT;
  const { thigh: T, shin: S } = body;
  const legSpan = Math.sqrt(T * T + S * S - 2 * T * S * Math.cos(rad(STEP_KNEE_MAX)));
  const drop = (GUARD.hip[1] - GUARD.fA[1]) * k;
  const stance = (GUARD.fA[0] - GUARD.bA[0]) * k;
  return 2 * Math.sqrt(legSpan * legSpan - drop * drop) - stance;
}

const guardToeX = (body) => body.footLen * 0.6;
const END_POSE = { ext: 'ext', lunge: 'lunge', adv1: 'adv1Lunge', adv2: 'adv2Lunge' };
const ACTIONS = ['ext', 'lunge', 'adv1', 'adv2'];

function checkAction(action) {
  if (!ACTIONS.includes(action)) throw new Error(`unknown action: ${action}`);
}

/** Tip x at the end of the action minus the guard front-toe x (rig cm). */
export function reach(rig, action) {
  checkAction(action);
  return rig.keyframes[END_POSE[action]].tip[0] - rig.guardToeX;
}

function makeToRig(distances, reaches) {
  const xs = ACTIONS.map((a) => distances[a]), ys = ACTIONS.map((a) => reaches[a]);
  return (d) => {
    if (d <= xs[0]) return ys[0] + (d - xs[0]);
    for (let i = 1; i < xs.length; i++) {
      if (d <= xs[i]) return ys[i - 1] + ((d - xs[i - 1]) * (ys[i] - ys[i - 1])) / (xs[i] - xs[i - 1]);
    }
    return ys[ys.length - 1] + (d - xs[xs.length - 1]);
  };
}

/**
 * Solve the rig for a body and measured distances (ruling R3: posture wins).
 * bladeLen: reach('ext') toward distances.ext, clamped to 70-90.
 * lungeTravel: anatomy-determined (back knee 175deg). toRig maps measured cm -> rig cm.
 */
export function solveRig(body, distances) {
  const ds = ACTIONS.map((a) => distances[a]);
  if (!ds.every((d, i) => Number.isFinite(d) && (i === 0 || d > ds[i - 1]))) {
    throw new Error(`distances must be strictly increasing ext < lunge < adv1 < adv2, got ${ds.join(', ')}`);
  }
  const toeX = guardToeX(body);
  const extReach = (bl) => pose(EXT, body, bl).tip[0] - toeX;
  let bladeLen;
  if (extReach(BLADE_MAX) <= distances.ext) bladeLen = BLADE_MAX;
  else if (extReach(BLADE_MIN) >= distances.ext) bladeLen = BLADE_MIN;
  else bladeLen = bisect(extReach, distances.ext, BLADE_MIN, BLADE_MAX);

  const backKneeAt = (t) => {
    const p = pose(lungeQ(body, t), body, bladeLen);
    return jointAngle(p.hip, p.bK, p.bA);
  };
  const lungeTravel = bisect(backKneeAt, LUNGE_BACK_KNEE, 0, body.thigh + body.shin);

  const stepCap = maxStep(body);
  const step1 = Math.min(distances.adv1 - distances.lunge, stepCap);
  const step2 = Math.min(distances.adv2 - distances.adv1, stepCap);
  const P = (q) => pose(q, body, bladeLen);
  const guard = P(GUARD), ext = P(EXT), lunge = P(lungeQ(body, lungeTravel));
  const keyframes = {
    guard, ext, lunge,
    adv1Lift: P(stepLiftQ(body, step1)),
    adv1Up: P(stepLandQ(body, step1)),
    adv1Down: shift(guard, step1),
    adv1Ext: shift(ext, step1),
    adv1Lunge: shift(lunge, step1),
    adv2Lift: shift(P(stepLiftQ(body, step2)), step1),
    adv2Up: shift(P(stepLandQ(body, step2)), step1),
    adv2Down: shift(guard, step1 + step2),
    adv2Ext: shift(ext, step1 + step2),
    adv2Lunge: shift(lunge, step1 + step2),
  };

  const rig = { bladeLen, lungeTravel, step1, step2, guardToeX: toeX, keyframes };
  rig.reaches = Object.fromEntries(ACTIONS.map((a) => [a, reach(rig, a)]));
  rig.toRig = makeToRig(distances, rig.reaches);
  return rig;
}

const HOLD = 600, RECOVERY = 450, EXT_MS = 280, LUNGE_MS = 260, LIFT_MS = 90, LAND_MS = 90, STEP_DOWN_MS = 160;

/** Phases of an action: each entry eases from the previous pose into `pose` over `ms`, starting from guard. */
export function actionTimeline(rig, action) {
  checkAction(action);
  if (action === 'ext') return [{ pose: 'ext', ms: EXT_MS }, { pose: 'ext', ms: HOLD }, { pose: 'guard', ms: RECOVERY }];
  if (action === 'lunge') {
    return [{ pose: 'ext', ms: EXT_MS }, { pose: 'lunge', ms: LUNGE_MS }, { pose: 'lunge', ms: HOLD }, { pose: 'guard', ms: RECOVERY }];
  }
  const n = action === 'adv1' ? 1 : 2;
  const steps = [];
  for (let i = 1; i <= n; i++) {
    steps.push({ pose: `adv${i}Lift`, ms: LIFT_MS }, { pose: `adv${i}Up`, ms: LAND_MS }, { pose: `adv${i}Down`, ms: STEP_DOWN_MS });
  }
  return [
    ...steps,
    { pose: `adv${n}Ext`, ms: EXT_MS },
    { pose: `adv${n}Lunge`, ms: LUNGE_MS },
    { pose: `adv${n}Lunge`, ms: HOLD },
    { pose: `adv${n}Down`, ms: RECOVERY },
  ];
}
