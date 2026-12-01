import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DRILLS, PARRIES, COVERS, drillParries, knownParries } from '../app/src/drills.js';
import {
  TIERS, tierFor, HIT_MS, RIPOSTE_MS, COACH_PARRY_MS,
  createDrillRound, drillAdvance, drillPress, drillBanner, drillFrame,
} from '../app/src/drill.js';

const r6 = () => createDrillRound(DRILLS[0], TIERS[0], () => 0);

test('stage 6 perfect: quarte in the window, riposte 320 ms later', () => {
  const R = r6();
  assert.deepEqual(R.attack, { startS: 700, arriveS: 1600, windowS: 1150, line: 'inside', act: 'lunge' });
  assert.equal(drillPress(R, 'quarte', 1200), null);
  const o = drillPress(R, 'riposte', 1520);
  assert.deepEqual(o, { ok: true, step: 2, s: 1520, contactS: 1740, conn: [320] });
  assert.equal(drillBanner(o), '투셰!\n탁-쿡 0.32초');
});
test('window edges: 1150 and 1600 parry; 1149 is early; nothing by 1600 is late', () => {
  assert.equal(drillPress(r6(), 'quarte', 1150), null);
  assert.equal(drillPress(r6(), 'quarte', 1600), null);
  const e = drillPress(r6(), 'quarte', 1149);
  assert.equal(e.fail, 'early'); assert.equal(e.hitLine, 'outside'); assert.equal(e.contactS, 1149 + HIT_MS);
  assert.equal(drillBanner(e), '너무 일찍 막았어');
  const R = r6();
  assert.equal(drillAdvance(R, 1600), null);
  const l = drillAdvance(R, 1600.5);
  assert.deepEqual([l.fail, l.s, l.contactS, l.step], ['late', 1600, 1600, 1]);
});
test('wrong side, Enter first (also before the lunge), pause at allowMs', () => {
  assert.equal(drillBanner(drillPress(r6(), 'sixte', 1300)), '반대쪽이야!');
  assert.equal(drillPress(r6(), 'riposte', 1300).fail, 'enterFirst');
  assert.equal(drillBanner(drillPress(r6(), 'riposte', 100)), '막기 먼저!');
  const R = r6(); drillPress(R, 'quarte', 1200);
  assert.equal(drillAdvance(R, 2100), null);
  const p = drillAdvance(R, 2100.5);
  assert.deepEqual([p.fail, p.s, p.step], ['pause', 2100, 2]);
  assert.equal(drillBanner(p), '멈칫했어');
});
test('stage 6 ignores circleSixte; a finished round ignores later presses', () => {
  const R = r6();
  assert.equal(drillPress(R, 'circleSixte', 1300), null); assert.equal(R.outcome, null);
  drillPress(R, 'quarte', 1310);
  const o = drillPress(R, 'riposte', 1500);
  assert.equal(drillPress(R, 'sixte', 1600), o); assert.equal(drillAdvance(R, 9000), o);
});
test('stage 7: inside quarte is "form", circle is right; outside circle is the wrong side', () => {
  const R = createDrillRound(DRILLS[1], TIERS[0], () => 0); // inside
  assert.deepEqual([drillPress(R, 'quarte', 1300).fail, drillBanner(R.outcome)], ['form', '돌려서 막아봐!']);
  const ok = createDrillRound(DRILLS[1], TIERS[0], () => 0);
  assert.equal(drillPress(ok, 'circleSixte', 1300), null);
  const out = createDrillRound(DRILLS[1], TIERS[0], () => 0.99); // outside
  assert.equal(drillPress(out, 'circleSixte', out.attack.windowS + 10).fail, 'wrong');
});
test('form banners name the expected parry', () => {
  const q = createDrillRound(DRILLS[1], TIERS[0], () => 0);
  assert.equal(drillPress(q, 'quarte', 1300).want, 'circleSixte');
  assert.equal(drillBanner({ ok: false, fail: 'form', want: 'quarte', conn: [] }), '포로 막아봐!');
  assert.equal(drillBanner({ ok: false, fail: 'form', want: 'sixte', conn: [] }), '식스로 막아봐!');
});
test('stage 8: two exchanges, two connection times; second window as wide as the first', () => {
  const R = createDrillRound(DRILLS[2], TIERS[0], () => 0);
  drillPress(R, 'quarte', 1200);
  assert.equal(drillPress(R, 'riposte', 1500), null);
  assert.equal(drillPress(R, 'riposte', 1600), null, 'bounce within 150 ms ignored');
  const a = R.attack;
  assert.deepEqual([a.startS, a.act, a.arriveS - a.windowS], [1500 + RIPOSTE_MS + COACH_PARRY_MS, 'riposte', 450]);
  drillPress(R, 'quarte', a.windowS + 10);
  const o = drillPress(R, 'riposte', a.windowS + 410);
  assert.deepEqual([o.ok, o.step, o.conn], [true, 6, [300, 400]]);
  assert.equal(drillBanner(o), '투셰!\n탁-쿡 0.30초 · 0.40초');
});
test('stage 8 fails: Enter 200 ms after the riposte, a parry during the coach parry, late with a line', () => {
  const go = () => { const R = createDrillRound(DRILLS[2], TIERS[0], () => 0); drillPress(R, 'quarte', 1200); drillPress(R, 'riposte', 1500); return R; };
  assert.equal(drillPress(go(), 'riposte', 1700).fail, 'enterFirst');
  const E = go(); drillPress(E, 'quarte', 1550);
  assert.deepEqual([E.outcome.fail, E.outcome.step], ['early', 5]);
  const R = go(); const l = drillAdvance(R, R.attack.arriveS + 1);
  assert.deepEqual([l.fail, l.step, l.conn], ['late', 5, [300]]);
  assert.equal(drillBanner(l), '늦었어\n탁-쿡 0.30초');
});
test('tiers: exact table, tighter with stars, riposte window never narrower than lunge window', () => {
  assert.deepEqual(TIERS.map((t) => t.allowMs), [900, 650, 450]);
  assert.deepEqual([0, 1, 2, 3].map((n) => TIERS.indexOf(tierFor(n))), [0, 1, 1, 2]);
  for (const t of TIERS) assert.ok(t.riposteMs >= t.windowMs && t.lungeMs >= t.riposteMs);
});
test('drillFrame: idle, mid-lunge, parried, lamps after contact', () => {
  const R = r6();
  assert.deepEqual([drillFrame(R, 500).coachLine, drillFrame(R, 500).coachK], [null, 0]);
  assert.deepEqual([drillFrame(R, 1150).coachLine, drillFrame(R, 1150).coachK], ['inside', 0.5]);
  drillPress(R, 'quarte', 1200);
  const f = drillFrame(R, 1250);
  assert.deepEqual([f.parry, f.parryAge, f.deflected, f.clashes, f.clashAge], ['quarte', 50, true, 1, 50]);
  drillPress(R, 'riposte', 1500);
  assert.deepEqual([drillFrame(R, 1600).riposteK > 0, drillFrame(R, 1719).red, drillFrame(R, 1720).red], [true, false, true]);
  const E = r6(); drillPress(E, 'quarte', 1000);
  const g = drillFrame(E, 1000 + HIT_MS);
  assert.deepEqual([g.green, g.coachLine, g.coachK], [true, 'outside', 1]);
});
test('drillFrame: coach parry window in stage 8', () => {
  const R = createDrillRound(DRILLS[2], TIERS[0], () => 0);
  drillPress(R, 'quarte', 1200); drillPress(R, 'riposte', 1500);
  assert.equal(drillFrame(R, 1719).parriedByCoach, false);
  assert.equal(drillFrame(R, 1720).parriedByCoach, true);
  assert.equal(drillFrame(R, 1720).clashes, 2);
  assert.equal(drillFrame(R, 1500 + RIPOSTE_MS + COACH_PARRY_MS).parriedByCoach, false);
});
test('drill table is fencing-valid', () => {
  assert.deepEqual(DRILLS.map((d) => d.stage), DRILLS.map((_, i) => 6 + i));
  assert.equal(new Set(DRILLS.map((d) => d.name)).size, DRILLS.length);
  for (const d of DRILLS) {
    assert.ok(Math.abs(d.coachLines.inside + d.coachLines.outside - 1) < 1e-9, 'coachLines sum to 1');
    const st = d.steps;
    assert.deepEqual([st[0].who, st[0].act], ['coach', 'lunge'], 'starts with coach lunge');
    const last = st[st.length - 1];
    assert.deepEqual([last.who, last.act], ['player', 'riposte'], 'ends with player riposte');
    st.forEach((s, i) => {
      const prev = st[i - 1], next = st[i + 1];
      if (s.who === 'player' && s.act === 'parry') {
        assert.equal(prev.who, 'coach');
        assert.ok(prev.act === 'lunge' || prev.act === 'riposte', 'parry follows a coach attack');
        for (const line of ['inside', 'outside']) {
          assert.ok(PARRIES.includes(s.answer[line]));
          assert.equal(COVERS[s.answer[line]], line);
        }
      }
      if (s.who === 'player' && s.act === 'riposte') assert.deepEqual([prev.who, prev.act], ['player', 'parry']);
      if (s.who === 'coach' && s.act === 'parry') {
        assert.deepEqual([prev.who, prev.act], ['player', 'riposte']);
        assert.deepEqual([next.who, next.act], ['coach', 'riposte']);
      }
    });
    if (d.focus) assert.ok(drillParries(d).has(d.focus));
  }
});
test('knownParries accumulates across stages', () => {
  assert.deepEqual([...knownParries(DRILLS[0])].sort(), ['quarte', 'sixte']);
  assert.deepEqual([...knownParries(DRILLS[1])].sort(), ['circleSixte', 'quarte', 'sixte']);
  assert.deepEqual([...knownParries(DRILLS[2])].sort(), ['circleSixte', 'quarte', 'sixte']);
});
test('drillFrame: stage 8 guard returns to rest when the coach riposte starts', () => {
  const R = createDrillRound(DRILLS[2], TIERS[0], () => 0);
  drillPress(R, 'quarte', 1200); drillPress(R, 'riposte', 1500);
  const a = R.attacks[1];
  assert.equal(drillFrame(R, a.startS - 1).parry, 'quarte');
  const f = drillFrame(R, a.startS);
  assert.deepEqual([f.parry, f.parryAge], [null, null]);
});
test('drillFrame: an early fail in the riposte stage cuts off the coach parry', () => {
  const R = createDrillRound(DRILLS[2], TIERS[0], () => 0);
  drillPress(R, 'quarte', 1200); drillPress(R, 'riposte', 1500);
  assert.equal(drillPress(R, 'quarte', 1550).fail, 'early');
  const f = drillFrame(R, 1720);
  assert.deepEqual([f.clashes, f.parriedByCoach], [1, false]);
  const g = drillFrame(R, 1800);
  assert.deepEqual([g.green, g.parriedByCoach], [true, false]);
});
