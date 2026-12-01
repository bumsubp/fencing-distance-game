// Settings + results persistence with validation and markdown export.
// Every storage access is guarded: iPad Safari private mode throws on localStorage.

import { ACTIONS, correctAction } from './judge.js';
import { DRILLS } from './drills.js';
import { ALL_STAGES, MAX_STAGE, isOpen } from './progress.js';

export const DEFAULTS = {
  nickname: '선수',
  height: 121,
  distances: { ext: 115, lunge: 172, adv1: 200, adv2: 228 },
  unlocked: [1],
  parentLocks: {},
};

const SETTINGS_KEY = 'fencing.settings';
const RESULTS_KEY = 'fencing.results';
const MAX_RESULTS = 2000;

const LABELS = { ext: '익스텐션', lunge: '런지', adv1: '전진1+런지', adv2: '전진2+런지' };

const clone = (v) => JSON.parse(JSON.stringify(v));

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isUnlocked = (v) => Array.isArray(v) && v.every((n) => Number.isInteger(n) && n >= 1 && n <= MAX_STAGE);

function validate(s) {
  const nick = typeof s.nickname === 'string' ? s.nickname.trim() : '';
  if (nick.length < 1 || nick.length > 12) return '닉네임은 1~12자로 입력해 주세요.';
  const h = s.height;
  if (typeof h !== 'number' || !Number.isFinite(h) || h < 90 || h > 200) return '키는 90~200cm 사이로 입력해 주세요.';
  const d = s.distances || {};
  for (const a of ACTIONS) {
    const v = d[a];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 50 || v > 400) {
      return `${LABELS[a]} 거리는 50~400 사이의 정수로 입력해 주세요.`;
    }
  }
  for (let i = 1; i < ACTIONS.length; i++) {
    if (d[ACTIONS[i]] <= d[ACTIONS[i - 1]]) return '거리는 익스텐션 < 런지 < 전진1+런지 < 전진2+런지 순서로 커져야 해요.';
  }
  if (!isUnlocked(s.unlocked)) return '열린 스테이지 값이 올바르지 않아요.';
  if (!isPlainObject(s.parentLocks)) return '부모 잠금 값이 올바르지 않아요.';
  return null;
}

/** Merge stored data over DEFAULTS field-wise, dropping fields of the wrong type. */
function sanitize(stored) {
  const out = clone(DEFAULTS);
  if (typeof stored.nickname === 'string' && stored.nickname.trim().length >= 1 && stored.nickname.trim().length <= 12) {
    out.nickname = stored.nickname.trim();
  }
  if (typeof stored.height === 'number' && Number.isFinite(stored.height)) out.height = stored.height;
  if (isPlainObject(stored.distances)) {
    for (const a of ACTIONS) {
      if (typeof stored.distances[a] === 'number' && Number.isFinite(stored.distances[a])) out.distances[a] = stored.distances[a];
    }
  }
  if (isUnlocked(stored.unlocked)) out.unlocked = clone(stored.unlocked);
  if (isPlainObject(stored.parentLocks)) out.parentLocks = clone(stored.parentLocks);
  return out;
}

/** "- 런지 거리를 익스텐션으로 고름 ×3" lines, most frequent first; ["- 없음"] when there are none. */
export function confusionLines(results, distances) {
  const pairs = new Map();
  for (const r of results) {
    if (r.choice == null) continue;
    const correct = r.correct ?? correctAction(r.d, distances);
    if (correct == null || r.choice === correct) continue;
    const k = `${correct}|${r.choice}`;
    pairs.set(k, (pairs.get(k) || 0) + 1);
  }
  if (!pairs.size) return ['- 없음'];
  return [...pairs].sort((a, b) => b[1] - a[1]).map(([k, n]) => {
    const [c, ch] = k.split('|');
    return `- ${LABELS[c]} 거리를 ${LABELS[ch] ?? ch}${ch === 'ext' ? '으로' : '로'} 고름 ×${n}`;
  });
}

export const FAIL_LABELS = { wrong: '반대쪽', form: '다른 막기', early: '너무 일찍', late: '늦음', enterFirst: '막기 먼저', pause: '멈칫' };

const sec = (ms) => (ms / 1000).toFixed(2);
const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** One line per drill session (by sid), newest first, at most `limit`; ["- 없음"] when there are none. */
export function drillTrendLines(results, limit = 8) {
  const sessions = new Map();
  for (const r of results) {
    if (r.mode !== 'drill') continue;
    if (!sessions.has(r.sid)) sessions.set(r.sid, []);
    sessions.get(r.sid).push(r);
  }
  if (!sessions.size) return ['- 없음'];
  return [...sessions.values()].reverse().slice(0, limit).map((recs) => {
    const d = new Date(recs[0].t);
    const ok = recs.filter((r) => r.ok === true).length;
    const conn = recs.flatMap((r) => r.conn || []);
    const head = `- ${d.getMonth() + 1}/${d.getDate()} ${recs[0].stage}단계: ${ok}/${recs.length}`;
    return conn.length ? `${head}, 평균 ${sec(avg(conn))}초, 최고 ${sec(Math.min(...conn))}초` : `${head}, 연결 기록 없음`;
  });
}

/** Per drill stage with records: "- 6단계 이름: 성공 14/20, 평균 연결 0.41초, 실패: 반대쪽 3 · 너무 일찍 2". */
function drillExportLines(all) {
  const lines = [];
  for (const d of DRILLS) {
    const recs = all.filter((r) => r.mode === 'drill' && r.stage === d.stage);
    if (!recs.length) continue;
    const ok = recs.filter((r) => r.ok === true).length;
    const conn = recs.flatMap((r) => r.conn || []);
    const fails = new Map();
    for (const r of recs) if (r.fail) fails.set(r.fail, (fails.get(r.fail) || 0) + 1);
    let line = `- ${d.stage}단계 ${d.name}: 성공 ${ok}/${recs.length}`;
    if (conn.length) line += `, 평균 연결 ${sec(avg(conn))}초`;
    if (fails.size) line += `, 실패: ${[...fails].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${FAIL_LABELS[k] ?? k} ${n}`).join(' · ')}`;
    lines.push(line);
  }
  return lines.length ? lines : ['- 기록 없음'];
}

export function createStore(storage) {
  if (storage === undefined) {
    // Safari can throw a SecurityError just from reading window.localStorage.
    try { storage = globalThis.localStorage; } catch { storage = null; }
  }
  const memory = new Map();
  const writeFailed = new Set();

  const read = (key) => {
    if (writeFailed.has(key) && memory.has(key)) return memory.get(key);
    try {
      const v = storage.getItem(key);
      if (v != null) return v;
    } catch { /* fall through to memory */ }
    return memory.has(key) ? memory.get(key) : null;
  };
  const write = (key, value) => {
    memory.set(key, value);
    try {
      storage.setItem(key, value);
      writeFailed.delete(key);
    } catch { writeFailed.add(key); }
  };

  function loadSettings() {
    let stored = {};
    try {
      const parsed = JSON.parse(read(SETTINGS_KEY));
      if (isPlainObject(parsed)) stored = parsed;
    } catch { /* corrupt or missing */ }
    return sanitize(stored);
  }

  function saveSettings(s) {
    const error = validate(s || {});
    if (error) return { ok: false, error };
    const clean = clone({
      nickname: s.nickname.trim(),
      height: s.height,
      distances: s.distances,
      unlocked: s.unlocked,
      parentLocks: s.parentLocks,
    });
    write(SETTINGS_KEY, JSON.stringify(clean));
    return { ok: true };
  }

  function results() {
    try {
      const parsed = JSON.parse(read(RESULTS_KEY));
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  }

  function addResult(r) {
    write(RESULTS_KEY, JSON.stringify([...results(), r].slice(-MAX_RESULTS)));
  }

  function exportMarkdown(dateISO) {
    const settings = loadSettings();
    const all = results();
    const lines = [`# ${dateISO} 거리 게임 기록`, ''];

    const attacks = all
      .filter((r) => r.choice != null)
      .map((r) => ({ ...r, correct: r.correct ?? correctAction(r.d, settings.distances) }))
      .filter((r) => r.correct != null);

    lines.push('## 거리별 정답률', '', '| 거리 | 정답 | 정답률 |', '|---|---|---|');
    for (const a of ACTIONS) {
      const rows = attacks.filter((r) => r.correct === a);
      if (!rows.length) continue;
      const ok = rows.filter((r) => r.choice === a).length;
      lines.push(`| ${LABELS[a]} | ${ok}/${rows.length} | ${Math.round((ok / rows.length) * 100)}% |`);
    }
    if (!attacks.length) lines.push('| - | 기록 없음 | - |');

    lines.push('', '## 헷갈린 거리', '', ...confusionLines(all, settings.distances));

    const deltas = all.filter((r) => r.mode === 'defense' && Number.isFinite(r.deltaMs)).map((r) => Math.abs(r.deltaMs));
    lines.push('', '## 디펜스', '');
    lines.push(deltas.length
      ? `- 평균 |deltaMs|: ${Math.round(deltas.reduce((a, b) => a + b, 0) / deltas.length)}ms (${deltas.length}회)`
      : '- 기록 없음');

    lines.push('', '## 막고 찌르기', '', ...drillExportLines(all));

    lines.push('', '## 열린 스테이지', '', `- ${ALL_STAGES.filter((s) => isOpen(settings, s)).join(', ')}`, '');
    return lines.join('\n');
  }

  return { loadSettings, saveSettings, addResult, results, exportMarkdown };
}
