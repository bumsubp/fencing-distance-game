import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rng, pickAttackDistance, defenseScript, SETTLE_MS } from '../app/src/coach.js';
import { bands } from '../app/src/judge.js';

const D = { ext: 115, lunge: 172, adv1: 200, adv2: 228 };

test('rng: same seed gives the same sequence, values in [0,1)', () => {
  const a = rng(42), b = rng(42);
  for (let i = 0; i < 50; i++) {
    const x = a();
    assert.equal(x, b());
    assert.ok(x >= 0 && x < 1);
  }
  assert.notEqual(rng(1)(), rng(2)());
});

test('defenseScript: same seed gives the same script', () => {
  const s1 = defenseScript(rng(7), D, 4);
  const s2 = defenseScript(rng(7), D, 4);
  assert.equal(s1.t0, s2.t0);
  assert.equal(s1.stepLen, s2.stepLen);
  assert.equal(s1.stepMs, s2.stepMs);
  assert.deepEqual(s1.steps, s2.steps);
  for (let t = 0; t < 8000; t += 37) assert.equal(s1.coachX(t), s2.coachX(t));
});

test('defenseScript: t0 range, stepLen from measured distances, stepMs per level', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const s = defenseScript(rng(seed), D, 4);
    const lastEnd = s.steps.length ? s.steps[s.steps.length - 1].s + s.stepMs : 0;
    const lo = Math.max(1500, lastEnd + SETTLE_MS);
    assert.ok(s.t0 >= lo && s.t0 <= lo + 2500, `t0 ${s.t0} lo ${lo}`);
    assert.ok(s.t0 <= 7000, `t0 ${s.t0}`);
    assert.equal(s.stepLen, D.adv1 - D.lunge);
    assert.equal(s.stepMs, 380);
  }
  assert.equal(defenseScript(rng(1), D, 5).stepMs, 300);
});

test('defenseScript: 0-2 repositioning steps, back or back-then-forward, settled 900 ms before t0', () => {
  const counts = { 4: [0, 0, 0], 5: [0, 0, 0] };
  for (const level of [4, 5]) {
    for (let seed = 1; seed <= 400; seed++) {
      const s = defenseScript(rng(seed), D, level);
      const dirs = s.steps.map((x) => x.dir).join(',');
      assert.ok(['', '1', '1,-1'].includes(dirs), `dirs ${dirs}`);
      counts[level][s.steps.length]++;
      let prevEnd = 0;
      for (const st of s.steps) {
        assert.ok(st.s >= prevEnd + (prevEnd ? 600 : 500), 'steps start after the round start / a pause');
        prevEnd = st.s + s.stepMs;
      }
      assert.ok(s.t0 >= prevEnd + SETTLE_MS);
      // measured from the player's start the offset stays in [0, stepLen]: never closer than adv1 - drift
      for (let t = 0; t < s.t0; t += 10) {
        const o = s.offsetAt(t);
        assert.ok(o >= -1e-9 && o <= s.stepLen + 1e-9, `offset ${o}`);
      }
      // the offset at t0 is reached by the time the last step ends
      assert.equal(s.offsetAt(prevEnd), s.offsetAt(s.t0));
    }
  }
  for (const level of [4, 5]) assert.ok(counts[level].every((n) => n > 40), `${level}: ${counts[level]}`);
  assert.ok(counts[5][2] > counts[4][2], 'level 5 repositions twice more often');
});

test('defenseScript: drifts around adv1 (plus his repositioning) before t0, advances stepLen, then holds', () => {
  const tol = (D.adv1 - D.lunge) / 2;
  for (let seed = 1; seed <= 100; seed++) {
    const s = defenseScript(rng(seed), D, 4);
    for (let t = 0; t < s.t0; t += 10) {
      assert.ok(Math.abs(s.coachX(t) - s.offsetAt(t) - D.adv1) <= 0.6 * tol + 1e-9, `seed ${seed} t ${t}`);
      assert.ok(s.coachX(t) >= D.adv1 - 0.6 * tol - 1e-9, 'a stationary player is never closer than adv1 - drift');
    }
    const x0 = s.coachX(s.t0);
    for (let t = s.t0; t <= s.t0 + s.stepMs; t += 10) {
      assert.ok(s.coachX(t + 10) <= s.coachX(t) + 1e-9, 'step is monotone');
    }
    const xf = s.coachX(s.t0 + s.stepMs);
    assert.ok(Math.abs(x0 - xf - s.stepLen) < 1e-9);
    assert.equal(s.coachX(s.t0 + s.stepMs + 2000), xf);
  }
});

test('pickAttackDistance: 1000 draws stay inside bands with 4 cm margins', () => {
  const rand = rng(123);
  const b = bands(D);
  const hits = new Set();
  for (let i = 0; i < 1000; i++) {
    const d = pickAttackDistance(rand, D);
    const band = b.find((x) => d >= x.lo + 4 && d <= x.hi - 4);
    assert.ok(band, `d ${d} outside margins`);
    hits.add(band.action);
  }
  assert.equal(hits.size, 4);
});
