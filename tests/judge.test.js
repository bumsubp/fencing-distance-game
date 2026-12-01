import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bands, correctAction, judgeAttack, judgeDefense, coachAttacks, coachReach, idealLaunchT, idealBracketed, LUNGE_MS } from '../app/src/judge.js';
import { rng, defenseScript } from '../app/src/coach.js';

const D = { ext: 115, lunge: 172, adv1: 200, adv2: 228 };

test('bands: midpoint boundaries and outer edges', () => {
  const b = bands(D);
  assert.deepEqual(b.map((x) => x.action), ['ext', 'lunge', 'adv1', 'adv2']);
  assert.equal(b[0].lo, 115 - 57 / 2);
  assert.equal(b[0].hi, 143.5);
  assert.equal(b[1].lo, 143.5);
  assert.equal(b[1].hi, 186);
  assert.equal(b[2].lo, 186);
  assert.equal(b[2].hi, 214);
  assert.equal(b[3].lo, 214);
  assert.equal(b[3].hi, 228 + 14);
});

test('correctAction picks the band', () => {
  assert.equal(correctAction(115, D), 'ext');
  assert.equal(correctAction(143, D), 'ext');
  assert.equal(correctAction(144, D), 'lunge');
  assert.equal(correctAction(186, D), 'adv1');
  assert.equal(correctAction(214, D), 'adv2');
  assert.equal(correctAction(260, D), null);
});

test('judgeAttack: short', () => {
  const r = judgeAttack('lunge', 200, D);
  assert.equal(r.result, 'short');
  assert.equal(r.missCm, 28);
  assert.equal(r.overlapVis, -28);
});

test('judgeAttack: jam', () => {
  const r = judgeAttack('adv2', 172, D);
  assert.equal(r.result, 'jam');
  assert.equal(r.overlapVis, 30); // clamped from 56
  assert.equal(judgeAttack('lunge', 143, D).overlapVis, 29);
});

test('judgeAttack: touch', () => {
  const r = judgeAttack('lunge', 172, D);
  assert.equal(r.result, 'touch');
  assert.equal(r.overlapVis, 6);
});

// ---- defense ----

const still = () => 0;
/** A player who mirrors the coach's repositioning exactly (plus `extra` cm closer). */
const follow = (script, extra = 0) => (t) => script.offsetAt(t) + extra;

test('judgeDefense: launch at idealT is ontime with |delta| < 5 (player following the coach)', () => {
  for (const level of [4, 5]) {
    for (let seed = 1; seed <= 50; seed++) {
      const script = defenseScript(rng(seed), D, level);
      const playerToeX = follow(script);
      const idealT = idealLaunchT({ playerToeX, script, distances: D });
      const r = judgeDefense({ launchT: idealT, playerToeX, script, distances: D });
      assert.equal(r.result, 'ontime', `level ${level} seed ${seed}`);
      assert.ok(Math.abs(r.deltaMs) < 5);
    }
  }
});

test('judgeDefense: idealT - 300 is early', () => {
  for (const level of [4, 5]) {
    for (let seed = 1; seed <= 50; seed++) {
      const script = defenseScript(rng(seed), D, level);
      const idealT = idealLaunchT({ playerToeX: still, script, distances: D });
      const r = judgeDefense({ launchT: idealT - 300, playerToeX: still, script, distances: D });
      assert.equal(r.result, 'early', `level ${level} seed ${seed}`);
      assert.ok(Math.abs(r.deltaMs + 300) < 1e-6);
    }
  }
});

test('judgeDefense: t0 + stepMs + 200 is late', () => {
  for (let seed = 1; seed <= 50; seed++) {
    const script = defenseScript(rng(seed), D, 4);
    const r = judgeDefense({ launchT: script.t0 + script.stepMs + 200, playerToeX: still, script, distances: D });
    assert.equal(r.result, 'late');
    assert.ok(r.deltaMs > 0);
  }
});

test('judgeDefense: no launch before t0 - lungeMs is ontime for a stationary or a following player', () => {
  for (const level of [4, 5]) {
    for (let seed = 1; seed <= 100; seed++) {
      const script = defenseScript(rng(seed), D, level);
      for (const [name, playerToeX] of [['still', still], ['follow', follow(script)]]) {
        for (let launchT = 0; launchT < script.t0 - LUNGE_MS; launchT += 20) {
          const r = judgeDefense({ launchT, playerToeX, script, distances: D });
          assert.notEqual(r.result, 'ontime', `${name} level ${level} seed ${seed} launchT ${launchT}`);
        }
      }
    }
  }
});

test('judgeDefense: gap too small is late; no launch means coach scores', () => {
  const script = defenseScript(rng(3), D, 4);
  const closer = follow(script, 40); // player crept 40 cm closer than following
  const r = judgeDefense({ launchT: script.t0 + 100, playerToeX: closer, script, distances: D });
  assert.equal(r.result, 'late');
  assert.equal(judgeDefense({ launchT: null, playerToeX: still, script, distances: D }).result, 'coachScores');
});

test('coachAttacks: gap within lunge + tol', () => {
  assert.equal(coachAttacks(150, D), true);
  assert.equal(coachAttacks(172, D), true);
  assert.equal(coachAttacks(186, D), true);
  assert.equal(coachAttacks(186.1, D), false);
  assert.equal(coachAttacks(D.adv1 - 0.6 * 14, D), false, 'a stationary player at the drift minimum is safe');
});

test('idealBracketed: true for a stationary player (idealLaunchT unchanged), false when the window has no root', () => {
  for (const level of [4, 5]) {
    for (let seed = 1; seed <= 50; seed++) {
      const script = defenseScript(rng(seed), D, level);
      assert.equal(idealBracketed({ playerToeX: still, script, distances: D }), true, `level ${level} seed ${seed}`);
    }
  }
  const script = defenseScript(rng(3), D, 4);
  const crept = follow(script, 40); // gap already below target at the window start
  assert.equal(idealBracketed({ playerToeX: crept, script, distances: D }), false);
  assert.equal(idealLaunchT({ playerToeX: crept, script, distances: D }), script.t0 - 400);
});

test('coachReach: lunge + tol, and coachAttacks uses it', () => {
  assert.equal(coachReach(D), 186);
  assert.equal(coachReach({ ...D, lunge: 180, adv1: 210 }), 195);
  assert.equal(coachAttacks(coachReach(D), D), true);
  assert.equal(coachAttacks(coachReach(D) + 0.1, D), false);
});
