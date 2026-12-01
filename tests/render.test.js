import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scaleBody } from '../app/src/body.js';
import { solveRig, reach } from '../app/src/pose.js';
import { bands, judgeAttack } from '../app/src/judge.js';
import { DEFAULTS } from '../app/src/store.js';
import { poseAngles, fencerScale } from '../app/src/render/fencer.js';
import { coachDistances, bandRects, guideRects, BAND_COLORS, sideLayout, chordForOverlap, fitView } from '../app/src/render/side.js';
import { flinchCm } from '../app/src/render/fx.js';
import { povScale, drawPov } from '../app/src/render/pov.js';
import { drillPovArgs, drawDrill } from '../app/src/render/drill.js';
import { DRILLS } from '../app/src/drills.js';

const D = DEFAULTS.distances;
const rig = solveRig(scaleBody(121), D);
const coachRig = solveRig(scaleBody(180), coachDistances(D));
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);
// shared Proxy canvas stub: any method is a no-op, create* return gradient-like objects
const stubCtx = () => new Proxy({ canvas: { width: 1040, height: 600 } }, {
  get: (o, k) => (k in o ? o[k] : k.startsWith('create') ? () => ({ addColorStop() {} }) : () => {}),
  set: (o, k, v) => ((o[k] = v), true),
});
const hypot = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

test('coachDistances scales defaults by 180/121 to strictly increasing integers', () => {
  assert.deepEqual(coachDistances(D), { ext: 171, lunge: 256, adv1: 298, adv2: 339 });
  // rounding collisions are pushed apart so solveRig accepts them
  const squeezed = coachDistances({ ext: 100, lunge: 101, adv1: 102, adv2: 103 }, 360);
  assert.deepEqual(squeezed, { ext: 50, lunge: 51, adv1: 52, adv2: 53 });
});

test('bandRects map each judge band through toRig from the player toe, in tape colors', () => {
  const rects = bandRects(rig, D);
  const bs = bands(D);
  assert.deepEqual(rects.map((r) => r.color), BAND_COLORS);
  assert.deepEqual(BAND_COLORS, ['#2e9d5b', '#d6a400', '#e07a1f', '#c8382f']);
  rects.forEach((r, i) => {
    assert.equal(r.action, bs[i].action);
    near(r.x0, rig.guardToeX + rig.toRig(bs[i].lo), 1e-9, 'x0');
    near(r.x1, rig.guardToeX + rig.toRig(bs[i].hi), 1e-9, 'x1');
    if (i > 0) near(r.x0, rects[i - 1].x1, 1e-9, 'contiguous');
  });
  // each action's own reach lands inside its band
  for (const r of rects) assert.ok(rig.guardToeX + reach(rig, r.action) > r.x0 && rig.guardToeX + reach(rig, r.action) < r.x1);
});

test('coach target surface sits at guardToeX + toRig(d)', () => {
  for (const d of [115, 150, 172, 228]) {
    const L = sideLayout({ rig, coachRig, d, pose: rig.keyframes.guard });
    near(L.target.x, rig.guardToeX + rig.toRig(d), 1e-9, `target at d=${d}`);
    assert.ok(L.target.yHi > L.target.yLo);
  }
});

test('coachShift moves the coach and its target back', () => {
  const a = sideLayout({ rig, coachRig, d: 172, pose: rig.keyframes.guard });
  const b = sideLayout({ rig, coachRig, d: 172, pose: rig.keyframes.guard, coachShift: 3 });
  near(b.coachX - a.coachX, 3, 1e-9, 'coachX');
  near(b.target.x - a.target.x, 3, 1e-9, 'target');
});

test('touch: tip stops on the target surface, chord = len - 0.47*overlapVis, ~50 deg at overlap 6', () => {
  const L = sideLayout({ rig, coachRig, d: 172, pose: rig.keyframes.lunge, hit: { result: 'touch', overlapVis: 6 } });
  assert.ok(L.tipOverride);
  near(L.tipOverride[0], L.target.x, 1e-9, 'tip x on surface');
  assert.ok(L.tipOverride[1] >= L.target.yLo && L.tipOverride[1] <= L.target.yHi, 'tip on valid target height');
  near(L.chord, rig.bladeLen - 4 - 0.47 * 6, 1e-9, 'chord');
  const G = [L.guard[0] + L.playerX, L.guard[1]];
  near(hypot(G, L.tipOverride), L.chord, 1e-6, 'guard-to-tip distance equals chord');
  assert.ok(L.bendDeg >= 45 && L.bendDeg <= 55, `bend ${L.bendDeg}`);
});

test('chordForOverlap: overlap 3 is a lighter bend, jam overlap 15 is over 60 deg', () => {
  const len = rig.bladeLen - 4;
  near(chordForOverlap(len, 15), len - 7.05, 1e-9, 'chord');
  const jam = sideLayout({ rig, coachRig, d: 172, pose: rig.keyframes.adv1Lunge, hit: { result: 'jam', overlapVis: 15 } });
  assert.ok(jam.bendDeg > 60, `jam bend ${jam.bendDeg}`);
  const light = sideLayout({ rig, coachRig, d: 172, pose: rig.keyframes.lunge, hit: { result: 'touch', overlapVis: 3 } });
  assert.ok(light.bendDeg > 30 && light.bendDeg < 45, `light bend ${light.bendDeg}`);
});

test('short: no override, tip falls short by toRig(d) - reach(choice), player not moved', () => {
  const L = sideLayout({ rig, coachRig, d: 172, pose: rig.keyframes.ext, hit: { result: 'short', overlapVis: -57 } });
  assert.equal(L.tipOverride, null);
  assert.equal(L.playerX, 0);
  assert.equal(L.bendDeg, 0);
  near(L.target.x - rig.keyframes.ext.tip[0], rig.toRig(172) - reach(rig, 'ext'), 1e-9, 'gap');
});

test('fitView fits both fencers at the farthest band with a 40 px margin', () => {
  const W = 1040, H = 600;
  const v = fitView(W, H, { rig, coachRig, distances: D });
  const far = sideLayout({ rig, coachRig, d: bands(D)[3].hi, pose: rig.keyframes.guard });
  const coachBack = far.coachX - Math.min(...Object.values(coachRig.keyframes.guard).map((p) => p[0]));
  assert.ok(v.OX + coachBack * v.S <= W - 40 + 1e-6, 'coach fits on the right');
  const playerBack = Math.min(...Object.values(rig.keyframes.lunge).map((p) => p[0]));
  assert.ok(v.OX + playerBack * v.S >= 40 - 1e-6, 'player fits on the left');
  assert.ok(v.OY - 185 * v.S >= 0, 'coach head fits vertically');
});

test('flinchCm is a 3 cm half-sine over 220 ms', () => {
  assert.equal(flinchCm(-5), 0);
  near(flinchCm(0), 0, 1e-9, 'start');
  near(flinchCm(110), 3, 1e-9, 'peak');
  assert.equal(flinchCm(220), 0);
  assert.equal(flinchCm(500), 0);
});

test('poseAngles reads the lunge: front knee 90-100, back knee >= 170, shin vertical', () => {
  const a = poseAngles(rig.keyframes.lunge);
  assert.ok(a.frontKnee >= 90 && a.frontKnee <= 100, `front ${a.frontKnee}`);
  assert.ok(a.backKnee >= 170, `back ${a.backKnee}`);
  assert.ok(Math.abs(a.frontShin) <= 3, `shin ${a.frontShin}`);
  near(fencerScale(rig.keyframes.guard), 121 / 175, 1e-9, 'scale');
});

test('coachShift (flinch) moves only the coach: playerX and the pinned tip stay put', () => {
  const hit = { result: 'touch', overlapVis: 6 };
  const a = sideLayout({ rig, coachRig, d: 172, pose: rig.keyframes.lunge, hit });
  const b = sideLayout({ rig, coachRig, d: 172, pose: rig.keyframes.lunge, hit, coachShift: 3 });
  assert.equal(b.playerX, a.playerX);
  assert.deepEqual(b.tipOverride, a.tipOverride);
  near(b.coachX - a.coachX, 3, 1e-9, 'coach moved');
  assert.ok(b.bendDeg <= a.bendDeg, 'bend never grows while the coach flinches');
});

test('contact progress eases the touch shift in: 0 at p=0, full at p=1', () => {
  const base = { rig, coachRig, d: 172, hit: { result: 'touch', overlapVis: 6 } };
  const full = sideLayout({ ...base, pose: rig.keyframes.lunge });
  assert.ok(Math.abs(full.playerX) > 1, 'touch at 172 needs a visible shift');
  assert.equal(sideLayout({ ...base, pose: rig.keyframes.guard, progress: 0 }).playerX, 0);
  assert.equal(sideLayout({ ...base, pose: rig.keyframes.lunge, progress: 1 }).playerX, full.playerX);
  const mid = sideLayout({ ...base, pose: rig.keyframes.lunge, progress: 0.5 }).playerX;
  near(mid, full.playerX * 0.5, 1e-9, 'ease(0.5) = 0.5');
});

test('jam shift is never below -25 cm and the bend is shown at most 120 deg', () => {
  const choices = ['ext', 'lunge', 'adv1', 'adv2'];
  for (const b of bands(D)) {
    for (const d of [b.lo, (b.lo + b.hi) / 2, b.hi - 0.01]) {
      for (const choice of choices.slice(choices.indexOf(b.action) + 1)) {
        const hit = judgeAttack(choice, d, D);
        assert.equal(hit.result, 'jam');
        const L = sideLayout({ rig, coachRig, d, pose: rig.keyframes[choice === 'lunge' ? 'lunge' : `${choice}Lunge`], hit });
        assert.ok(L.playerX >= -25, `${choice}@${d}: shift ${L.playerX}`);
        assert.ok(L.bendDeg > 60 && L.bendDeg <= 120, `${choice}@${d}: bend ${L.bendDeg}`);
        near(L.tipOverride[0], L.target.x, 1e-9, 'tip pinned on target');
      }
    }
  }
  const worst = sideLayout({ rig, coachRig, d: 143.5, pose: rig.keyframes.adv2Lunge, hit: judgeAttack('adv2', 143.5, D) });
  assert.equal(worst.playerX, -25, 'cap engages for adv2 at the near edge of the lunge band');
});

test('lunge touch at d=185 still lands the tip on the target with the ruled chord', () => {
  const hit = judgeAttack('lunge', 185, D);
  assert.equal(hit.result, 'touch');
  const L = sideLayout({ rig, coachRig, d: 185, pose: rig.keyframes.lunge, hit });
  near(L.tipOverride[0], rig.guardToeX + rig.toRig(185), 1e-9, 'tip x');
  assert.ok(L.tipOverride[1] >= L.target.yLo && L.tipOverride[1] <= L.target.yHi, 'tip on lamé height');
  near(L.chord, chordForOverlap(rig.bladeLen - 4, hit.overlapVis), 1e-6, 'chord');
});

test('povScale: coach shrinks as the mapped gap grows, 36% of H at ext', () => {
  const H = 600;
  const h = (d) => 180 * povScale(rig, D, d, H);
  assert.ok(h(115) > h(172) && h(172) > h(228), 'strictly decreasing');
  near(h(D.ext) / H, 0.36, 1e-9, 'ext fills 36% of the canvas height');
});

test('drawPov bend matches the side view for the same round (lunge at 172)', () => {
  const ctx = stubCtx();
  const hit = judgeAttack('lunge', 172, D);
  const out = drawPov(ctx, { rig, coachRig, distances: D, d: 172, hit, choice: 'lunge' });
  const side = sideLayout({ rig, coachRig, d: 172, pose: rig.keyframes.lunge, hit });
  assert.ok(side.bendDeg > 0);
  near(out.bendDeg, side.bendDeg, 0.5, 'pov vs side bend');
});

test('fitView extraLeft keeps a player retreated two steps on screen', () => {
  const W = 500, H = 900, e = 2 * rig.step1; // narrow: width-limited
  const v = fitView(W, H, { rig, coachRig, distances: D }, e);
  const minX = Math.min(...Object.values(rig.keyframes).flatMap((p) => Object.values(p).map((q) => q[0])));
  assert.ok(v.OX + (minX - e) * v.S >= 40 - 1e-6, 'left margin holds');
  const v0 = fitView(W, H, { rig, coachRig, distances: D });
  assert.ok(v0.OX + (minX - e) * v0.S < 40, 'without extraLeft the retreat would cross the margin');
});

test('guideRects: the line meets the guard toe exactly at coach reach', () => {
  const g = { reach: 186, wait: 200 };
  near(guideRects(rig, 186, g).lineX, rig.guardToeX, 1e-9, 'at reach');
  assert.ok(guideRects(rig, 180, g).lineX < rig.guardToeX, 'too close: line behind the toe');
  assert.ok(guideRects(rig, 195, g).lineX > rig.guardToeX, 'outside: line ahead of the toe');
  const r = guideRects(rig, 195, g);
  assert.ok(r.wait.x0 < r.wait.x1 && r.wait.x1 === r.lineX);
  assert.ok(r.wait.x0 <= rig.guardToeX && rig.guardToeX <= r.wait.x1, 'd inside [reach, wait] puts the toe in the band');
});

const f0 = { coachLine: null, coachAct: null, coachK: 0, parry: null, parryAge: null, riposteK: 0, deflected: false, parriedByCoach: false, red: false, green: false, clashAge: null };

test('drillPovArgs: line sets the aim side, parries move the guard, the lunge closes the gap', () => {
  const st = { rig, coachRig, distances: D, drillDef: DRILLS[0] };
  assert.equal(drillPovArgs(st, f0).d, D.adv1);
  assert.ok(drillPovArgs(st, { ...f0, coachLine: 'inside', coachAct: 'lunge', coachK: 0.5 }).coachAim[0] < 0);
  assert.ok(drillPovArgs(st, { ...f0, coachLine: 'outside', coachAct: 'lunge', coachK: 0.5 }).coachAim[0] > 0);
  assert.equal(drillPovArgs(st, { ...f0, coachLine: 'inside', coachAct: 'lunge', coachK: 1 }).d, D.ext);
  const gx = (parry, parryAge) => drillPovArgs(st, { ...f0, parry, parryAge }).guard;
  assert.ok(gx('quarte', 300)[0] < 40 && gx('sixte', 300)[0] > 40);
  assert.notDeepEqual(gx('circleSixte', 90), gx('sixte', 300));
  assert.deepEqual(gx('circleSixte', 180), gx('sixte', 300));
});

test('drillPovArgs: deflected aim misses the chest, riposte reaches and lights, coach parry has no hit', () => {
  const st = { rig, coachRig, distances: D, drillDef: DRILLS[0] };
  const hitAim = (line) => drillPovArgs(st, { ...f0, coachLine: line, coachAct: 'lunge', coachK: 1 }).coachAim;
  for (const line of ['inside', 'outside']) {
    const a = drillPovArgs(st, { ...f0, coachLine: line, coachAct: 'lunge', coachK: 0.6, deflected: true, parry: 'sixte', parryAge: 400 }).coachAim;
    assert.ok(Math.abs(a[0]) > Math.abs(hitAim(line)[0]) + 20, `${line} pushed wide`);
    assert.equal(Math.sign(a[0]), Math.sign(hitAim(line)[0]));
  }
  const r = drillPovArgs(st, { ...f0, parry: 'sixte', parryAge: 500, deflected: true, coachLine: 'outside', coachAct: 'lunge', coachK: 1, riposteK: 0.5 });
  near(r.reach, 0.9 * rig.reaches.ext, 1e-9, 'reach');
  assert.equal(r.hit, null);
  assert.deepEqual(drillPovArgs(st, { ...f0, red: true, riposteK: 1 }).hit, { result: 'touch', overlapVis: 8 });
  const pb = drillPovArgs(st, { ...f0, parry: 'quarte', parryAge: 900, parriedByCoach: true, clashAge: 300, red: false });
  assert.equal(pb.hit, null);
  assert.notDeepEqual(pb.guard, drillPovArgs(st, { ...f0, parry: 'quarte', parryAge: 900 }).guard);
});

test('drawDrill runs for idle, parry, riposte touch and coach hit frames; drawPov defaults unchanged', () => {
  const st = { rig, coachRig, distances: D, drillDef: DRILLS[0] };
  const frames = [
    f0,
    { ...f0, coachLine: 'inside', coachAct: 'lunge', coachK: 0.8, deflected: true, parry: 'quarte', parryAge: 40, clashAge: 40 },
    { ...f0, coachLine: 'outside', coachAct: 'lunge', coachK: 1, deflected: true, parry: 'sixte', parryAge: 400, riposteK: 1, red: true, clashAge: 400 },
    { ...f0, coachLine: 'inside', coachAct: 'lunge', coachK: 1, green: true },
  ];
  for (const f of frames) {
    const out = drawDrill(stubCtx(), st, f);
    assert.ok(out.tipPx.every(Number.isFinite), JSON.stringify(out.tipPx));
  }
  const a = drawPov(stubCtx(), { rig, coachRig, distances: D, d: 172 });
  const b = drawPov(stubCtx(), { rig, coachRig, distances: D, d: 172, coachAim: [14, 90, 10], guard: [40, 70] });
  assert.deepEqual(a, b);
});

test('coach riposte frames keep the coach lunged: d = ext and the same pose as a full lunge', () => {
  const st = { rig, coachRig, distances: D, drillDef: DRILLS[2] };
  const full = drillPovArgs(st, { ...f0, coachLine: 'inside', coachAct: 'lunge', coachK: 1 });
  for (const coachK of [0, 0.5]) {
    const r = drillPovArgs(st, { ...f0, coachLine: 'inside', coachAct: 'riposte', coachK });
    assert.equal(r.d, D.ext);
    assert.deepEqual(r.coachPose, full.coachPose);
  }
});
