import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scaleBody } from '../app/src/body.js';
import { solveRig, reach, actionTimeline, lerpPose, ease } from '../app/src/pose.js';

const DIST = { ext: 115, lunge: 172, adv1: 200, adv2: 228 };
const ACTIONS = ['ext', 'lunge', 'adv1', 'adv2'];

const deg = (r) => (r * 180) / Math.PI;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function angle(a, b, c) {
  const v1 = [a[0] - b[0], a[1] - b[1]], v2 = [c[0] - b[0], c[1] - b[1]];
  const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2));
  return deg(Math.acos(Math.max(-1, Math.min(1, cos))));
}
const frontKnee = (p) => angle(p.hip, p.fK, p.fA);
const backKnee = (p) => angle(p.hip, p.bK, p.bA);
const elbow = (p) => angle(p.fS, p.fE, p.fH);
const shinTilt = (p) => deg(Math.abs(Math.atan2(p.fK[0] - p.fA[0], p.fK[1] - p.fA[1])));
const lean = (p) => deg(Math.atan2(p.neck[0] - p.hip[0], p.neck[1] - p.hip[1]));
const inRange = (v, lo, hi, msg) => assert.ok(v >= lo && v <= hi, `${msg}: ${v.toFixed(2)} not in [${lo}, ${hi}]`);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);

for (const height of [121, 175]) {
  const body = scaleBody(height);
  const rig = solveRig(body, DIST);
  const K = rig.keyframes;

  test(`[${height}] boneLengthsConstant`, () => {
    for (const [name, p] of Object.entries(K)) {
      near(dist(p.hip, p.fK), body.thigh, 0.01, `${name} front thigh`);
      near(dist(p.fK, p.fA), body.shin, 0.01, `${name} front shin`);
      near(dist(p.hip, p.bK), body.thigh, 0.01, `${name} back thigh`);
      near(dist(p.bK, p.bA), body.shin, 0.01, `${name} back shin`);
      near(dist(p.fS, p.fE), body.upper, 0.01, `${name} upper arm`);
      near(dist(p.fE, p.fH), body.fore, 0.01, `${name} forearm`);
    }
  });

  test(`[${height}] guardAngles`, () => {
    inRange(frontKnee(K.guard), 120, 130, 'front knee');
    inRange(backKnee(K.guard), 120, 130, 'back knee');
    inRange(elbow(K.guard), 113, 123, 'elbow');
  });

  test(`[${height}] extElbow`, () => {
    assert.ok(elbow(K.ext) >= 175, `elbow ${elbow(K.ext)}`);
    assert.deepEqual(K.ext.fA, K.guard.fA);
    assert.deepEqual(K.ext.bA, K.guard.bA);
  });

  test(`[${height}] lungeAngles`, () => {
    for (const name of ['lunge', 'adv1Lunge', 'adv2Lunge']) {
      const p = K[name];
      inRange(frontKnee(p), 90, 100, `${name} front knee`);
      assert.ok(shinTilt(p) <= 3, `${name} shin tilt ${shinTilt(p)}`);
      assert.ok(backKnee(p) >= 170, `${name} back knee ${backKnee(p)}`);
      assert.ok(elbow(p) >= 175, `${name} elbow ${elbow(p)}`);
      assert.ok(lean(p) <= 8 + 1e-9, `${name} lean ${lean(p)}`);
    }
    near(backKnee(K.lunge), 175, 0.1, 'solved back knee');
  });

  test(`[${height}] advanceHipLevel`, () => {
    for (const name of ['adv1Lift', 'adv1Up', 'adv1Down', 'adv2Lift', 'adv2Up', 'adv2Down']) {
      near(K[name].hip[1], K.guard.hip[1], 1, `${name} hip y`);
    }
  });

  test(`[${height}] frame origin: guard front ankle at x=0`, () => {
    assert.equal(K.guard.fA[0], 0);
    near(rig.guardToeX, body.footLen * 0.6, 1e-12, 'guardToeX');
  });

  test(`[${height}] advanceFootworkOrder: front foot lands, then back foot follows`, () => {
    const steps = [['adv1', K.guard, rig.step1], ['adv2', K.adv1Down, rig.step2]];
    for (const [n, start, step] of steps) {
      for (const f of [`${n}Lift`, `${n}Up`]) assert.equal(K[f].bA[0], start.bA[0], `${f} back foot x fixed`);
      near(K[`${n}Up`].fA[0], start.fA[0] + step, 1e-9, `${n}Up front foot at final step x`);
      near(K[`${n}Up`].fA[1], start.fA[1], 1e-9, `${n}Up front foot landed`);
      assert.ok(K[`${n}Lift`].fA[1] > start.fA[1], `${n}Lift front toe lifted`);
      near(K[`${n}Down`].bA[0], start.bA[0] + step, 1e-9, `${n}Down back foot caught up`);
      near(K[`${n}Down`].fA[0], K[`${n}Up`].fA[0], 1e-9, `${n}Down front foot stays`);
    }
  });

  test(`[${height}] reach mapping (ruling R3)`, () => {
    for (const a of ACTIONS) {
      near(rig.reaches[a], reach(rig, a), 1e-9, `reaches.${a}`);
      near(rig.toRig(DIST[a]), reach(rig, a), 1, `toRig(${a})`);
    }
    for (let i = 1; i < ACTIONS.length; i++) {
      assert.ok(rig.reaches[ACTIONS[i]] > rig.reaches[ACTIONS[i - 1]], `reaches increase at ${ACTIONS[i]}`);
    }
    near(reach(rig, 'adv1') - reach(rig, 'lunge'), rig.step1, 1, 'adv1 - lunge = step1');
    near(reach(rig, 'adv2') - reach(rig, 'adv1'), rig.step2, 1, 'adv2 - adv1 = step2');
    let prev = -Infinity;
    for (let d = 50; d <= 300; d += 0.5) {
      const r = rig.toRig(d);
      assert.ok(r > prev, `toRig not monotonic at ${d}`);
      prev = r;
    }
    near(rig.toRig(DIST.adv2 + 10), rig.reaches.adv2 + 10, 1e-9, 'slope 1 beyond adv2');
    near(rig.toRig(DIST.ext - 10), rig.reaches.ext - 10, 1e-9, 'slope 1 below ext');
  });

  test(`[${height}] rig is serializable apart from toRig`, () => {
    const copy = JSON.parse(JSON.stringify(rig));
    assert.deepEqual(Object.keys(copy).sort(), ['bladeLen', 'guardToeX', 'keyframes', 'lungeTravel', 'reaches', 'step1', 'step2']);
    assert.deepEqual(copy.keyframes, K);
    for (const a of ACTIONS) near(reach(copy, a), rig.reaches[a], 1e-9, `reach on copy ${a}`);
  });
}

test('rig steps never exceed the measured step', () => {
  for (const h of [121, 175]) {
    const rig = solveRig(scaleBody(h), DIST);
    assert.ok(rig.step1 <= DIST.adv1 - DIST.lunge, `[${h}] step1 ${rig.step1}`);
    assert.ok(rig.step2 <= DIST.adv2 - DIST.adv1, `[${h}] step2 ${rig.step2}`);
  }
  const short = solveRig(scaleBody(121), { ...DIST, adv1: 185, adv2: 200 });
  assert.equal(short.step1, 13);
  assert.equal(short.step2, 15);
});

test('[175] measured 22 cm step is not capped', () => {
  const rig = solveRig(scaleBody(175), { ...DIST, adv1: 194, adv2: 216 });
  assert.equal(rig.step1, 22);
  assert.equal(rig.step2, 22);
});

test('[121] 28 cm step is capped so advNUp knees stay 140-146deg', () => {
  const rig = solveRig(scaleBody(121), DIST);
  assert.ok(rig.step1 < 28, `step1 ${rig.step1}`);
  assert.ok(rig.step2 < 28, `step2 ${rig.step2}`);
  for (const f of ['adv1Up', 'adv2Up']) {
    inRange(frontKnee(rig.keyframes[f]), 140, 146, `${f} front knee`);
    inRange(backKnee(rig.keyframes[f]), 140, 146, `${f} back knee`);
  }
});

test('bladeClamp', () => {
  assert.equal(solveRig(scaleBody(121), { ext: 300, lunge: 310, adv1: 320, adv2: 330 }).bladeLen, 90);
  assert.equal(solveRig(scaleBody(121), { ...DIST, ext: 10 }).bladeLen, 70);
});

test('bladeLen hits distances.ext when reachable', () => {
  const body = scaleBody(121);
  const r70 = solveRig(body, { ...DIST, ext: 10 }).reaches.ext;
  const target = r70 + 5;
  const rig = solveRig(body, { ...DIST, ext: target });
  near(rig.reaches.ext, target, 0.01, 'ext reach');
  assert.ok(rig.bladeLen > 70 && rig.bladeLen < 90);
});

test('solveRig rejects distances that are not strictly increasing', () => {
  assert.throws(() => solveRig(scaleBody(121), { ...DIST, ext: 300 }), /strictly increasing/);
  assert.throws(() => solveRig(scaleBody(121), { ...DIST, adv1: 172 }), /strictly increasing/);
  assert.throws(() => solveRig(scaleBody(121), { ext: 115, lunge: 172, adv1: 200 }), /strictly increasing/);
});

test('unknown action names throw', () => {
  const rig = solveRig(scaleBody(121), DIST);
  assert.throws(() => reach(rig, 'fleche'), /unknown action/);
  assert.throws(() => actionTimeline(rig, 'fleche'), /unknown action/);
});

test('actionTimeline uses known keyframes and the phase durations', () => {
  const rig = solveRig(scaleBody(121), DIST);
  const tl = (a) => actionTimeline(rig, a).map((s) => [s.pose, s.ms]);
  assert.deepEqual(tl('ext'), [['ext', 280], ['ext', 600], ['guard', 450]]);
  assert.deepEqual(tl('lunge'), [['ext', 280], ['lunge', 260], ['lunge', 600], ['guard', 450]]);
  assert.deepEqual(tl('adv1'), [['adv1Lift', 90], ['adv1Up', 90], ['adv1Down', 160], ['adv1Ext', 280], ['adv1Lunge', 260], ['adv1Lunge', 600], ['adv1Down', 450]]);
  assert.deepEqual(tl('adv2'), [['adv1Lift', 90], ['adv1Up', 90], ['adv1Down', 160], ['adv2Lift', 90], ['adv2Up', 90], ['adv2Down', 160], ['adv2Ext', 280], ['adv2Lunge', 260], ['adv2Lunge', 600], ['adv2Down', 450]]);
  for (const a of ACTIONS) for (const s of actionTimeline(rig, a)) assert.ok(rig.keyframes[s.pose], s.pose);
});

test('lerpPose and ease', () => {
  assert.equal(ease(0), 0);
  assert.equal(ease(0.5), 0.5);
  assert.equal(ease(1), 1);
  assert.deepEqual(lerpPose({ a: [0, 0] }, { a: [10, 20] }, 0.25), { a: [2.5, 5] });
});
