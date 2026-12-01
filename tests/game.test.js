import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, frameAt, defenseBanner, defenseHint, attackBanner, playerToeAt, distanceGuide, STAGES, ROUNDS, MAX_TICK_GAP_MS, MOVE_MS, MEASURE_MS, MEASURE_OUT_MS, DRILL_KEYS } from '../app/src/game.js';
import { createStore, DEFAULTS } from '../app/src/store.js';
import { rng, defenseScript } from '../app/src/coach.js';
import { correctAction, idealLaunchT, idealBracketed, LUNGE_MS } from '../app/src/judge.js';
import { starsFor, nextUnlocks, sessionRecords } from '../app/src/progress.js';
import { TIERS } from '../app/src/drill.js';

const mem = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b} (±${tol})`);

function setup(storage = mem()) {
  const store = createStore(storage);
  const game = createGame({ store, rand: rng(1), now: () => 1700000000000 });
  return { store, game };
}

/** Tick like a 60 fps loop from `from` to `to` (inclusive, last tick exactly at `to`). */
function run(game, from, to) {
  for (let t = from; t < to; t += 16) game.tick(t);
  game.tick(to);
}

/** Start a stage on the fake clock at t=0 and tick through the 800 ms ready phase. */
function toDecide(game, stage) {
  game.start(stage);
  run(game, 0, 799);
  assert.equal(game.state.phase, 'ready');
  game.tick(800);
  assert.equal(game.state.phase, 'decide');
}

test('stage config', () => {
  assert.deepEqual(STAGES[1], { view: 'side', bands: true, mode: 'attack', limitMs: null });
  assert.deepEqual(STAGES[2], { view: 'side', bands: false, mode: 'attack', limitMs: 4000 });
  assert.deepEqual(STAGES[3], { view: 'pov', bands: false, mode: 'attack', limitMs: 3000 });
  assert.equal(STAGES[4].mode, 'defense');
  assert.equal(STAGES[5].mode, 'defense');
  assert.equal(ROUNDS, 10);
});

test('the first technique input locks the round: two inputs 10 ms apart record one result, from the first', () => {
  const { store, game } = setup();
  toDecide(game, 1);
  const d = game.state.d;
  game.handle({ action: 'lunge', t: 900 });
  game.handle({ action: 'ext', t: 910 });
  assert.equal(game.state.phase, 'act');
  for (let t = 920; t < 6000; t += 16) {
    if (game.state.round === 0) game.handle({ action: 'adv2', t }); // later inputs in the same round
    game.tick(t);
  }
  assert.equal(game.state.round, 1, 'next round has started');
  const rs = store.results();
  assert.equal(rs.length, 1);
  assert.deepEqual(rs[0], {
    t: 1700000000000, sid: game.state.sid, stage: 1, mode: 'attack', d, choice: 'lunge',
    correct: correctAction(d, DEFAULTS.distances), result: rs[0].result,
  });
  assert.ok(['touch', 'short', 'jam'].includes(rs[0].result));
});

test('stage 2: no input for 4000 ms -> short with the timeout flag', () => {
  const { store, game } = setup();
  toDecide(game, 2);
  run(game, 800, 4799);
  assert.equal(game.state.phase, 'decide');
  assert.equal(store.results().length, 0);
  game.tick(4800);
  assert.equal(game.state.phase, 'result');
  assert.equal(game.state.banner, '시간 초과!');
  const rs = store.results();
  assert.equal(rs.length, 1);
  assert.equal(rs[0].result, 'short');
  assert.equal(rs[0].timeout, true);
  assert.equal(rs[0].choice, null);
  assert.equal(rs[0].stage, 2);
});

test('the deadline is judged by input t, not by when the input is handled', () => {
  const { store, game } = setup();
  toDecide(game, 2);
  run(game, 800, 4790);
  // pressed at 4799 (before the 4800 deadline), handled before the tick that would time out
  game.handle({ action: 'lunge', t: 4799 });
  game.tick(4810);
  assert.equal(store.results()[0].choice, 'lunge');
  assert.equal(store.results()[0].timeout, undefined);

  const late = setup();
  toDecide(late.game, 2);
  run(late.game, 800, 4790);
  late.game.handle({ action: 'lunge', t: 4800 }); // at the deadline: too late
  assert.equal(late.store.results()[0].timeout, true);
  assert.equal(late.store.results()[0].choice, null);
});

test('inputs during ready are ignored; stage 1 has no time limit', () => {
  const { store, game } = setup();
  game.start(1);
  game.tick(0);
  game.handle({ action: 'lunge', t: 100 });
  run(game, 0, 800);
  assert.equal(game.state.phase, 'decide');
  run(game, 800, 600000);
  assert.equal(game.state.phase, 'decide');
  assert.equal(store.results().length, 0);
});

test('10 rounds -> summary with 10 records in the store', () => {
  const { store, game } = setup();
  game.start(1);
  let presses = 0;
  for (let t = 0; t < 120000 && game.state.phase !== 'summary'; t += 16) {
    if (game.state.phase === 'decide') {
      // alternate: correct answer, then one technique too short (or too long at ext)
      const c = correctAction(game.state.d, DEFAULTS.distances);
      const pick = presses % 2 === 0 ? c : (c === 'ext' ? 'lunge' : 'ext');
      game.handle({ action: pick, t });
      presses++;
    }
    game.tick(t);
  }
  assert.equal(game.state.phase, 'summary');
  const rs = store.results();
  assert.equal(rs.length, 10);
  assert.ok(rs.every((r) => r.mode === 'attack' && r.stage === 1 && Number.isFinite(r.d)));
  assert.deepEqual(game.state.summary, { correct: 5, total: 10, measured: 0, score: 5 });
  assert.deepEqual(rs.map((r) => r.result === 'touch'), [true, false, true, false, true, false, true, false, true, false]);
});

test('frameAt: contact progress reaches 1 at the contact keyframe; touch lights red and flinches the coach', () => {
  const { game } = setup();
  toDecide(game, 1);
  const s = game.state;
  const correct = correctAction(s.d, s.distances);
  game.handle({ action: correct, t: 1000 });
  assert.equal(s.judgment.result, 'touch');
  const contactT = 1000 + s.contactMs;
  const before = frameAt(s, contactT - 50);
  assert.ok(before.progress > 0 && before.progress < 1);
  assert.equal(before.red, false);
  assert.equal(before.banner, null);
  const at = frameAt(s, contactT);
  assert.equal(at.progress, 1);
  assert.equal(at.red, true);
  assert.equal(at.banner, '투셰!');
  assert.ok(frameAt(s, contactT + 110).coachShift > 0, 'coach flinches');
  assert.deepEqual(at.hit, s.judgment);
});

test('frameAt: short has no hit and no red lamp; the banner is gentle', () => {
  const { game } = setup();
  toDecide(game, 1);
  const s = game.state;
  // force a short: one technique below the correct one (seed 1, round 1 is outside the ext band)
  const order = ['ext', 'lunge', 'adv1', 'adv2'];
  const ci = order.indexOf(correctAction(s.d, s.distances));
  const choice = ci > 0 ? order[ci - 1] : null;
  assert.ok(choice);
  game.handle({ action: choice, t: 1000 });
  const f = frameAt(s, 1000 + s.contactMs + 10);
  assert.equal(f.hit, null);
  assert.equal(f.red, false);
  assert.equal(f.coachShift, 0);
  assert.equal(f.banner, '조금 멀어!');
});

test('after an advance the next round starts from guard at the original position', () => {
  const { game } = setup();
  toDecide(game, 1);
  game.handle({ action: 'adv2', t: 1000 });
  const s = game.state;
  const endT = 1000 + s.actMs;
  run(game, 800, endT);
  assert.equal(s.phase, 'result');
  const held = frameAt(s, endT + 100).pose;
  assert.deepEqual(held, s.rig.keyframes.adv2Down);
  run(game, endT, endT + 1500);
  assert.equal(game.state.phase, 'ready');
  const f = frameAt(game.state, endT + 1600);
  assert.deepEqual(f.pose, game.state.rig.keyframes.guard);
  assert.equal(f.hit, null);
  assert.equal(f.progress, 0);
});

test('bad stored distances fall back to DEFAULTS for the rig and judging', () => {
  const storage = mem();
  storage.setItem('fencing.settings', JSON.stringify({ distances: { ext: 200, lunge: 150, adv1: 300, adv2: 400 } }));
  const { game } = setup(storage);
  game.start(1);
  assert.deepEqual(game.state.distances, DEFAULTS.distances);
  assert.ok(game.state.rig.keyframes.guard);
});

test('a large time jump (background tab) rebases the schedule: no timeout records', () => {
  const { store, game } = setup();
  toDecide(game, 2);
  run(game, 800, 1000);
  game.tick(121000); // two minutes away
  assert.equal(store.results().length, 0);
  assert.equal(game.state.phase, 'decide');
  assert.equal(game.state.deadline, 4800 + 120000);
  run(game, 121000, 124799);
  assert.equal(store.results().length, 0);
  game.tick(124800);
  assert.equal(store.results().length, 1, 'the round still times out on its own clock');
  assert.equal(store.results()[0].timeout, true);
});

test('a jump during act or result continues the round where it was', () => {
  const { store, game } = setup();
  toDecide(game, 1);
  game.handle({ action: 'lunge', t: 900 });
  run(game, 900, 1000);
  game.tick(500000);
  assert.equal(game.state.phase, 'act');
  assert.equal(game.state.round, 0);
  assert.equal(store.results().length, 1);
});

test('setHidden during decide: pause, then restart the round at ready with no record', () => {
  const { store, game } = setup();
  toDecide(game, 2);
  run(game, 800, 2000);
  const d = game.state.d;
  game.setHidden(true, 2000);
  game.tick(30000);
  game.handle({ action: 'lunge', t: 30000 });
  assert.equal(game.state.phase, 'ready');
  assert.equal(store.results().length, 0);
  game.setHidden(false, 60000);
  run(game, 60000, 60799);
  assert.equal(game.state.phase, 'ready');
  game.tick(60800);
  assert.equal(game.state.phase, 'decide');
  assert.equal(game.state.d, d, 'same distance, same round');
  assert.equal(game.state.round, 0);
  assert.equal(game.state.deadline, 64800);
  assert.equal(store.results().length, 0);
});

test('setHidden during result: resumes with the remaining time', () => {
  const { game } = setup();
  toDecide(game, 1);
  game.handle({ action: 'ext', t: 900 });
  const end = 900 + game.state.actMs;
  run(game, 900, end + 500);
  assert.equal(game.state.phase, 'result');
  game.setHidden(true, end + 500);
  game.setHidden(false, end + 100000);
  run(game, end + 100000, end + 100999);
  assert.equal(game.state.phase, 'result');
  game.tick(end + 101000);
  assert.equal(game.state.phase, 'ready');
});

// ---- defense (stages 4-5) ----

const STEP = DEFAULTS.distances.adv1 - DEFAULTS.distances.lunge;

/** Ideal launch for the player's own moves so far (call after following), in absolute time. */
function idealAbs(s) {
  return s.startAt + idealLaunchT({ playerToeX: (x) => playerToeAt(s, x), script: s.script, distances: s.distances });
}

/** Tick up to t, then press. */
function press(game, from, t, action) {
  run(game, from, t);
  game.handle({ action, t });
}

/**
 * Follow the coach's repositioning 150 ms after each of his steps (a step in after he steps
 * back, a step back after he steps in), ticking from `from`. Returns the last time reached.
 */
function follow(game, from) {
  const s = game.state;
  let t = from;
  for (const st of s.script.steps) {
    const at = s.startAt + st.s + 150;
    press(game, t, at, st.dir > 0 ? 'right' : 'left');
    t = at;
  }
  return t;
}

/**
 * Play a whole defense session like the browser loop: each live round, plan(state) gives
 * [{s, action}] in script ms (s may be a function of the state, evaluated when it is next);
 * presses go in at their own time stamps. Returns the session's records.
 */
function playDefense(stage, seed, plan) {
  const store = createStore(mem());
  const game = createGame({ store, rand: rng(seed), now: () => 1 });
  game.start(stage);
  let key = null, queue = [];
  for (let t = 0; t < 400000 && game.state.phase !== 'summary'; t += 16) {
    const s = game.state;
    if (s.phase === 'decide' && s.startAt !== null && key !== s.startAt) { key = s.startAt; queue = plan(s); }
    while (queue.length && s.phase === 'decide' && key === s.startAt) {
      const head = queue[0];
      if (typeof head.s === 'function') head.s = head.s(s); // once, after the earlier presses
      const at = s.startAt + head.s;
      if (at > t) break;
      queue.shift();
      game.tick(at);
      game.handle({ action: head.action, t: at });
    }
    game.tick(t);
  }
  assert.equal(game.state.phase, 'summary');
  return store.results();
}

/** Script-time ideal launch for the player's own moves. */
const idealS = (s) => idealAbs(s) - s.startAt;
const followPlan = (s) => s.script.steps.map((st) => ({ s: st.s + 150, action: st.dir > 0 ? 'right' : 'left' }));

test('defense: a launch at idealT records ontime with a signed ms banner and a red lamp at contact', () => {
  for (const stage of [4, 5]) {
    const { store, game } = setup();
    toDecide(game, stage);
    const s = game.state;
    assert.equal(s.startAt, 800);
    const from = follow(game, 800);
    const launch = idealAbs(s);
    press(game, from, launch, 'attack');
    assert.equal(s.phase, 'act');
    const rs = store.results();
    assert.equal(rs.length, 1);
    assert.deepEqual(Object.keys(rs[0]).sort(), ['deltaMs', 'mode', 'result', 'sid', 'stage', 't']);
    assert.equal(rs[0].stage, stage);
    assert.equal(rs[0].mode, 'defense');
    assert.equal(rs[0].result, 'ontime');
    assert.ok(Math.abs(rs[0].deltaMs) < 5);
    assert.match(s.banner, /^정확해! [+-]\d+ms$/);
    const contact = launch + LUNGE_MS;
    const before = frameAt(s, contact - 20);
    assert.equal(before.red, false);
    assert.equal(before.banner, null);
    const at = frameAt(s, contact + 1);
    assert.equal(at.red, true);
    assert.equal(at.green, false);
    assert.equal(at.hit.result, 'touch');
    assert.equal(at.banner, s.banner);
    assert.ok(frameAt(s, contact + 110).coachShift > 0, 'coach flinches');
  }
});

test('defense: early and late launches show the verdict and ms, with no lamp', () => {
  const early = setup();
  toDecide(early.game, 4);
  const se = early.game.state;
  const fromE = follow(early.game, 800);
  const launchE = idealAbs(se) - 300;
  press(early.game, fromE, launchE, 'attack');
  assert.equal(early.store.results()[0].result, 'early');
  assert.equal(se.banner, '너무 일러 -300ms');
  const fe = frameAt(se, launchE + 300);
  assert.equal(fe.red, false);
  assert.equal(fe.green, false);
  assert.equal(fe.hit, null, 'short: straight blade');

  const late = setup();
  toDecide(late.game, 4);
  const sl = late.game.state;
  const fromL = follow(late.game, 800);
  const launchL = sl.startAt + sl.script.t0 + sl.script.stepMs + 200;
  press(late.game, fromL, launchL, 'attack');
  const r = late.store.results()[0];
  assert.equal(r.result, 'late');
  assert.ok(r.deltaMs > 0);
  assert.equal(sl.banner, `${r.deltaMs <= 200 ? '조금 늦었어' : '늦었어'} +${Math.round(r.deltaMs)}ms`);
  const fl = frameAt(sl, launchL + 300);
  assert.equal(fl.red, false);
  assert.equal(fl.green, false);
});

test('defense: hidden at t0 - 100, visible 5 s later -> that round is voided and restarts at ready', () => {
  const { store, game } = setup();
  toDecide(game, 4);
  const s = game.state;
  const hideAt = s.startAt + s.script.t0 - 100;
  run(game, 800, hideAt);
  game.setHidden(true, hideAt);
  assert.equal(game.state.phase, 'ready');
  game.setHidden(false, hideAt + 5000);
  assert.equal(store.results().length, 0);
  assert.equal(game.state.round, 0);
  const back = hideAt + 5000;
  run(game, back, back + 799);
  assert.equal(game.state.phase, 'ready');
  game.tick(back + 800);
  assert.equal(game.state.phase, 'decide');
  assert.equal(game.state.startAt, back + 800);
  assert.equal(store.results().length, 0);
  // the restarted round is judged on its own (new) script
  const from = follow(game, back + 800);
  const launch = idealAbs(game.state);
  press(game, from, launch, 'attack');
  assert.equal(store.results().length, 1);
  assert.equal(store.results()[0].result, 'ontime');
});

test('defense: one step forward before t0 (gap within lunge + tol) -> coach scores, green lamp', () => {
  const { store, game } = setup();
  toDecide(game, 4);
  const s = game.state;
  press(game, 800, 900, 'right'); // lands at 1240, well before t0 and before the coach's first repositioning
  run(game, 900, 1239);
  assert.equal(s.phase, 'decide');
  game.tick(1240);
  assert.equal(s.phase, 'act');
  assert.equal(s.actAt, 1240);
  run(game, 1240, 1700);
  const rs = store.results();
  assert.equal(rs.length, 1);
  assert.deepEqual(rs[0], { t: 1700000000000, sid: game.state.sid, stage: 4, mode: 'defense', result: 'coachScores' });
  assert.equal(s.banner, '코치 점수! 너무 가까웠어');
  const after = frameAt(s, 1700 + 1000);
  assert.equal(after.green, true);
  assert.equal(after.red, false);
  assert.ok(after.coachLunge);
  assert.equal(frameAt(s, s.actAt + 10).green, false, 'green lights at the coach lunge contact');
});

test('defense: no launch by t0 + stepMs + 600 -> coach scores', () => {
  const { store, game } = setup();
  toDecide(game, 5);
  const s = game.state;
  const limit = s.startAt + s.script.t0 + s.script.stepMs + 600;
  run(game, 800, limit - 1);
  assert.equal(store.results().length, 0);
  game.tick(limit);
  assert.equal(store.results()[0].result, 'coachScores');
  assert.equal(s.banner, '코치 점수!');
  assert.equal(s.actAt, limit);
});

test('defense: moves are one measured step each, locked out for 340 ms, and count once completed', () => {
  const { game } = setup();
  toDecide(game, 4);
  const s = game.state;
  press(game, 800, 900, 'left');
  game.handle({ action: 'left', t: 1000 }); // inside the lockout: ignored
  assert.equal(s.moves.length, 1);
  const f0 = frameAt(s, 1100);
  assert.equal(f0.playerX, 0, 'not completed yet');
  const f1 = frameAt(s, 1240);
  assert.equal(f1.playerX, -s.rig.step1);
  near(f1.d, s.script.coachX(1240 - 800) + STEP, 1e-9);
  press(game, 1000, 1240, 'right');
  assert.equal(s.moves.length, 2);
  assert.equal(frameAt(s, 1580).playerX, 0);
  assert.equal(s.phase, 'decide', 'back at the start: no coach attack');
  // attack and number keys from attack mode are not moves
  game.handle({ action: 'lunge', t: 1600 });
  assert.equal(s.phase, 'decide');
});

test('defense: when the ideal launch has no bracket (player moved), the banner has no ms and the record no deltaMs', () => {
  let found = false;
  for (let seed = 1; seed <= 60 && !found; seed++) {
    const store = createStore(mem());
    const game = createGame({ store, rand: rng(seed), now: () => 1 });
    toDecide(game, 4);
    const s = game.state;
    const from = follow(game, 800);
    const back = s.startAt + s.script.t0 - 300; // a step back that lands inside the ideal search window
    press(game, from, back, 'left');
    if (idealBracketed({ playerToeX: (x) => playerToeAt(s, x), script: s.script, distances: s.distances })) continue;
    found = true;
    press(game, back, s.startAt + s.script.t0 + 100, 'attack');
    const r = store.results()[0];
    assert.equal('deltaMs' in r, false);
    assert.ok(['정확해!', '조금 늦었어', '늦었어', '조금 일러', '너무 일러',
      '멀어서 안 닿았어!\n너무 뒤로 갔어'].includes(s.banner), s.banner);
  }
  assert.ok(found, 'some seed clamps the ideal launch');
});

test('defenseBanner wording', () => {
  assert.equal(defenseBanner({ result: 'ontime', deltaMs: 12.3 }, true), '정확해! +12ms');
  assert.equal(defenseBanner({ result: 'ontime', deltaMs: -3.6 }, true), '정확해! -4ms');
  assert.equal(defenseBanner({ result: 'late', deltaMs: 140 }, true), '조금 늦었어 +140ms');
  assert.equal(defenseBanner({ result: 'late', deltaMs: 200 }, true), '조금 늦었어 +200ms');
  assert.equal(defenseBanner({ result: 'late', deltaMs: 201 }, true), '늦었어 +201ms');
  assert.equal(defenseBanner({ result: 'late', deltaMs: 350 }, false), '늦었어');
  assert.equal(defenseBanner({ result: 'early', deltaMs: -200 }, true), '조금 일러 -200ms');
  assert.equal(defenseBanner({ result: 'early', deltaMs: -150 }, false), '조금 일러');
  assert.equal(defenseBanner({ result: 'early', deltaMs: -210 }, true), '너무 일러 -210ms');
  assert.equal(defenseBanner({ result: 'early', deltaMs: -210 }, false), '너무 일러');
  assert.equal(defenseBanner({ result: 'early', deltaMs: 40 }, true), '조금 일러', 'contradicting sign: no ms, gentle word');
  assert.equal(defenseBanner({ result: 'coachScores', deltaMs: null }, true), '코치 점수!');
  assert.equal(defenseBanner({ result: 'coachScores', deltaMs: null }, true, true), '코치 점수! 너무 가까웠어');
});

test('defense: 10 rounds -> summary counting ontime as correct', () => {
  let n = 0;
  const rs = playDefense(4, 1, (s) => [...followPlan(s),
    { s: (st) => idealS(st) - (n++ % 2 === 0 ? 0 : 300), action: 'attack' }]);
  assert.equal(rs.length, 10);
  assert.ok(rs.every((r) => r.mode === 'defense' && r.stage === 4));
  assert.deepEqual(rs.map((r) => r.result), Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? 'ontime' : 'early')));
  assert.equal(rs.filter((r) => r.result === 'ontime').length, 5);
});

test('defense: the coach repositions 0-2 times per round; the frame and pose follow him', () => {
  const store = createStore(mem());
  const game = createGame({ store, rand: rng(1), now: () => 1 });
  toDecide(game, 4);
  const s = game.state;
  assert.deepEqual(s.script.steps.map((x) => x.dir), [1], 'seed 1, round 1: one step back');
  const st = s.script.steps[0];
  const mid = 800 + st.s + s.script.stepMs / 2;
  run(game, 800, mid);
  const f = frameAt(s, mid);
  near(f.d, s.script.coachX(st.s + s.script.stepMs / 2), 1e-9);
  assert.notDeepEqual(f.coachPose, s.coachRig.keyframes.guard, 'the step back is animated');
  const after = frameAt(s, 800 + st.s + s.script.stepMs + 10);
  assert.deepEqual(after.coachPose, s.coachRig.keyframes.guard);
  assert.ok(after.d > 200 + 28 - 9, 'he is a step farther away');
});

// ---- defense: no timing-free wins (final review, finding 1) ----

for (const stage of [4, 5]) {
  test(`defense stage ${stage}: one step in, then attack -> coach scores, never ontime`, () => {
    for (let seed = 1; seed <= 20; seed++) {
      const store = createStore(mem());
      const game = createGame({ store, rand: rng(seed), now: () => 1 });
      toDecide(game, stage);
      press(game, 800, 900, 'right'); // lands at 1240 (script 440), before any repositioning
      press(game, 900, 1300, 'attack');
      const rs = store.results();
      assert.equal(rs.length, 1, `seed ${seed}`);
      assert.equal(rs[0].result, 'coachScores', `seed ${seed}`);
      assert.equal(game.state.banner, '코치 점수! 너무 가까웠어');
    }
  });

  test(`defense stage ${stage}: right + attack 10 ms later before t0 -> never ontime`, () => {
    for (let seed = 1; seed <= 20; seed++) {
      for (const at of [300, 1000, 1400]) {
        const store = createStore(mem());
        const game = createGame({ store, rand: rng(seed), now: () => 1 });
        toDecide(game, stage);
        press(game, 800, 800 + at, 'right');
        press(game, 800 + at, 800 + at + 10, 'attack');
        run(game, 800 + at + 10, 800 + at + MOVE_MS + 20); // the queued lunge goes as the step lands
        const s = game.state;
        const r = store.results()[0];
        assert.notEqual(r.result, 'ontime', `seed ${seed} at ${at}`);
        // the step counts in full (the lunge waited for it)
        near(playerToeAt(s, at + MOVE_MS), STEP, 1e-9);
      }
    }
  });

  test(`defense stage ${stage}: right, then attack late in the step while the coach is idle -> coach scores`, () => {
    const store = createStore(mem());
    const game = createGame({ store, rand: rng(1), now: () => 1 });
    toDecide(game, stage);
    press(game, 800, 900, 'right');
    press(game, 900, 900 + 300, 'attack'); // queued: lunges as the step lands, gap ~ 200 - 28, within lunge + tol
    run(game, 900 + 300, 900 + MOVE_MS + 20);
    assert.equal(store.results()[0].result, 'coachScores');
  });

  test(`defense stage ${stage}: 10 rounds per strategy (seed 7): only timing earns ontime`, () => {
    const count = (rs) => rs.filter((r) => r.result === 'ontime').length;
    // follow the coach, attack at the ideal time: every round
    const good = playDefense(stage, 7, (s) => [...followPlan(s), { s: idealS, action: 'attack' }]);
    assert.equal(count(good), 10);
    assert.equal(starsFor(good), 3);
    // stand still, attack at the ideal time: ontime unless the coach stepped back and stayed back
    let stayedBack = 0;
    const still = playDefense(stage, 7, (s) => {
      if (s.script.offsetAt(s.script.t0) > 0) stayedBack++;
      return [{ s: idealS, action: 'attack' }];
    });
    assert.equal(count(still), 10 - stayedBack);
    assert.ok(count(still) >= 5, `mostly ontime: ${count(still)}`);
    // step in, attack: never
    const stepIn = playDefense(stage, 7, () => [{ s: 200, action: 'right' }, { s: 700, action: 'attack' }]);
    assert.equal(count(stepIn), 0);
    assert.ok(stepIn.every((r) => r.result === 'coachScores'));
    assert.equal(starsFor(stepIn), 0);
    // spam right + attack 10 ms apart: never
    let k = 0;
    const spam = playDefense(stage, 7, () => {
      const at = 300 + 100 * (k++ % 10);
      return [{ s: at, action: 'right' }, { s: at + 10, action: 'attack' }];
    });
    assert.equal(count(spam), 0);
    assert.equal(starsFor(spam), 0);
  });
}

test('defense: a tick gap over 250 ms during a live round voids it (no record, new script, ready)', () => {
  const { store, game } = setup();
  toDecide(game, 4);
  run(game, 800, 1500);
  const old = game.state.script;
  const stallEnd = 1500 + MAX_TICK_GAP_MS + 1;
  game.tick(stallEnd);
  assert.equal(game.state.phase, 'ready');
  assert.notEqual(game.state.script, old);
  assert.equal(game.state.readyAt, stallEnd);
  game.handle({ action: 'attack', t: stallEnd }); // a press during the stall is not judged
  assert.equal(store.results().length, 0);
  assert.equal(game.state.round, 0);
  run(game, stallEnd, stallEnd + 800);
  assert.equal(game.state.phase, 'decide');
  assert.equal(game.state.startAt, stallEnd + 800);
});

test('attack mode: a tick gap still only rebases', () => {
  const { game } = setup();
  toDecide(game, 2);
  run(game, 800, 1000);
  game.tick(1400);
  assert.equal(game.state.phase, 'decide');
  assert.equal(game.state.deadline, 4800 + 400);
});

test('attackBanner: short within 30 cm is gentle, farther is plain', () => {
  assert.equal(attackBanner({ result: 'short', missCm: 12 }), '조금 멀어!');
  assert.equal(attackBanner({ result: 'short', missCm: 30 }), '조금 멀어!');
  assert.equal(attackBanner({ result: 'short', missCm: 31 }), '멀어!');
  assert.equal(attackBanner({ result: 'touch', missCm: 0 }), '투셰!');
  assert.equal(attackBanner({ result: 'jam', missCm: 0 }), '너무 가까워!');
});

// ---- 재보기 (measure)

test('measure (stage 3): the arm extends alone, holds, returns; once per round; the answer is still open', () => {
  const { game } = setup();
  toDecide(game, 3);
  const { rig } = game.state;
  game.handle({ action: 'measure', t: 900 });
  assert.equal(game.state.phase, 'decide');
  assert.equal(game.state.measureAt, 900);
  const hold = frameAt(game.state, 900 + MEASURE_OUT_MS + 10);
  assert.deepEqual(hold.measuring, { holding: true });
  assert.deepEqual(hold.pose.tip, rig.keyframes.ext.tip, 'arm fully out');
  assert.deepEqual(hold.pose.fA, rig.keyframes.guard.fA, 'feet stay put');
  const back = frameAt(game.state, 900 + MEASURE_MS);
  assert.equal(back.measuring, null);
  assert.deepEqual(back.pose, rig.keyframes.guard);
  game.handle({ action: 'measure', t: 2000 });
  assert.equal(game.state.measureAt, 900, 'second measure in the round is ignored');
});

test('measure: a correct answer after it is recorded as measured and scores half', () => {
  const { store, game } = setup();
  toDecide(game, 3);
  const correct = correctAction(game.state.d, DEFAULTS.distances);
  game.handle({ action: 'measure', t: 900 });
  game.handle({ action: correct, t: 1500 });
  const [r] = store.results();
  assert.equal(r.measured, true);
  assert.equal(r.choice, correct);
  assert.equal(game.state.correctCount, 1);
  assert.equal(game.state.score, 0.5);
  run(game, 1500, 6000);
  assert.equal(game.state.round, 1);
  assert.equal(game.state.measureAt, null, 'the next round starts unmeasured');
});

test('measure is ignored in side-view stages and in defense', () => {
  for (const stage of [1, 2, 5]) {
    const { game } = setup();
    toDecide(game, stage);
    game.handle({ action: 'measure', t: 900 });
    assert.ok(game.state.measureAt == null, `stage ${stage}`);
    assert.equal(game.state.phase, 'decide');
  }
});

// ---- stage 4: follow hints and the "too far" verdict

/** A stage-4 game whose first round has the coach step back once and stay back. */
function backedOffRound() {
  for (let seed = 1; seed < 500; seed++) {
    const store = createStore(mem());
    const game = createGame({ store, rand: rng(seed), now: () => 1700000000000 });
    toDecide(game, 4);
    const { steps } = game.state.script;
    if (steps.length === 1 && steps[0].dir === 1) return { store, game };
  }
  throw new Error('no backed-off round found');
}

test('stage 4 hint: "따라가!" from the coach\'s back step until the player follows; none in stage 5', () => {
  const { game } = backedOffRound();
  const { script, startAt } = game.state;
  const st = script.steps[0];
  assert.equal(defenseHint(game.state, startAt + st.s - 1), null, 'before he moves');
  assert.equal(defenseHint(game.state, startAt + st.s + 1), '따라가! →');
  run(game, 800, startAt + st.s + 400);
  game.handle({ action: 'right', t: startAt + st.s + 400 });
  assert.equal(defenseHint(game.state, startAt + st.s + 401), null, 'gone on the press');
  game.state.cfg = STAGES[5];
  game.state.moves = [];
  assert.equal(defenseHint(game.state, startAt + st.s + 401), null, 'stage 5 has no hints');
});

test('stage 4: not following a coach who backed off -> "멀어서 안 닿았어!", recorded far, no ms', () => {
  const { store, game } = backedOffRound();
  const { script, startAt } = game.state;
  const t = startAt + script.t0 + 100; // the best moment, but from too far
  run(game, 800, t);
  game.handle({ action: 'attack', t });
  assert.equal(game.state.judgment.result, 'early');
  assert.equal(game.state.banner, '멀어서 안 닿았어!\n코치가 물러나면 따라가');
  const [r] = store.results();
  assert.equal(r.far, 'didNotFollow');
  assert.equal(r.deltaMs, undefined);
});

test('stage 4: following him and launching on time wins', () => {
  const { game } = backedOffRound();
  const { script, startAt } = game.state;
  const follow = startAt + script.steps[0].s + script.stepMs + 300;
  run(game, 800, follow);
  game.handle({ action: 'right', t: follow });
  const t = startAt + script.t0 + 60;
  run(game, follow, t);
  game.handle({ action: 'attack', t });
  assert.equal(game.state.judgment.result, 'ontime', game.state.banner);
});

test('defense: attack pressed mid-step lunges as the step lands; the step counts in full', () => {
  const { game } = backedOffRound();
  const { script, startAt } = game.state;
  const follow = startAt + script.steps[0].s + script.stepMs + 300;
  press(game, 800, follow, 'right');
  press(game, follow, follow + 50, 'attack');
  assert.equal(game.state.launchS, null, 'queued, not launched yet');
  assert.equal(game.state.pendingLaunchS, follow - startAt + MOVE_MS);
  game.handle({ action: 'left', t: follow + 100 });
  assert.equal(game.state.moves.length, 1, 'no more moves once the lunge is queued');
  run(game, follow + 50, follow + MOVE_MS + 20);
  assert.equal(game.state.launchS, follow - startAt + MOVE_MS);
  assert.equal(game.state.moves[0].frac, undefined, 'not cut short');
  assert.equal(game.state.judgment.far ?? null, null);
  assert.ok(!game.state.banner.startsWith('멀어서'), game.state.banner); // too early, but not too far
});

test('defense: attacking as the coach steps back in (a repositioning step) is judged like his entrance, not a coach score', () => {
  let found = 0;
  for (let seed = 1; seed < 400 && found < 5; seed++) {
    const store = createStore(mem());
    const game = createGame({ store, rand: rng(seed), now: () => 1 });
    toDecide(game, 4);
    const s = game.state, st = s.script.steps;
    if (st.length !== 2) continue;
    found++;
    const follow = s.startAt + st[0].s + s.script.stepMs + 200;
    press(game, 800, follow, 'right');
    assert.equal(defenseHint(s, s.startAt + st[1].s + 50), null, 'no "물러나" while he is coming in');
    const at = s.startAt + st[1].s + 100;
    press(game, follow, at, 'attack');
    run(game, at, at + 600);
    assert.equal(s.coachLungeS, null, `seed ${seed}: the coach did not score`);
    assert.equal(store.results()[0].result, 'ontime', `seed ${seed}: ${s.banner}`);
  }
  assert.equal(found, 5);
});

// ---- stage 4 distance guide ----
test('stage 4 has the guide, no other stage does', () => {
  assert.equal(STAGES[4].guide, true);
  for (const n of [1, 2, 3, 5]) assert.ok(!STAGES[n].guide, `stage ${n}`);
});

// hand-built state: player toe at 0 (no moves), coach surface at a fixed gap
const gs = (gap, over = {}) => ({
  cfg: STAGES[4], phase: 'decide', startAt: 0, distances: DEFAULTS.distances, moves: [], encroach: false,
  launchS: null, coachLungeS: null, script: { t0: 5000, coachX: () => gap }, ...over,
});

test('distanceGuide: zones from the judged gap; null after t0 and on other stages', () => {
  assert.deepEqual(distanceGuide(gs(186), 100), { d: 186, reach: 186, wait: 214, zone: 'danger' });
  assert.equal(distanceGuide(gs(186.5), 100).zone, 'wait');
  assert.equal(distanceGuide(gs(200.5), 100).zone, 'wait');
  assert.equal(distanceGuide(gs(214), 100).zone, 'wait');
  assert.equal(distanceGuide(gs(214.5), 100).zone, 'far');
  // a completed advance (adv1 - lunge = 28 cm) is counted, a step still in motion is not
  assert.equal(distanceGuide(gs(195, { moves: [{ s: 0, dir: 1, end: 340 }] }), 400).zone, 'danger');
  assert.equal(distanceGuide(gs(195, { moves: [{ s: 0, dir: 1, end: 340 }] }), 200).zone, 'wait');
  assert.equal(distanceGuide(gs(195), 5000), null, 'from t0 on');
  assert.equal(distanceGuide(gs(195, { cfg: STAGES[5] }), 100), null);
  assert.equal(distanceGuide(gs(195, { phase: 'result' }), 100), null, 'no encroach: no guide in result');
});

test('distanceGuide stays on through act/result after an encroach loss', () => {
  const { game } = setup();
  toDecide(game, 4);
  const s = game.state;
  press(game, 800, 900, 'right'); // one step in before t0: the coach scores with encroach
  run(game, 900, 1239);
  game.tick(1240);
  assert.equal(s.phase, 'act');
  assert.equal(s.encroach, true);
  assert.equal(distanceGuide(s, 1240).zone, 'danger');
  run(game, 1240, 4000);
  assert.equal(s.phase, 'result');
  assert.equal(distanceGuide(s, 4000).zone, 'danger');
});

test('distanceGuide: a player who never moves stays in "wait" unless the coach has stepped away (level-4)', () => {
  const seen = {};
  for (let seed = 1; seed <= 50; seed++) {
    const script = defenseScript(rng(seed), DEFAULTS.distances, 4);
    const state = gs(0, { script });
    for (let t = 0; t < script.t0; t += 50) {
      const g = distanceGuide(state, t);
      const stepped = script.offsetAt(t) > 1e-9; // coach retreated one step: the gap grew by stepLen
      const k = `${stepped ? 'away' : 'home'} ${g.zone}`;
      seen[k] = (seen[k] ?? 0) + 1;
      assert.notEqual(g.zone, 'danger', `seed ${seed} t ${t} d ${g.d}`);
      if (!stepped) assert.equal(g.zone, 'wait', `seed ${seed} t ${t} d ${g.d}`);
    }
  }
  assert.ok(seen['home wait'] > 0 && seen['away far'] > 0, JSON.stringify(seen));
});

// ---- drill mode ----

const parryKey = (a) => (a.line === 'inside' ? 'left' : 'right');

/** One stage-6 round played perfectly (parry in the window, Enter `gap` ms later); returns the t of the Enter. */
function playDrillRound(game, gap) {
  const a = game.state.drill.attack, t0 = game.state.startAt;
  game.handle({ action: parryKey(a), t: t0 + a.windowS + 10 });
  game.handle({ action: 'attack', t: t0 + a.windowS + 10 + gap });
  return t0 + a.windowS + 10 + gap;
}

test('drill stages come from the table', () => {
  assert.deepEqual(Object.keys(STAGES).map(Number), [1, 2, 3, 4, 5, 6, 7, 8]);
  for (const n of [6, 7, 8]) assert.deepEqual(STAGES[n], { view: 'pov', bands: false, mode: 'drill', limitMs: null });
  assert.deepEqual(DRILL_KEYS, { left: 'quarte', right: 'sixte', circle: 'circleSixte', attack: 'riposte' });
});

test('stage 6 round: the right parry key, then Enter 240 ms later -> touch and a drill record', () => {
  const { store, game } = setup();
  toDecide(game, 6);
  const R = game.state.drill, a = R.attack, t0 = game.state.startAt;
  const key = a.line === 'inside' ? 'left' : 'right';
  game.handle({ action: key, t: t0 + a.windowS + 10 });
  game.handle({ action: 'attack', t: t0 + a.windowS + 250 });
  assert.equal(game.state.phase, 'act');
  assert.equal(game.state.banner, '투셰!\n탁-쿡 0.24초');
  const [r] = store.results();
  assert.deepEqual({ ...r, t: 0 }, { t: 0, sid: game.state.sid, stage: 6, mode: 'drill', ok: true, lines: R.lines, conn: [240] });
  assert.equal(game.state.correctCount, 1);
  assert.equal(game.state.score, 1);
});

test('a failed round records fail and step', () => {
  const { store, game } = setup();
  toDecide(game, 6);
  const a = game.state.drill.attack, t0 = game.state.startAt;
  const wrong = a.line === 'inside' ? 'right' : 'left';
  game.handle({ action: wrong, t: t0 + a.windowS + 10 });
  assert.equal(game.state.phase, 'act');
  const [r] = store.results();
  assert.equal(r.ok, false);
  assert.equal(r.fail, 'wrong');
  assert.equal(r.step, 1);
  assert.equal(r.mode, 'drill');
  assert.equal(game.state.correctCount, 0);
});

test('10 perfect stage 6 rounds: summary with connection stats, and 7 unlocks', () => {
  const { store, game } = setup();
  game.start(6);
  let t = 0;
  game.tick(t);
  for (let i = 0; i < 10; i++) {
    const target = game.state.readyAt + 800;
    while (t < target) { t = Math.min(t + 16, target); game.tick(t); }
    assert.equal(game.state.phase, 'decide');
    t = playDrillRound(game, 200);
    while (game.state.phase !== 'summary' && game.state.round === i) { t += 16; game.tick(t); }
  }
  assert.equal(game.state.phase, 'summary');
  assert.equal(game.state.summary.correct, 10);
  assert.deepEqual(game.state.summary.conn, { avgMs: 200, bestMs: 200 });
  const sid = game.state.sid;
  assert.ok(nextUnlocks(store.loadSettings(), sessionRecords(store.results(), sid)).unlocked.includes(7));
});

test('tier from the best stars on that stage', () => {
  const storage = mem();
  const seed = createStore(storage);
  for (let i = 0; i < 10; i++) seed.addResult({ t: 1, sid: 'old', stage: 6, mode: 'drill', ok: true, lines: ['inside'], conn: [200] });
  const { game } = setup(storage);
  game.start(6);
  assert.equal(game.state.tier, TIERS[2]);
  game.start(7);
  assert.equal(game.state.tier, TIERS[0]);
});

test('hiding the page mid-attack voids the drill round', () => {
  const { store, game } = setup();
  toDecide(game, 6);
  const old = game.state.drill, t0 = game.state.startAt;
  game.setHidden(true, t0 + old.attack.startS + 100);
  assert.equal(game.state.phase, 'ready');
  assert.equal(store.results().length, 0);
  assert.notEqual(game.state.drill, old);
  game.setHidden(false, t0 + 5000);
  run(game, t0 + 5000, t0 + 5000 + old.attack.arriveS + 100);
  assert.deepEqual(store.results().filter((r) => r.fail === 'late'), []);
});

test('a tick gap during a live drill round voids it', () => {
  const { store, game } = setup();
  toDecide(game, 6);
  const old = game.state.drill;
  game.tick(800 + MAX_TICK_GAP_MS + 100);
  assert.equal(game.state.phase, 'ready');
  assert.equal(store.results().length, 0);
  assert.notEqual(game.state.drill, old);
});

test('a missed parry times out as late; frameAt shows the banner from contact', () => {
  const { store, game } = setup();
  toDecide(game, 6);
  const a = game.state.drill.attack, t0 = game.state.startAt;
  run(game, 800, t0 + a.arriveS + 20);
  assert.equal(game.state.phase, 'act');
  assert.equal(store.results()[0].fail, 'late');
  assert.equal(frameAt(game.state, t0 + a.arriveS - 1).banner, null);
  const after = frameAt(game.state, t0 + a.arriveS + 10);
  assert.equal(after.banner, game.state.banner);
  near(after.contactAge, 10, 0.001);
  assert.equal(frameAt(game.state, t0 - 100).banner, null);
});

test('↓ is ignored in stages 4 and 6; ←/→ still move in stage 4', () => {
  const { game } = setup();
  toDecide(game, 4);
  game.handle({ action: 'circle', t: game.state.startAt + 10 });
  assert.deepEqual(game.state.moves, []);
  game.handle({ action: 'right', t: game.state.startAt + 20 });
  assert.equal(game.state.moves.length, 1);
  toDecide(game, 6);
  const a = game.state.drill.attack;
  game.handle({ action: 'circle', t: game.state.startAt + a.windowS + 10 });
  assert.equal(game.state.phase, 'decide');
});
