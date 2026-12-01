import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, createStore, drillTrendLines, FAIL_LABELS } from '../app/src/store.js';

const mem = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
};
const throwing = () => ({
  getItem() { throw new Error('denied'); },
  setItem() { throw new Error('denied'); },
});

test('throwing storage: defaults, in-memory save works', () => {
  const s = createStore(throwing());
  assert.deepEqual(s.loadSettings(), DEFAULTS);
  const next = { ...DEFAULTS, height: 130 };
  assert.equal(s.saveSettings(next).ok, true);
  assert.equal(s.loadSettings().height, 130);
  s.addResult({ t: 1, stage: 1, mode: 'attack', result: 'touch' });
  assert.equal(s.results().length, 1);
});

test('missing storage (undefined) falls back to memory', () => {
  const s = createStore(null);
  assert.deepEqual(s.loadSettings(), DEFAULTS);
});

test('loadSettings returns a deep copy', () => {
  const s = createStore(mem());
  const a = s.loadSettings();
  a.distances.ext = 1;
  a.unlocked.push(9);
  assert.equal(DEFAULTS.distances.ext, 115);
  assert.deepEqual(DEFAULTS.unlocked, [1]);
  assert.equal(s.loadSettings().distances.ext, 115);
});

test('corrupt JSON falls back to defaults; partial merges over defaults', () => {
  const st = mem();
  st.setItem('fencing.settings', '{nope');
  assert.deepEqual(createStore(st).loadSettings(), DEFAULTS);
  st.setItem('fencing.settings', JSON.stringify({ height: 130, distances: { ext: 120 } }));
  const l = createStore(st).loadSettings();
  assert.equal(l.height, 130);
  assert.deepEqual(l.distances, { ...DEFAULTS.distances, ext: 120 });
  assert.equal(l.nickname, '선수');
});

test('save persists and round trips', () => {
  const st = mem();
  const s = createStore(st);
  const next = { ...DEFAULTS, nickname: 'Jo', unlocked: [1, 2] };
  assert.deepEqual(s.saveSettings(next), { ok: true });
  assert.deepEqual(createStore(st).loadSettings(), next);
});

test('invalid settings rejected, old values kept, nothing written', () => {
  const st = mem();
  const s = createStore(st);
  const bad = { ...DEFAULTS, distances: { ...DEFAULTS.distances, lunge: 110 } };
  const r = s.saveSettings(bad);
  assert.equal(r.ok, false);
  assert.ok(r.error.length > 0);
  assert.equal(s.loadSettings().distances.lunge, 172);
  assert.equal(st.m.size, 0);
});

test('blank, zero, non-integer, out-of-range values rejected', () => {
  const s = createStore(mem());
  const d = (o) => ({ ...DEFAULTS, distances: { ...DEFAULTS.distances, ...o } });
  assert.equal(s.saveSettings(d({ ext: '' })).ok, false);
  assert.equal(s.saveSettings(d({ ext: 0 })).ok, false);
  assert.equal(s.saveSettings(d({ ext: NaN })).ok, false);
  assert.equal(s.saveSettings(d({ ext: 115.5 })).ok, false);
  assert.equal(s.saveSettings(d({ adv2: 401 })).ok, false);
  assert.equal(s.saveSettings(d({ ext: 49, lunge: 60 })).ok, false);
  assert.equal(s.saveSettings({ ...DEFAULTS, height: 89 }).ok, false);
  assert.equal(s.saveSettings({ ...DEFAULTS, height: 201 }).ok, false);
  assert.equal(s.saveSettings({ ...DEFAULTS, nickname: '' }).ok, false);
  assert.equal(s.saveSettings({ ...DEFAULTS, nickname: 'x'.repeat(13) }).ok, false);
  assert.equal(s.saveSettings({ ...DEFAULTS, nickname: 'x'.repeat(12) }).ok, true);
});

test('results stored under a separate key, capped at 2000', () => {
  const st = mem();
  const s = createStore(st);
  s.saveSettings(DEFAULTS);
  for (let i = 0; i < 2005; i++) s.addResult({ t: i, stage: 1, mode: 'attack', result: 'touch' });
  const r = createStore(st).results();
  assert.equal(r.length, 2000);
  assert.equal(r[0].t, 5);
  assert.equal(JSON.parse(st.getItem('fencing.settings')).height, 121);
});

test('exportMarkdown: title, accuracy, confusion, defense, unlocked, no nickname', () => {
  const s = createStore(mem());
  s.saveSettings({ ...DEFAULTS, nickname: 'Secretname', unlocked: [1, 2] });
  const att = (correct, choice) => ({
    t: 1, stage: 1, mode: 'attack', d: DEFAULTS.distances[correct], choice, correct,
    result: choice === correct ? 'touch' : 'short',
  });
  for (let i = 0; i < 4; i++) s.addResult(att('adv1', 'lunge'));
  for (let i = 0; i < 3; i++) s.addResult(att('adv1', 'adv1'));
  s.addResult(att('ext', 'ext'));
  s.addResult({ t: 2, stage: 2, mode: 'defense', result: 'ontime', deltaMs: -100 });
  s.addResult({ t: 3, stage: 2, mode: 'defense', result: 'late', deltaMs: 200 });
  s.addResult({ t: 4, stage: 2, mode: 'defense', result: 'coachScores' });
  const md = s.exportMarkdown('2026-11-23');
  assert.match(md, /^# 2026-11-23 거리 게임 기록/);
  assert.ok(md.includes('전진1+런지 거리를 런지로 고름 ×4'));
  assert.ok(md.includes('| 전진1+런지 | 3/7 | 43% |'));
  assert.ok(md.includes('| 익스텐션 | 1/1 | 100% |'));
  assert.ok(md.includes('150ms'));
  assert.ok(md.includes('1, 2'));
  assert.ok(!md.includes('Secretname'));
});

test('exportMarkdown with no results does not throw', () => {
  const md = createStore(mem()).exportMarkdown('2026-11-23');
  assert.ok(md.startsWith('# 2026-11-23'));
});

test('export uses 으로 particle after 익스텐션', () => {
  const s = createStore(mem());
  s.addResult({ t: 1, stage: 1, mode: 'attack', d: 172, choice: 'ext', correct: 'lunge', result: 'short' });
  assert.ok(s.exportMarkdown('2026-11-23').includes('런지 거리를 익스텐션으로 고름 ×1'));
});

test('globalThis.localStorage getter that throws does not break createStore()', () => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('SecurityError'); } });
  try {
    const s = createStore();
    assert.deepEqual(s.loadSettings(), DEFAULTS);
    assert.equal(s.saveSettings(DEFAULTS).ok, true);
  } finally {
    delete globalThis.localStorage;
  }
});

test('bad stored types fall back field-wise; unlocked:5 does not crash export', () => {
  const st = mem();
  st.setItem('fencing.settings', JSON.stringify({
    unlocked: 5, parentLocks: [1], height: 'tall', distances: { ext: 'x', lunge: 180 }, nickname: 7,
  }));
  const s = createStore(st);
  const l = s.loadSettings();
  assert.deepEqual(l.unlocked, [1]);
  assert.deepEqual(l.parentLocks, {});
  assert.equal(l.height, 121);
  assert.deepEqual(l.distances, { ...DEFAULTS.distances, lunge: 180 });
  assert.equal(l.nickname, '선수');
  assert.doesNotThrow(() => s.exportMarkdown('2026-11-23'));
  st.setItem('fencing.settings', JSON.stringify({ unlocked: [1, 9] }));
  assert.deepEqual(createStore(st).loadSettings().unlocked, [1]);
});

test('saveSettings whitelists fields and validates unlocked/parentLocks', () => {
  const st = mem();
  const s = createStore(st);
  assert.equal(s.saveSettings({ ...DEFAULTS, unlocked: 5 }).ok, false);
  assert.equal(s.saveSettings({ ...DEFAULTS, unlocked: [0] }).ok, false);
  assert.equal(s.saveSettings({ ...DEFAULTS, parentLocks: [] }).ok, false);
  assert.equal(s.saveSettings({ ...DEFAULTS, nickname: ' Jo ', extra: 'junk' }).ok, true);
  const raw = JSON.parse(st.getItem('fencing.settings'));
  assert.deepEqual(Object.keys(raw).sort(), ['distances', 'height', 'nickname', 'parentLocks', 'unlocked']);
  assert.equal(raw.nickname, 'Jo');
});

test('whitespace-only nickname rejected', () => {
  assert.equal(createStore(mem()).saveSettings({ ...DEFAULTS, nickname: '   ' }).ok, false);
});

test('setItem throws but getItem works: memory value wins', () => {
  const m = new Map();
  const st = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem() { throw new Error('quota'); } };
  const s = createStore(st);
  s.saveSettings({ ...DEFAULTS, height: 130 });
  assert.equal(s.loadSettings().height, 130);
  s.addResult({ t: 1, stage: 1, mode: 'attack', result: 'touch' });
  s.addResult({ t: 2, stage: 1, mode: 'attack', result: 'touch' });
  assert.equal(s.results().length, 2);
});

test('confusionLines: counts, order, and empty case', async () => {
  const { confusionLines } = await import('../app/src/store.js');
  assert.deepEqual(confusionLines([], DEFAULTS.distances), ['- 없음']);
  const rs = [
    { choice: 'ext', correct: 'lunge' }, { choice: 'ext', correct: 'lunge' },
    { choice: 'adv1', correct: 'lunge' }, { choice: 'lunge', correct: 'lunge' }, { choice: null, correct: 'lunge' },
  ];
  assert.deepEqual(confusionLines(rs, DEFAULTS.distances), [
    '- 런지 거리를 익스텐션으로 고름 ×2', '- 런지 거리를 전진1+런지로 고름 ×1',
  ]);
});

test('saved progress from before drills still loads; unlocked range is 1..MAX_STAGE', () => {
  const st = mem();
  st.setItem('fencing.settings', JSON.stringify({ ...DEFAULTS, unlocked: [1, 2, 3] }));
  assert.deepEqual(createStore(st).loadSettings().unlocked, [1, 2, 3]);
  assert.equal(createStore(mem()).saveSettings({ ...DEFAULTS, unlocked: [1, 7] }).ok, true);
  assert.equal(createStore(mem()).saveSettings({ ...DEFAULTS, unlocked: [1, 9] }).ok, false);
  const st2 = mem();
  st2.setItem('fencing.settings', JSON.stringify({ ...DEFAULTS, unlocked: [1, 9] }));
  assert.deepEqual(createStore(st2).loadSettings().unlocked, DEFAULTS.unlocked);
});

test('drillTrendLines: newest session first, averages, no-conn and empty cases', () => {
  const t26 = new Date(2026, 10, 26).getTime();
  const t27 = new Date(2026, 10, 27).getTime();
  const rec = (t, sid, ok, conn, stage = 6) => ({ t, sid, stage, mode: 'drill', ok, lines: 1, conn });
  const res = [
    rec(t26, 'a', true, [400, 300]), rec(t26 + 1, 'a', false, []),
    rec(t27, 'b', true, [500]), rec(t27 + 1, 'b', false, []),
  ];
  assert.deepEqual(drillTrendLines(res), [
    '- 11/27 6단계: 1/2, 평균 0.50초, 최고 0.50초',
    '- 11/26 6단계: 1/2, 평균 0.35초, 최고 0.30초',
  ]);
  assert.deepEqual(drillTrendLines([rec(t27, 'c', false, [])]), ['- 11/27 6단계: 0/1, 연결 기록 없음']);
  assert.deepEqual(drillTrendLines([]), ['- 없음']);
  assert.equal(drillTrendLines(res, 1).length, 1);
  assert.equal(FAIL_LABELS.wrong, '반대쪽');
});

test('exportMarkdown: drill section and open stages', () => {
  const s = createStore(mem());
  const rec = (ok, fail) => ({ t: 1, sid: 'x', stage: 6, mode: 'drill', ok, lines: 1, conn: ok ? [400] : [], ...(fail ? { fail } : {}) });
  for (let i = 0; i < 3; i++) s.addResult(rec(false, 'wrong'));
  for (let i = 0; i < 2; i++) s.addResult(rec(false, 'early'));
  s.addResult(rec(true));
  const md = s.exportMarkdown('2026-11-27');
  assert.ok(md.includes('## 막고 찌르기'));
  assert.ok(md.includes('- 6단계 옆으로 쳐내고 찌르기: 성공 1/6, 평균 연결 0.40초, 실패: 반대쪽 3 · 너무 일찍 2'));
  assert.ok(md.includes('## 열린 스테이지\n\n- 1, 6\n'));
  const none = createStore(mem()).exportMarkdown('2026-11-27');
  assert.ok(none.includes('## 막고 찌르기\n\n- 기록 없음'));
});
