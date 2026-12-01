import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../app/src/store.js';
import { starsFor, nextUnlocks, setLock, bestFor, sessionRecords, TRACKS, ALL_STAGES, MAX_STAGE, isOpen } from '../app/src/progress.js';

const attack = (n, correctN, stage = 1, sid = 's') => Array.from({ length: n }, (_, i) => ({
  sid, stage, mode: 'attack', correct: 'lunge', choice: i < correctN ? 'lunge' : 'ext',
}));
const defense = (n, ok, stage = 4, sid = 's') => Array.from({ length: n }, (_, i) => ({
  sid, stage, mode: 'defense', result: i < ok ? 'ontime' : 'late',
}));

const drill = (n, ok, stage = 6, sid = 's') => Array.from({ length: n }, (_, i) => ({ sid, stage, mode: 'drill', ok: i < ok, conn: [] }));

test('starsFor: 1 star at 6, 2 at 8, 3 at 10', () => {
  assert.equal(starsFor(attack(10, 5)), 0);
  assert.equal(starsFor(attack(10, 6)), 1);
  assert.equal(starsFor(attack(10, 8)), 2);
  assert.equal(starsFor(attack(10, 10)), 3);
});

test('starsFor: defense counts ontime; timeout counts wrong', () => {
  assert.equal(starsFor(defense(10, 8)), 2);
  assert.equal(starsFor([...attack(9, 9), { stage: 2, mode: 'attack', correct: 'lunge', choice: null, timeout: true }]), 2);
});

test('8/10 at stage 1 unlocks stage 2', () => {
  const next = nextUnlocks(DEFAULTS, attack(10, 8));
  assert.deepEqual(next.unlocked, [1, 2]);
  assert.deepEqual(DEFAULTS.unlocked, [1]); // input not mutated
});

test('parentLocks[2] blocks the unlock; 7/10 does not unlock', () => {
  assert.deepEqual(nextUnlocks({ ...DEFAULTS, parentLocks: { 2: true } }, attack(10, 10)).unlocked, [1]);
  assert.deepEqual(nextUnlocks(DEFAULTS, attack(10, 7)).unlocked, [1]);
});

test('no unlock past the end of a track, no duplicates, empty records are a no-op', () => {
  assert.deepEqual(nextUnlocks(DEFAULTS, defense(10, 10, 5)).unlocked, [1]);
  assert.deepEqual(nextUnlocks({ ...DEFAULTS, unlocked: [1, 7, 8] }, drill(10, 10, 8)).unlocked, [1, 7, 8]);
  const s = { ...DEFAULTS, unlocked: [1, 2] };
  assert.deepEqual(nextUnlocks(s, attack(10, 9)).unlocked, [1, 2]);
  assert.deepEqual(nextUnlocks(DEFAULTS, []).unlocked, [1]);
});

test('setLock: lock removes and blocks; unlock opens and clears', () => {
  const s = { ...DEFAULTS, unlocked: [1, 2, 3] };
  const locked = setLock(s, 2, true);
  assert.deepEqual(locked.unlocked, [1, 3]);
  assert.equal(locked.parentLocks[2], true);
  const open = setLock(locked, 2, false);
  assert.deepEqual(open.unlocked, [1, 2, 3]);
  assert.equal(open.parentLocks[2], undefined);
  assert.deepEqual(setLock(s, 1, true).unlocked, [1, 2, 3]); // stage 1 is always open
});

test('bestFor: max correct per session, by stage; records without sid ignored', () => {
  const all = [...attack(10, 5, 1, 'a'), ...attack(10, 9, 1, 'b'), ...attack(10, 10, 2, 'c'),
    { stage: 1, mode: 'attack', correct: 'lunge', choice: 'lunge' }];
  assert.equal(bestFor(all, 1), 9);
  assert.equal(bestFor(all, 2), 10);
  assert.equal(bestFor(all, 3), null);
  assert.equal(sessionRecords(all, 'b').length, 10);
});

test('a measured correct answer scores half in stars, unlocks and best', () => {
  const recs = (n, m) => Array.from({ length: 10 }, (_, i) => ({
    sid: 's', stage: 3, mode: 'attack', choice: 'lunge', correct: i < n ? 'lunge' : 'ext', ...(i < m ? { measured: true } : {}) }));
  assert.equal(starsFor(recs(10, 0)), 3);
  assert.equal(starsFor(recs(10, 1)), 2, '9.5 is not 10');
  assert.equal(starsFor(recs(9, 4)), 1, '9 correct, 4 measured -> 7');
  assert.equal(bestFor(recs(9, 4), 3), 7);
});

test('tracks: 1-5 and 6-8; stage 6 open by default and lockable', () => {
  assert.deepEqual(TRACKS, [[1, 2, 3, 4, 5], [6, 7, 8]]);
  assert.equal(MAX_STAGE, 8);
  assert.deepEqual(ALL_STAGES.filter((s) => isOpen(DEFAULTS, s)), [1, 6]);
  const locked = setLock(DEFAULTS, 6, true);
  assert.equal(isOpen(locked, 6), false);
  assert.equal(isOpen(setLock(locked, 6, false), 6), true);
  assert.equal(isOpen(setLock(DEFAULTS, 1, true), 1), true);
});

test('unlocks stay inside a track; drill records score by ok', () => {
  const s = { ...DEFAULTS, unlocked: [1, 2, 3, 4, 5] };
  assert.deepEqual(nextUnlocks(s, attack(10, 10, 5)).unlocked, [1, 2, 3, 4, 5], '5 does not open 6 or 7');
  assert.deepEqual(nextUnlocks(DEFAULTS, drill(10, 8, 6)).unlocked, [1, 7]);
  assert.deepEqual(nextUnlocks({ ...DEFAULTS, unlocked: [1, 7] }, drill(10, 8, 7)).unlocked, [1, 7, 8]);
  assert.deepEqual(nextUnlocks({ ...DEFAULTS, unlocked: [1, 7, 8] }, drill(10, 10, 8)).unlocked, [1, 7, 8]);
  assert.deepEqual(nextUnlocks({ ...DEFAULTS, parentLocks: { 7: true } }, drill(10, 9, 6)).unlocked, [1]);
  assert.equal(starsFor(drill(10, 8)), 2);
  assert.equal(bestFor(drill(10, 7), 6), 7);
});
